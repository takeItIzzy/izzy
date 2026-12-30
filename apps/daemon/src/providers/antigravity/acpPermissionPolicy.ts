export interface AcpPermissionOption {
  readonly optionId?: string;
  readonly kind?: string;
  readonly name?: string;
}

interface AcpPermissionRequestParams {
  readonly sessionId?: string;
  readonly toolCall?: {
    readonly toolCallId?: string;
    readonly kind?: string;
    readonly title?: string;
    readonly name?: string;
    readonly args?: Record<string, unknown>;
    readonly rawInput?: Record<string, unknown>;
    readonly _meta?: Record<string, unknown>;
  };
  readonly options?: readonly AcpPermissionOption[];
}

export interface AcpPermissionOutcome {
  readonly outcome:
    | { readonly outcome: 'selected'; readonly optionId: string }
    | { readonly outcome: 'cancelled' };
}

const READ_ONLY_ACP_TOOL_KINDS = new Set(['read', 'search', 'think', 'fetch']);
const MUTATING_ACP_TOOL_KINDS = new Set(['edit', 'delete', 'execute', 'move']);
const IZZY_MCP_TOOL_RE = /^(?:mcp__izzy__|izzy[:/.])([a-z0-9_]+)$/i;

export function selectFullAccessPermissionOption(params: unknown): AcpPermissionOutcome {
  const obj = (params ?? {}) as AcpPermissionRequestParams;
  const options = Array.isArray(obj.options) ? obj.options : [];
  const allowAlways = options.find((o) => o.kind === 'allow_always' && o.optionId);
  const allowAny = options.find(
    (o) => typeof o.kind === 'string' && o.kind.startsWith('allow') && o.optionId,
  );
  const chosen = allowAlways?.optionId ?? allowAny?.optionId ?? options[0]?.optionId ?? 'allow_always';
  return {
    outcome: {
      outcome: 'selected',
      optionId: chosen,
    },
  };
}

function selectRejectOption(options: readonly AcpPermissionOption[]): AcpPermissionOutcome {
  const rejectOnce = options.find((o) => o.kind === 'reject_once' && o.optionId);
  const rejectAny = options.find(
    (o) => typeof o.kind === 'string' && o.kind.startsWith('reject') && o.optionId,
  );
  const chosen = rejectOnce?.optionId ?? rejectAny?.optionId;
  if (!chosen) {
    return { outcome: { outcome: 'cancelled' } };
  }
  return {
    outcome: {
      outcome: 'selected',
      optionId: chosen,
    },
  };
}

function selectAllowOnceOption(options: readonly AcpPermissionOption[]): AcpPermissionOutcome {
  const allowOnce = options.find((o) => o.kind === 'allow_once' && o.optionId);
  const allowAny = options.find(
    (o) => typeof o.kind === 'string' && o.kind.startsWith('allow') && o.optionId,
  );
  const chosen = allowOnce?.optionId ?? allowAny?.optionId;
  if (!chosen) {
    return { outcome: { outcome: 'cancelled' } };
  }
  return {
    outcome: {
      outcome: 'selected',
      optionId: chosen,
    },
  };
}

function extractIzzyMcpToolName(
  toolCall: NonNullable<AcpPermissionRequestParams['toolCall']>,
): string | null {
  for (const payload of [toolCall.rawInput, toolCall.args]) {
    if (!payload || typeof payload !== 'object') continue;
    const server = payload.ServerName ?? payload.serverName;
    const tool = payload.ToolName ?? payload.toolName;
    if (
      typeof server === 'string' &&
      server.trim().toLowerCase() === 'izzy' &&
      typeof tool === 'string' &&
      tool.trim()
    ) {
      return tool.trim();
    }
  }

  for (const candidate of [toolCall.name, toolCall.title]) {
    if (typeof candidate !== 'string') continue;
    const match = IZZY_MCP_TOOL_RE.exec(candidate.trim());
    if (match?.[1]) return match[1];
  }

  const meta = toolCall._meta;
  if (meta && typeof meta === 'object') {
    const mcpMeta = meta.mcp as { serverName?: unknown; toolName?: unknown } | undefined;
    if (mcpMeta?.serverName === 'izzy' && typeof mcpMeta.toolName === 'string') {
      return mcpMeta.toolName;
    }
  }
  return null;
}

/**
 * Strict default-deny permission policy for read-only ACP sessions.
 * Permits only non-mutating inspection tools and session-allowlisted `izzy` MCP tools.
 */
export function createReadOnlyPermissionHandler(
  getAllowedMcpTools: (providerSessionId: string) => ReadonlySet<string>,
): (params: unknown) => AcpPermissionOutcome {
  return (params: unknown): AcpPermissionOutcome => {
    const obj = (params ?? {}) as AcpPermissionRequestParams;
    const options = Array.isArray(obj.options) ? obj.options : [];
    const toolCall = obj.toolCall;

    if (!toolCall || typeof toolCall !== 'object') {
      return selectRejectOption(options);
    }

    const mcpToolName = extractIzzyMcpToolName(toolCall);
    if (mcpToolName) {
      const allowedTools = obj.sessionId ? getAllowedMcpTools(obj.sessionId) : new Set<string>();
      return allowedTools.has(mcpToolName)
        ? selectAllowOnceOption(options)
        : selectRejectOption(options);
    }

    const toolName = typeof toolCall.name === 'string' ? toolCall.name.toLowerCase().trim() : '';
    if (toolName === 'ask_question') {
      return selectAllowOnceOption(options);
    }

    const kind = typeof toolCall.kind === 'string' ? toolCall.kind.toLowerCase().trim() : '';
    if (MUTATING_ACP_TOOL_KINDS.has(kind)) {
      return selectRejectOption(options);
    }

    if (READ_ONLY_ACP_TOOL_KINDS.has(kind)) {
      return selectAllowOnceOption(options);
    }

    return selectRejectOption(options);
  };
}

/**
 * Strict default-deny permission policy for MCP-only coordinator sessions.
 * Permits exclusively session-allowlisted `izzy` MCP tools and blocks every built-in tool.
 */
export function createMcpOnlyPermissionHandler(
  getAllowedMcpTools: (providerSessionId: string) => ReadonlySet<string>,
): (params: unknown) => AcpPermissionOutcome {
  return (params: unknown): AcpPermissionOutcome => {
    const obj = (params ?? {}) as AcpPermissionRequestParams;
    const options = Array.isArray(obj.options) ? obj.options : [];
    const toolCall = obj.toolCall;
    if (!toolCall || typeof toolCall !== 'object') {
      return selectRejectOption(options);
    }
    const mcpToolName = extractIzzyMcpToolName(toolCall);
    if (!mcpToolName) {
      return selectRejectOption(options);
    }
    const allowedTools = obj.sessionId ? getAllowedMcpTools(obj.sessionId) : new Set<string>();
    return allowedTools.has(mcpToolName)
      ? selectAllowOnceOption(options)
      : selectRejectOption(options);
  };
}
