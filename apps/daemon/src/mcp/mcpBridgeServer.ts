import crypto from 'node:crypto';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import type { SessionKind } from '@izzy/shared';
import type { BrowserControllerService } from '../browser/browserControllerService';
import type { AnnotationRepo } from '../db/repos/annotationRepo';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { constantTimeTokenEqual } from '../http/authMiddleware';
import type { TaskService } from '../services/taskService';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import { McpCallGuard } from './guard';
import { executeBrowserMcpTool, isBrowserMcpTool } from './mcpBrowserTools';
import {
  executeTaskMcpTool,
  isMcpToolExecutionOutput,
  isTaskMcpTool,
  type McpToolDefinition,
} from './mcpTaskTools';
import { executeWorkflowMcpTool, isWorkflowMcpTool, type WorkflowMcpDeps } from './mcpWorkflowTools';
import { executeAnnotationMcpTool, isAnnotationMcpTool } from './mcpAnnotationTools';
import { executeShareMcpTool, isShareMcpTool } from './mcpShareTools';
import type { ShareService } from '../shares/shareService';
import {
  executeSendToProductSession,
  listProductSessions,
  listProductSessionTurns,
  readProductSessionTurns,
} from './mcpSessionReaders';
import {
  getAllowedToolsForSessionKind,
  getMcpToolsForSessionKind,
  MCP_SERVER_INSTRUCTIONS,
  SendToSessionArgsSchema,
} from './mcpToolCatalog';

export interface McpPrincipalHandler {
  readonly instructions: string;
  getTools(): readonly McpToolDefinition[];
  getAllowedToolNames(): readonly string[];
  executeTool(toolName: string, rawArgs: unknown): Promise<unknown>;
}

interface PrincipalMcpContext {
  readonly kind: 'principal';
  readonly principalId: string;
  readonly handler: McpPrincipalHandler;
  readonly token: string;
}

interface SessionMcpContext {
  readonly kind: 'session';
  readonly productSessionId: string;
  readonly workspaceId: string;
  readonly sessionKind: SessionKind;
  parentSessionId?: string;
  readonly token: string;
}

type AuthenticatedMcpContext = SessionMcpContext | PrincipalMcpContext;

export class McpBridgeServer {
  private server: HttpServer | null = null;
  private boundEndpointUrl: string | null = null;
  private readonly sessionTokens = new Map<string, SessionMcpContext>();
  private readonly principals = new Map<string, PrincipalMcpContext>();
  private readonly guard = new McpCallGuard();

  private shareServiceRef: ShareService | null = null;
  private annotationRepoRef: AnnotationRepo | null = null;

  constructor(
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly turnRepo: TurnRepo,
    private readonly orchestrator: SessionOrchestrator,
    private readonly taskService: TaskService,
    private readonly artifactRepo: ArtifactRepo,
    private readonly browserController: BrowserControllerService,
    private readonly workflowDeps?: WorkflowMcpDeps,
    shareService?: ShareService,
  ) {
    this.shareServiceRef = shareService ?? null;
  }

  setShareService(service: ShareService): void {
    this.shareServiceRef = service;
  }

  setAnnotationRepo(repo: AnnotationRepo): void {
    this.annotationRepoRef = repo;
  }

  get isListening(): boolean {
    return this.boundEndpointUrl !== null;
  }

  get endpointUrl(): string | null {
    return this.boundEndpointUrl;
  }

  get callGuard(): McpCallGuard {
    return this.guard;
  }

  issueSessionConnection(
    productSessionId: string,
    workspaceId: string,
    sessionKind: SessionKind = 'primary',
    parentSessionId?: string,
  ): { endpointUrl: string; bearerToken: string; allowedTools: readonly string[] } | null {
    if (!this.boundEndpointUrl) return null;
    const allowedTools = getAllowedToolsForSessionKind(sessionKind);
    const existing = this.sessionTokens.get(productSessionId);
    if (existing && existing.workspaceId === workspaceId && existing.sessionKind === sessionKind) {
      if (parentSessionId !== undefined) {
        existing.parentSessionId = parentSessionId;
      }
      return {
        endpointUrl: this.boundEndpointUrl,
        bearerToken: existing.token,
        allowedTools,
      };
    }
    const token = crypto.randomBytes(24).toString('hex');
    this.sessionTokens.set(productSessionId, {
      kind: 'session',
      productSessionId,
      workspaceId,
      sessionKind,
      ...(parentSessionId ? { parentSessionId } : {}),
      token,
    });
    return { endpointUrl: this.boundEndpointUrl, bearerToken: token, allowedTools };
  }

  registerPrincipal(principalId: string, handler: McpPrincipalHandler): void {
    const existing = this.principals.get(principalId);
    const token = existing?.token ?? crypto.randomBytes(24).toString('hex');
    this.principals.set(principalId, { kind: 'principal', principalId, handler, token });
  }

  issuePrincipalConnection(
    principalId: string,
  ): { endpointUrl: string; bearerToken: string; allowedTools: readonly string[] } | null {
    if (!this.boundEndpointUrl) return null;
    const entry = this.principals.get(principalId);
    if (!entry) return null;
    return {
      endpointUrl: this.boundEndpointUrl,
      bearerToken: entry.token,
      allowedTools: entry.handler.getAllowedToolNames(),
    };
  }

