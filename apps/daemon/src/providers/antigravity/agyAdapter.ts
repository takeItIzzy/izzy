import crypto from 'node:crypto';
import type {
  ModelDescriptor,
  ProviderCapabilities,
  ProviderHealth,
} from '@izzy/shared';
import { createAsyncEventQueue } from '../asyncEventQueue';
import type { JsonRpcStdioClient } from '../codex/jsonRpcClient';
import {
  type CanonicalProviderEvent,
  type OpenProviderSessionInput,
  type ProviderAdapter,
  type ProviderSessionHandle,
  type ProviderTurnInput,
  type ProviderUserInputResolution,
  type SessionAccessMode,
} from '../types';
import {
  extractAcpConfigState,
  openOrResumeAcpSession,
  spawnAndInitializeAcp,
  syncAcpSessionConfig,
  type AcpInitializeResult,
  type AcpSessionConfigState,
} from './acpClient';
import { supportsAgyNativeSteer } from './acpElicitation';
import {
  createMcpOnlyPermissionHandler,
  createReadOnlyPermissionHandler,
  selectFullAccessPermissionOption,
} from './acpPermissionPolicy';
import { AcpTurnController } from './acpTurnController';
import {
  buildAcpPromptBlocks,
  closeAcpOpenSegments,
  translateAcpSessionUpdate,
  type AcpUpdateStreamState,
} from './itemMapper';
import { mapAcpCatalogToModels, type AcpSessionMetadataResult } from './modelMapper';

export interface AntigravityAdapterOptions {
  readonly binary?: string;
  readonly args?: readonly string[];
  readonly readOnlyArgs?: readonly string[];
  readonly readOnlyIdleTtlMs?: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly probeCwd?: string;
  readonly visionCacheDir?: string;
}

interface AcpClientSlot {
  client: JsonRpcStdioClient | null;
  initResult: AcpInitializeResult | null;
  initPromise: Promise<JsonRpcStdioClient> | null;
}

const DEFAULT_READONLY_IDLE_TTL_MS = 15 * 60_000;
const EMPTY_MCP_TOOLS: ReadonlySet<string> = new Set();
const AGY_READ_ONLY_CAPABILITY_NOTE =
  'Antigravity runtime note: In this read-only session, shell execution (run_command) and file write/edit tools are blocked by host permission policy, and invoking a blocked tool immediately ends the turn. Inspect files with built-in read/search tools (read_file, grep_search, find_by_name, list_dir) and access primary-session history/messaging exclusively via izzy MCP tools.';
const AGY_MCP_ONLY_CAPABILITY_NOTE =
  'Antigravity runtime note: In this mcp-only coordinator session, ALL built-in file, search, fetch, and shell tools are blocked by host permission policy. Use exclusively the allowlisted izzy MCP tools.';

type AcpSlotMode = 'full' | 'read-only';
function resolveSlotMode(mode: SessionAccessMode): AcpSlotMode {
  return mode === 'full' ? 'full' : 'read-only';
}

export class AntigravityAdapter implements ProviderAdapter {
  readonly id = 'antigravity' as const;
  readonly capabilities: ProviderCapabilities = {
    nativeFork: false,
    nativeSteer: true,
    nativeSystemPromptAppend: true,
    mcpInjection: true,
    nativeImageInput: true,
  };

  private readonly slots: Record<AcpSlotMode, AcpClientSlot> = {
    full: { client: null, initResult: null, initPromise: null },
    'read-only': { client: null, initResult: null, initPromise: null },
  };
  private cachedModels: ModelDescriptor[] | null = null;
  private readonly sessionConfigs = new Map<string, AcpSessionConfigState>();
  private readonly readOnlySessions = new Set<string>();
  private readonly sessionAccessModes = new Map<string, 'read-only' | 'mcp-only'>();
  private readonly sessionAllowedMcpTools = new Map<string, ReadonlySet<string>>();
  private readonly turnController = new AcpTurnController();
  private readOnlyIdleTimer: NodeJS.Timeout | null = null;

  constructor(private readonly opts: AntigravityAdapterOptions = {}) {}

  async checkHealth(): Promise<ProviderHealth> {
    try {
      await this.ensureClient('full');
      const version = this.slots.full.initResult?.agentInfo?.version;
      return {
        provider: 'antigravity',
        available: true,
        ...(version ? { cliVersion: `agy/${version}` } : {}),
        authenticated: true,
      };
    } catch (err) {
      return {
        provider: 'antigravity',
        available: false,
        authenticated: false,
        errorMessage: err instanceof Error ? err.message : 'agy acp unavailable',
      };
    }
  }

