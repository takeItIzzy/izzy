import type {
  ModelDescriptor,
  ProviderCapabilities,
  ProviderHealth,
  ToolCallPayload,
} from '@izzy/shared';
import { isAutoArtifactCandidate } from '../../artifacts/artifactPolicy';
import { createAsyncEventQueue } from '../asyncEventQueue';
import {
  type CanonicalProviderEvent,
  type OpenProviderSessionInput,
  type ProviderAdapter,
  type ProviderSessionHandle,
  type ProviderTurnInput,
  type ProviderUserInputResolution,
  type SessionAccessMode,
} from '../types';
import { buildCodexUserInput, mapCodexItemToTool } from './itemMapper';
import { JsonRpcStdioClient } from './jsonRpcClient';
import { mapCodexModels, type CodexRawModel } from './modelMapper';
import { CodexUserInputBridge, parseCodexAsyncQuestions } from './userInputMapper';

const MCP_ONLY_NOTE =
  'Codex runtime note: In this mcp-only coordinator session, DO NOT run shell commands or read/edit repository files. Use exclusively the izzy MCP tools.';

export interface CodexAdapterOptions {
  readonly binary?: string;
  readonly args?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
}

interface CodexListModelsPage {
  data?: CodexRawModel[];
  nextCursor?: string | null;
}

export class CodexAdapter implements ProviderAdapter {
  readonly id = 'codex' as const;
  readonly capabilities: ProviderCapabilities = {
    nativeFork: true,
    nativeSteer: true,
    nativeSystemPromptAppend: true,
    mcpInjection: true,
    nativeImageInput: true,
  };

  private client: JsonRpcStdioClient | null = null;
  private initPromise: Promise<JsonRpcStdioClient> | null = null;
  private readonly activeTurnIds = new Map<string, string>();
  private readonly pendingResumedContext = new Map<string, string>();
  private readonly mcpOnlyThreads = new Set<string>();
  private readonly userInputBridge = new CodexUserInputBridge();
  private cliVersion: string | undefined;

  constructor(private readonly opts: CodexAdapterOptions = {}) {}

  async checkHealth(): Promise<ProviderHealth> {
    try {
      await this.ensureClient();
      return {
        provider: 'codex',
        available: true,
        cliVersion: this.cliVersion,
        authenticated: true,
      };
    } catch (err) {
      return {
        provider: 'codex',
        available: false,
        authenticated: false,
        errorMessage: err instanceof Error ? err.message : 'codex app-server unavailable',
      };
    }
  }

  async listModels(): Promise<readonly ModelDescriptor[]> {
    const client = await this.ensureClient();
    const collected: CodexRawModel[] = [];
    let cursor: string | null = null;

    do {
      const res: CodexListModelsPage = await client.request<CodexListModelsPage>(
        'model/list',
        cursor ? { cursor, limit: 100 } : { limit: 100 },
      );
      if (Array.isArray(res.data)) collected.push(...res.data);
      cursor = res.nextCursor ?? null;
    } while (cursor);

    return mapCodexModels(collected);
  }