  async start(): Promise<string> {
    if (this.boundEndpointUrl) return this.boundEndpointUrl;

    this.server = createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = this.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('MCP bridge failed to bind loopback TCP port');
    }
    this.boundEndpointUrl = `http://127.0.0.1:${addr.port}/mcp`;
    return this.boundEndpointUrl;
  }

  async close(): Promise<void> {
    this.boundEndpointUrl = null;
    this.sessionTokens.clear();
    this.principals.clear();
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  private authenticate(req: IncomingMessage): AuthenticatedMcpContext | null {
    const auth = req.headers.authorization ?? '';
    const presented = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!presented) return null;
    for (const ctx of this.sessionTokens.values()) {
      if (constantTimeTokenEqual(ctx.token, presented)) return ctx;
    }
    for (const ctx of this.principals.values()) {
      if (constantTimeTokenEqual(ctx.token, presented)) return ctx;
    }
    return null;
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.url !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    const ctx = this.authenticate(req);
    if (!ctx) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized MCP token' }));
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    const rawBody = await this.readBody(req);
    let rpc: { id?: unknown; method?: unknown; params?: unknown };
    try {
      rpc = JSON.parse(rawBody) as { id?: unknown; method?: unknown; params?: unknown };
    } catch {
      this.sendJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
      return;
    }

    const id = rpc.id ?? null;
    const method = typeof rpc.method === 'string' ? rpc.method : '';

    if (method === 'initialize') {
      this.sendJson(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'izzy-mcp-bridge', version: '0.1.0' },
          instructions:
            ctx.kind === 'principal' ? ctx.handler.instructions : MCP_SERVER_INSTRUCTIONS,
        },
      });
      return;
    }

    if (method === 'notifications/initialized') {
      if (rpc.id === undefined) {
        res.writeHead(202).end();
      } else {
        this.sendJson(res, 200, { jsonrpc: '2.0', id, result: {} });
      }
      return;
    }

    if (method === 'tools/list') {
      const tools =
        ctx.kind === 'principal'
          ? ctx.handler.getTools()
          : getMcpToolsForSessionKind(ctx.sessionKind);
      this.sendJson(res, 200, {
        jsonrpc: '2.0',
        id,
        result: { tools },
      });
      return;
    }

    if (method === 'tools/call') {
      const p = (rpc.params ?? {}) as { name?: string; arguments?: unknown };
      const toolName = p.name ?? '';
      try {
        const toolResult =
          ctx.kind === 'principal'
            ? await ctx.handler.executeTool(toolName, p.arguments ?? {})
            : await this.executeTool(ctx, toolName, p.arguments ?? {});
        if (isMcpToolExecutionOutput(toolResult)) {
          this.sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              content: toolResult.content,
              ...(toolResult.structuredContent
                ? { structuredContent: toolResult.structuredContent }
                : {}),
            },
          });
        } else {
          this.sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(toolResult) }],
              structuredContent: toolResult,
            },
          });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Tool execution error';
        this.sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: message }],
          },
        });
      }
      return;
    }

    this.sendJson(res, 200, {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }

  private async executeTool(
    ctx: SessionMcpContext,
    toolName: string,
    rawArgs: unknown,
  ): Promise<unknown> {
    const readerDeps = {
      workspaceRepo: this.workspaceRepo,
      sessionRepo: this.sessionRepo,
      turnRepo: this.turnRepo,
    };
    if (toolName === 'list_sessions') {
      return listProductSessions(readerDeps, rawArgs);
    }
    if (toolName === 'list_session_turns') {
      return listProductSessionTurns(readerDeps, rawArgs, ctx.parentSessionId);
    }
    if (toolName === 'read_session') {
      return readProductSessionTurns(readerDeps, rawArgs, ctx.parentSessionId);
    }
    if (toolName === 'send_to_session') {
      const callerSession = this.sessionRepo.findById(ctx.productSessionId);
      const sourceLabel = (callerSession?.title || '其他会话').slice(0, 80);
      const result = await executeSendToProductSession(
        { sessionRepo: this.sessionRepo, orchestrator: this.orchestrator },
        this.guard,
        ctx.productSessionId,
        rawArgs,
        {
          ...(ctx.sessionKind === 'side' ? { originSessionId: ctx.productSessionId } : {}),
          origin: {
            kind: 'session_message',
            label: sourceLabel,
            sourceSessionId: ctx.productSessionId,
          },
          parentHintId: ctx.parentSessionId,
        },
      );
      const parsed = SendToSessionArgsSchema.safeParse(rawArgs);
      if (parsed.success) {
        this.orchestrator.appendTurnSessionRef(ctx.productSessionId, parsed.data.targetSessionId);
      }
      return result;
    }

    if (isTaskMcpTool(toolName)) {
      return executeTaskMcpTool(
        {
          taskService: this.taskService,
          workspaceRepo: this.workspaceRepo,
          sessionRepo: this.sessionRepo,
          artifactRepo: this.artifactRepo,
          orchestrator: this.orchestrator,
        },
        ctx,
        toolName,
        rawArgs,
      );
    }

    if (isBrowserMcpTool(toolName)) {
      return executeBrowserMcpTool({ browserController: this.browserController }, ctx, toolName, rawArgs);
    }

    if (isWorkflowMcpTool(toolName)) {
      if (!this.workflowDeps) {
        throw new Error('Workflow tools are unavailable');
      }
      return executeWorkflowMcpTool(this.workflowDeps, ctx, toolName, rawArgs);
    }

    if (isShareMcpTool(toolName)) {
      if (!this.shareServiceRef) {
        throw new Error('Share tools are unavailable');
      }
      return executeShareMcpTool({ shareService: this.shareServiceRef }, ctx, rawArgs);
    }

    if (isAnnotationMcpTool(toolName)) {
      return executeAnnotationMcpTool(
        {
          shareService: this.shareServiceRef,
          turnRepo: this.turnRepo,
          artifactRepo: this.artifactRepo,
          annotationRepo: this.annotationRepoRef,
        },
        ctx,
        rawArgs,
      );
    }

    throw new Error(`Unknown MCP tool: ${toolName}`);
  }

  private readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  private sendJson(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
}