  async listModels(opts?: { forceRefresh?: boolean }): Promise<readonly ModelDescriptor[]> {
    if (!opts?.forceRefresh && this.cachedModels && this.cachedModels.length > 0) {
      return this.cachedModels;
    }

    const client = await this.ensureClient('full');
    const probeCwd = this.opts.probeCwd ?? process.cwd();
    const sessionRes = await client.request<AcpSessionMetadataResult>('session/new', {
      cwd: probeCwd,
      mcpServers: [],
    });

    try {
      const supportsVision =
        this.slots.full.initResult?.agentCapabilities?.promptCapabilities?.image ?? true;
      const mapped = mapAcpCatalogToModels(sessionRes, supportsVision);
      this.cachedModels = mapped;
      return mapped;
    } finally {
      await client
        .request('session/close', { sessionId: sessionRes.sessionId })
        .catch(() => {});
    }
  }

  async openSession(input: OpenProviderSessionInput): Promise<ProviderSessionHandle> {
    const mode = input.accessMode;
    const slotMode = resolveSlotMode(mode);
    if (slotMode === 'read-only') this.clearReadOnlyIdleTimer();

    const client = await this.ensureClient(slotMode);
    const capabilityNote =
      mode === 'mcp-only'
        ? AGY_MCP_ONLY_CAPABILITY_NOTE
        : mode === 'read-only'
          ? AGY_READ_ONLY_CAPABILITY_NOTE
          : '';
    const systemPromptAppend = capabilityNote
      ? [input.systemPromptAppend, capabilityNote].filter(Boolean).join('\n')
      : input.systemPromptAppend;
    const sessionRes = await openOrResumeAcpSession({
      client,
      initResult: this.slots[slotMode].initResult,
      cwd: input.cwd,
      resumeProviderSessionId: input.resumeProviderSessionId,
      mcpEndpointUrl: input.mcpEndpointUrl,
      mcpBearerToken: input.mcpBearerToken,
      systemPromptAppend,
    });

    if (mode !== 'full') {
      this.readOnlySessions.add(sessionRes.sessionId);
      this.sessionAccessModes.set(sessionRes.sessionId, mode);
      this.sessionAllowedMcpTools.set(
        sessionRes.sessionId,
        input.mcpAllowedTools ? new Set(input.mcpAllowedTools) : EMPTY_MCP_TOOLS,
      );
    }

    const state = extractAcpConfigState(sessionRes.configOptions ?? []);
    this.sessionConfigs.set(sessionRes.sessionId, state);
    await syncAcpSessionConfig(
      client,
      this.sessionConfigs,
      sessionRes.sessionId,
      input.modelId,
      input.thinkingLevel,
    );

    const latest = this.sessionConfigs.get(sessionRes.sessionId)!;
    return {
      provider: 'antigravity',
      providerSessionId: sessionRes.sessionId,
      cwd: input.cwd,
      modelId: latest.modelId,
      thinkingLevel: latest.thinkingLevel,
      accessMode: mode,
    };
  }

  sendTurn(
    handle: ProviderSessionHandle,
    input: ProviderTurnInput,
    signal: AbortSignal,
  ): AsyncIterable<CanonicalProviderEvent> {
    const queue = createAsyncEventQueue<CanonicalProviderEvent>();
    void this.runTurnStream(
      handle.providerSessionId,
      handle.accessMode,
      input,
      signal,
      queue,
    );
    return queue;
  }

  async resolveUserInput(
    _handle: ProviderSessionHandle,
    requestId: string,
    resolution: ProviderUserInputResolution,
  ): Promise<void> {
    this.turnController.resolveUserInput(requestId, resolution);
  }

  async steerTurn(handle: ProviderSessionHandle, input: ProviderTurnInput): Promise<void> {
    const slot = this.slots[resolveSlotMode(handle.accessMode)];
    if (
      !slot.client ||
      slot.client.isClosed ||
      !this.turnController.hasActivePrompt(handle.providerSessionId)
    ) {
      throw new Error('No active Antigravity turn to steer');
    }
    if (!supportsAgyNativeSteer(slot.initResult?.agentInfo?.version)) {
      throw new Error('Antigravity CLI version does not support native steer');
    }
    const client = slot.client;
    const blocks = await buildAcpPromptBlocks(input, {
      accessMode: handle.accessMode,
      cacheDir: this.opts.visionCacheDir,
    });
    await this.turnController.handoverPrompt(handle.providerSessionId, () =>
      client.request<{ stopReason?: string }>(
        'session/prompt',
        { sessionId: handle.providerSessionId, prompt: blocks },
        null,
      ),
    );
  }