  async openSession(input: OpenProviderSessionInput): Promise<ProviderSessionHandle> {
    const client = await this.ensureClient();
    const isMcpOnly = input.accessMode === 'mcp-only';
    const developerInstructions = isMcpOnly
      ? [input.systemPromptAppend, MCP_ONLY_NOTE].filter(Boolean).join('\n')
      : (input.systemPromptAppend ?? '');

    const mcpConfig = input.mcpEndpointUrl
      ? {
          mcp_servers: {
            izzy: {
              url: input.mcpEndpointUrl,
              ...(input.mcpBearerToken
                ? { http_headers: { Authorization: `Bearer ${input.mcpBearerToken}` } }
                : {}),
            },
          },
        }
      : undefined;

    const sandboxMode = input.accessMode === 'full' ? 'danger-full-access' : 'read-only';
    const approvalPolicy = isMcpOnly ? 'untrusted' : 'never';

    let threadId = '';
    if (input.resumeProviderSessionId) {
      try {
        const res = await client.request<{ thread: { id: string } }>('thread/resume', {
          threadId: input.resumeProviderSessionId,
          cwd: input.cwd,
          model: input.modelId,
          approvalPolicy,
          sandbox: sandboxMode,
          developerInstructions,
          ...(mcpConfig ? { config: mcpConfig } : {}),
          excludeTurns: true,
        });
        threadId = res.thread.id;
        const extraCtx = input.resumedExtraSystemPrompt?.trim();
        if (extraCtx) this.pendingResumedContext.set(threadId, extraCtx);
        else this.pendingResumedContext.delete(threadId);
      } catch {
        // Fall through to thread/start if previous rollout no longer exists
      }
    }

    if (!threadId) {
      const res = await client.request<{ thread: { id: string } }>('thread/start', {
        cwd: input.cwd,
        model: input.modelId,
        approvalPolicy,
        sandbox: sandboxMode,
        developerInstructions,
        ...(mcpConfig ? { config: mcpConfig } : {}),
        ephemeral: false,
      });
      threadId = res.thread.id;
      this.pendingResumedContext.delete(threadId);
    }

    if (isMcpOnly) this.mcpOnlyThreads.add(threadId);
    else this.mcpOnlyThreads.delete(threadId);

    return {
      provider: 'codex',
      providerSessionId: threadId,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    };
  }

  sendTurn(
    handle: ProviderSessionHandle,
    input: ProviderTurnInput,
    signal: AbortSignal,
  ): AsyncIterable<CanonicalProviderEvent> {
    const queue = createAsyncEventQueue<CanonicalProviderEvent>();
    const threadId = handle.providerSessionId;

    void this.runTurnStream(
      threadId,
      handle.cwd,
      handle.accessMode,
      input,
      signal,
      queue,
    );
    return queue;
  }

  async steerTurn(handle: ProviderSessionHandle, input: ProviderTurnInput): Promise<void> {
    const expectedTurnId = this.activeTurnIds.get(handle.providerSessionId);
    if (!expectedTurnId || !this.client || this.client.isClosed) {
      throw new Error('No active Codex turn to steer');
    }
    await this.client.request('turn/steer', {
      threadId: handle.providerSessionId,
      expectedTurnId,
      input: buildCodexUserInput(input),
    });
  }

  async resolveUserInput(
    _handle: ProviderSessionHandle,
    requestId: string,
    resolution: ProviderUserInputResolution,
  ): Promise<void> {
    this.userInputBridge.resolveUserInput(requestId, resolution);
  }

  async interruptTurn(handle: ProviderSessionHandle): Promise<void> {
    const turnId = this.activeTurnIds.get(handle.providerSessionId);
    if (!turnId || !this.client || this.client.isClosed) return;
    await this.client
      .request('turn/interrupt', {
        threadId: handle.providerSessionId,
        turnId,
      })
      .catch(() => {
        // Turn may already have completed cleanly
      });
  }

  async closeSession(handle: ProviderSessionHandle): Promise<void> {
    this.activeTurnIds.delete(handle.providerSessionId);
    this.pendingResumedContext.delete(handle.providerSessionId);
    this.mcpOnlyThreads.delete(handle.providerSessionId);
    this.userInputBridge.cancelThread(handle.providerSessionId);
    if (this.client && !this.client.isClosed) {
      await this.client
        .request('thread/unsubscribe', { threadId: handle.providerSessionId }, 3_000)
        .catch(() => {});
    }
  }

  async dispose(): Promise<void> {
    this.activeTurnIds.clear();
    this.pendingResumedContext.clear();
    this.mcpOnlyThreads.clear();
    this.userInputBridge.dispose();
    if (this.client) {
      await this.client.dispose();
      this.client = null;
      this.initPromise = null;
    }
  }

  private async runTurnStream(
    threadId: string,
    cwd: string,
    accessMode: SessionAccessMode,
    input: ProviderTurnInput,
    signal: AbortSignal,
    queue: ReturnType<typeof createAsyncEventQueue<CanonicalProviderEvent>>,
  ): Promise<void> {
    let detachNotif: (() => void) | undefined;
    let detachClose: (() => void) | undefined;
    let activeTurnId: string | null = null;
    const toolMeta = new Map<string, ToolCallPayload>();

    const unregisterTurn = this.userInputBridge.registerTurn(threadId, queue);

    const onAbort = () => {
      this.userInputBridge.cancelThread(threadId);
      if (!activeTurnId || !this.client || this.client.isClosed) return;
      void this.client.request('turn/interrupt', { threadId, turnId: activeTurnId }).catch(() => {});
    };

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      unregisterTurn();
      detachNotif?.();
      detachClose?.();
      signal.removeEventListener('abort', onAbort);
    };

    try {
      const client = await this.ensureClient();
      if (signal.aborted) {
        cleanup();
        queue.push({ type: 'turn_interrupted' });
        queue.finish();
        return;
      }

      const bufferedNotifs: Array<{ method: string; params: unknown }> = [];
      const dispatch = (method: string, params: unknown) => {
        if (!activeTurnId) {
          bufferedNotifs.push({ method, params });
          return;
        }
        const finished = this.translateNotification(
          threadId,
          activeTurnId,
          method,
          params,
          toolMeta,
          queue,
          accessMode,
        );
        if (finished) cleanup();
      };

      detachNotif = client.onNotification(({ method, params }) => dispatch(method, params));
      detachClose = client.onClose((err) => {
        this.activeTurnIds.delete(threadId);
        cleanup();
      if (err) queue.push({ type: 'turn_failed', code: 'CLI_EXITED', message: err.message });
        else queue.push({ type: 'turn_interrupted' });
        queue.finish();
      });
      signal.addEventListener('abort', onAbort, { once: true });

      const userInputs = buildCodexUserInput(input, this.pendingResumedContext.get(threadId));
      const startRes = await client.request<{ turn: { id: string } }>('turn/start', {
        threadId,
        input: userInputs,
        cwd,
        model: input.modelId,
        effort: input.thinkingLevel,
        approvalPolicy: accessMode === 'mcp-only' ? 'untrusted' : 'never',
        sandboxPolicy: accessMode === 'full' ? { type: 'dangerFullAccess' } : { type: 'readOnly' },
      });
      this.pendingResumedContext.delete(threadId);

      activeTurnId = startRes.turn.id;
      this.activeTurnIds.set(threadId, activeTurnId);

      for (const buffered of bufferedNotifs.splice(0)) {
        const finished = this.translateNotification(
          threadId,
          activeTurnId,
          buffered.method,
          buffered.params,
          toolMeta,
          queue,
          accessMode,
        );
        if (finished) cleanup();
      }

      if (signal.aborted) onAbort();
    } catch (err) {
      cleanup();
      queue.push({
        type: 'turn_failed',
        code: 'PROVIDER_TURN_ERROR',
        message: err instanceof Error ? err.message : 'Failed to run Codex turn',
      });
      queue.finish();
    }
  }

  private translateNotification(
    threadId: string,
    turnId: string,
    method: string,
    rawParams: unknown,
    toolMeta: Map<string, ToolCallPayload>,
    queue: ReturnType<typeof createAsyncEventQueue<CanonicalProviderEvent>>,
    accessMode: SessionAccessMode,
  ): boolean {
    const params = (rawParams ?? {}) as Record<string, unknown>;
    if (params.threadId !== threadId) return false;

    if (method === 'item/agentMessage/delta' && params.turnId === turnId) {
      const itemId = String(params.itemId ?? 'msg');
      const delta = String(params.delta ?? '');
      if (delta) queue.push({ type: 'assistant_delta', itemId, delta });
      return false;
    }

    if (
      (method === 'item/reasoning/textDelta' || method === 'item/reasoning/summaryTextDelta') &&
      params.turnId === turnId
    ) {
      const itemId = String(params.itemId ?? 'rsn');
      const delta = String(params.delta ?? '');
      if (delta) queue.push({ type: 'reasoning_delta', itemId, delta });
      return false;
    }

    if (method === 'item/commandExecution/outputDelta' && params.turnId === turnId) {
      const itemId = String(params.itemId ?? '');
      const delta = String(params.delta ?? '');
      const prev = toolMeta.get(itemId);
      if (prev && delta) {
        const nextOut = `${prev.outputPreview ?? ''}${delta}`.slice(-8192);
        const updated: ToolCallPayload = { ...prev, outputPreview: nextOut };
        toolMeta.set(itemId, updated);
        queue.push({ type: 'tool_update', itemId, tool: updated });
      }
      return false;
    }

    if (method === 'item/started' && params.turnId === turnId) {
      const item = (params.item ?? {}) as Record<string, unknown>;
      const tool = mapCodexItemToTool(item, 'running');
      if (tool) {
        toolMeta.set(tool.id, tool);
        queue.push({ type: 'tool_start', itemId: tool.id, tool });
      }
      return false;
    }

    if (method === 'item/completed' && params.turnId === turnId) {
      const item = (params.item ?? {}) as Record<string, unknown>;
      const itemType = String(item.type ?? '');
      const itemId = String(item.id ?? '');
      if (itemType === 'reasoning') {
        const startMs = typeof item.startedAtMs === 'number' ? item.startedAtMs : undefined;
        const endMs = typeof item.completedAtMs === 'number' ? item.completedAtMs : undefined;
        const durationMs = startMs !== undefined && endMs !== undefined ? Math.max(0, endMs - startMs) : undefined;
        queue.push({ type: 'reasoning_done', itemId, durationMs });
        return false;
      }

      const asyncQuestions = parseCodexAsyncQuestions(item);
      if (asyncQuestions.length > 0) {
        queue.push({
          type: 'async_user_input_suggested',
          requestId: `codex_async_${turnId}_${itemId || 'msg'}`,
          questions: asyncQuestions,
        });
        return false;
      }

      if (accessMode === 'full' && itemType === 'fileChange' && Array.isArray(item.changes)) {
        for (const change of item.changes as Array<{ path?: string; kind?: string }>) {
          if (change.path && change.kind !== 'delete' && isAutoArtifactCandidate(change.path)) {
            queue.push({ type: 'artifact_candidate', filePath: change.path });
          }
        }
      }

      const tool = mapCodexItemToTool(item, 'done');
      if (tool) {
        toolMeta.set(tool.id, tool);
        queue.push({ type: 'tool_end', itemId: tool.id, tool });
      }
      return false;
    }

    if (method === 'turn/completed') {
      const turn = (params.turn ?? {}) as { id?: string; status?: string; error?: { message?: string } | null };
      if (turn.id && turn.id !== turnId) return false;
      this.activeTurnIds.delete(threadId);
      if (turn.status === 'interrupted') queue.push({ type: 'turn_interrupted' });
      else if (turn.status === 'failed')
        queue.push({ type: 'turn_failed', code: 'CODEX_TURN_FAILED', message: turn.error?.message ?? 'Codex turn failed' });
      else queue.push({ type: 'turn_completed' });
      queue.finish();
      return true;
    }
    return false;
  }

  private async ensureClient(): Promise<JsonRpcStdioClient> {
    if (this.client && !this.client.isClosed) return this.client;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const binary = this.opts.binary ?? (process.env.IZZY_CODEX_BIN?.trim() || 'codex');
      const args = this.opts.args ?? ['app-server'];
      const client = new JsonRpcStdioClient(binary, args, { env: this.opts.env });
      client.onClose(() => {
        if (this.client === client) {
          this.client = null;
          this.initPromise = null;
        }
      });

      client.setServerRequestHandler(async (req) =>
        this.userInputBridge.handleServerRequest(req, (tid) => this.mcpOnlyThreads.has(tid)),
      );
      const initRes = await client.request<{ userAgent?: string }>('initialize', {
        clientInfo: { name: 'izzy', version: '0.1.0' },
        capabilities: { experimentalApi: true },
      });
      this.cliVersion = initRes.userAgent;
      client.notify('initialized', {});
      this.client = client;
      return client;
    })();

    try {
      return await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }
}