  async interruptTurn(handle: ProviderSessionHandle): Promise<void> {
    this.turnController.cancelSession(handle.providerSessionId);
    const slot = this.slots[resolveSlotMode(handle.accessMode)];
    if (!slot.client || slot.client.isClosed) return;
    slot.client.notify('session/cancel', { sessionId: handle.providerSessionId });
  }

  async closeSession(handle: ProviderSessionHandle): Promise<void> {
    const slotMode = resolveSlotMode(handle.accessMode);
    this.turnController.cancelSession(handle.providerSessionId);
    this.sessionConfigs.delete(handle.providerSessionId);
    this.sessionAccessModes.delete(handle.providerSessionId);
    this.sessionAllowedMcpTools.delete(handle.providerSessionId);
    if (slotMode === 'read-only') {
      this.readOnlySessions.delete(handle.providerSessionId);
      if (this.readOnlySessions.size === 0 && this.slots['read-only'].client) {
        this.scheduleReadOnlyIdleDispose();
      }
    }

    const slot = this.slots[slotMode];
    if (!slot.client || slot.client.isClosed) return;
    await slot.client
      .request('session/close', { sessionId: handle.providerSessionId })
      .catch(() => {});
  }

  async dispose(): Promise<void> {
    this.clearReadOnlyIdleTimer();
    this.turnController.dispose();
    this.sessionConfigs.clear();
    this.readOnlySessions.clear();
    this.sessionAccessModes.clear();
    this.sessionAllowedMcpTools.clear();
    await Promise.all([this.disposeSlot('full'), this.disposeSlot('read-only')]);
  }

  private async runTurnStream(
    providerSessionId: string,
    accessMode: SessionAccessMode,
    input: ProviderTurnInput,
    signal: AbortSignal,
    queue: ReturnType<typeof createAsyncEventQueue<CanonicalProviderEvent>>,
  ): Promise<void> {
    let detachNotif: (() => void) | undefined;
    let detachClose: (() => void) | undefined;

    const slotMode = resolveSlotMode(accessMode);
    if (slotMode === 'read-only') {
      this.clearReadOnlyIdleTimer();
    }

    const streamState: AcpUpdateStreamState = {
      turnKey: crypto.randomUUID().slice(0, 8),
      reasoningSeq: 0,
      reasoningOpen: false,
      reasoningStartedAt: null,
      messageSeq: 0,
      messageOpen: false,
      toolMeta: new Map(),
      editArtifactPaths: new Map(),
    };
    const { turn: acpTurn, unregister: unregisterTurn } = this.turnController.registerTurn(
      providerSessionId,
      queue,
      streamState,
    );

    const onAbort = () => {
      this.turnController.cancelSession(providerSessionId);
      const activeClient = this.slots[slotMode].client;
      if (activeClient && !activeClient.isClosed) {
        activeClient.notify('session/cancel', { sessionId: providerSessionId });
      }
    };

    const cleanup = () => {
      unregisterTurn();
      detachNotif?.();
      detachClose?.();
      signal.removeEventListener('abort', onAbort);
    };

    try {
      const client = await this.ensureClient(slotMode);
      if (signal.aborted) {
        queue.push({ type: 'turn_interrupted' });
        queue.finish();
        return;
      }

      await syncAcpSessionConfig(
        client,
        this.sessionConfigs,
        providerSessionId,
        input.modelId,
        input.thinkingLevel,
      );

      detachNotif = client.onNotification(({ method, params }) => {
        if (method !== 'session/update' || !params || typeof params !== 'object') return;
        const p = params as { sessionId?: string; update?: Record<string, unknown> };
        if (p.sessionId && p.sessionId !== providerSessionId) return;
        if (!p.update || typeof p.update !== 'object') return;

        for (const evt of translateAcpSessionUpdate(p.update, streamState)) {
          if (accessMode !== 'full' && evt.type === 'artifact_candidate') continue;
          queue.push(evt);
        }
      });

      detachClose = client.onClose((err) => {
        cleanup();
        if (err) {
          queue.push({ type: 'turn_failed', code: 'CLI_EXITED', message: err.message });
        } else {
          queue.push({ type: 'turn_interrupted' });
        }
        queue.finish();
      });

      signal.addEventListener('abort', onAbort, { once: true });

      const blocks = await buildAcpPromptBlocks(input, {
        accessMode,
        cacheDir: this.opts.visionCacheDir,
      });
      const res = await this.turnController.runPromptLoop(acpTurn, () =>
        client.request<{ stopReason?: string }>(
          'session/prompt',
          { sessionId: providerSessionId, prompt: blocks },
          null,
        ),
      );

      for (const evt of closeAcpOpenSegments(streamState)) {
        queue.push(evt);
      }

      if (res?.stopReason === 'cancelled' || signal.aborted) {
        queue.push({ type: 'turn_interrupted' });
      } else {
        queue.push({ type: 'turn_completed' });
      }
      queue.finish();
    } catch (err) {
      if (signal.aborted) {
        queue.push({ type: 'turn_interrupted' });
      } else {
        queue.push({
          type: 'turn_failed',
          code: 'ANTIGRAVITY_TURN_FAILED',
          message: err instanceof Error ? err.message : 'Antigravity turn failed',
        });
      }
      queue.finish();
    } finally {
      cleanup();
    }
  }

  private async ensureClient(mode: AcpSlotMode): Promise<JsonRpcStdioClient> {
    const slot = this.slots[mode];
    if (slot.client && !slot.client.isClosed) {
      return slot.client;
    }
    if (slot.initPromise) {
      return slot.initPromise;
    }

    slot.initPromise = (async () => {
      const binary = this.opts.binary ?? (process.env.IZZY_AGY_BIN?.trim() || 'agy');
      const args =
        mode === 'full'
          ? (this.opts.args ?? ['acp', '--stdio', '--dangerously-skip-permissions'])
          : (this.opts.readOnlyArgs ??
            (this.opts.args
              ? this.opts.args.filter((arg) => arg !== '--dangerously-skip-permissions')
              : ['acp', '--stdio']));
      const getAllowed = (sid: string) => this.sessionAllowedMcpTools.get(sid) ?? EMPTY_MCP_TOOLS;
      const readOnlyFallback = createReadOnlyPermissionHandler(getAllowed);
      const mcpOnlyFallback = createMcpOnlyPermissionHandler(getAllowed);
      const fallbackPermission =
        mode === 'full'
          ? selectFullAccessPermissionOption
          : (params: unknown) => {
              const sid = (params as { sessionId?: string } | null)?.sessionId;
              return sid && this.sessionAccessModes.get(sid) === 'mcp-only'
                ? mcpOnlyFallback(params)
                : readOnlyFallback(params);
            };

      const { client, init } = await spawnAndInitializeAcp({
        binary,
        args,
        env: this.opts.env,
        permissionHandler: (params) =>
          this.turnController.handlePermissionRequest(params, fallbackPermission),
        elicitationHandler: (params) => this.turnController.handleElicitationRequest(params),
      });

      slot.initResult = init;
      client.onClose(() => {
        if (slot.client === client) {
          slot.client = null;
          slot.initResult = null;
          slot.initPromise = null;
        }
      });
      slot.client = client;
      return client;
    })();

    try {
      return await slot.initPromise;
    } catch (err) {
      slot.initPromise = null;
      throw err;
    }
  }

  private clearReadOnlyIdleTimer(): void {
    if (this.readOnlyIdleTimer) {
      clearTimeout(this.readOnlyIdleTimer);
      this.readOnlyIdleTimer = null;
    }
  }

  private scheduleReadOnlyIdleDispose(): void {
    this.clearReadOnlyIdleTimer();
    const ttl = this.opts.readOnlyIdleTtlMs ?? DEFAULT_READONLY_IDLE_TTL_MS;
    this.readOnlyIdleTimer = setTimeout(() => {
      this.readOnlyIdleTimer = null;
      if (this.readOnlySessions.size === 0) {
        void this.disposeSlot('read-only');
      }
    }, ttl);
    this.readOnlyIdleTimer.unref();
  }

  private async disposeSlot(mode: AcpSlotMode): Promise<void> {
    const slot = this.slots[mode];
    if (slot.client) {
      await slot.client.dispose();
      slot.client = null;
      slot.initResult = null;
      slot.initPromise = null;
    }
  }
}
