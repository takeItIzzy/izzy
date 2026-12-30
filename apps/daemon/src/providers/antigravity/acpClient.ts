import { JsonRpcStdioClient, type JsonRpcServerRequest } from '../codex/jsonRpcClient';
import { selectFullAccessPermissionOption, type AcpPermissionOutcome } from './acpPermissionPolicy';
import type { AcpConfigOption, AcpSessionMetadataResult } from './modelMapper';

export type { AcpPermissionOption } from './acpPermissionPolicy';

export interface AcpSessionConfigState {
  modelId: string;
  thinkingLevel: string;
  hasThoughtLevel: boolean;
  supportedThoughtLevels: Set<string>;
}

export interface AcpInitializeResult {
  readonly protocolVersion?: number;
  readonly agentCapabilities?: {
    readonly loadSession?: boolean;
    readonly promptCapabilities?: {
      readonly image?: boolean;
    };
    readonly sessionCapabilities?: {
      readonly resume?: unknown;
      readonly load?: unknown;
      readonly close?: unknown;
    };
  };
  readonly agentInfo?: {
    readonly name?: string;
    readonly version?: string;
  };
  readonly _meta?: {
    readonly antigravity?: {
      readonly tier?: unknown;
      readonly systemPrompt?: { readonly append?: boolean };
    };
  };
}

export async function spawnAndInitializeAcp(opts: {
  binary: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
  permissionHandler?: (params: unknown) => Promise<AcpPermissionOutcome> | AcpPermissionOutcome;
  elicitationHandler?: (params: unknown) => Promise<unknown>;
}): Promise<{ client: JsonRpcStdioClient; init: AcpInitializeResult }> {
  const client = new JsonRpcStdioClient(opts.binary, opts.args, { env: opts.env });
  const permissionHandler = opts.permissionHandler ?? selectFullAccessPermissionOption;

  client.setServerRequestHandler(async (req: JsonRpcServerRequest) => {
    if (req.method === 'session/request_permission') {
      return permissionHandler(req.params);
    }
    if (req.method === 'elicitation/create') {
      return opts.elicitationHandler ? opts.elicitationHandler(req.params) : { action: 'decline' };
    }
    return {};
  });

  try {
    const init = await client.request<AcpInitializeResult>('initialize', {
      protocolVersion: 1,
      clientCapabilities: { elicitation: { form: {} } },
      clientInfo: { name: 'izzy', version: '0.1.0' },
    });
    return { client, init };
  } catch (err) {
    await client.dispose().catch(() => {});
    throw err;
  }
}

export async function openOrResumeAcpSession(opts: {
  client: JsonRpcStdioClient;
  initResult: AcpInitializeResult | null;
  cwd: string;
  resumeProviderSessionId?: string;
  mcpEndpointUrl?: string;
  mcpBearerToken?: string;
  systemPromptAppend?: string;
}): Promise<AcpSessionMetadataResult> {
  const { client, initResult } = opts;
  const mcpServers = opts.mcpEndpointUrl
    ? [
        {
          type: 'http',
          name: 'izzy',
          url: opts.mcpEndpointUrl,
          headers: opts.mcpBearerToken
            ? [{ name: 'Authorization', value: `Bearer ${opts.mcpBearerToken}` }]
            : [],
        },
      ]
    : [];

  const appendMeta = opts.systemPromptAppend
    ? { _meta: { antigravity: { systemPrompt: { append: opts.systemPromptAppend } } } }
    : {};

  if (opts.resumeProviderSessionId) {
    const canResume = Boolean(initResult?.agentCapabilities?.sessionCapabilities?.resume);
    if (canResume) {
      const resumed = await client
        .request<AcpSessionMetadataResult>('session/resume', {
          sessionId: opts.resumeProviderSessionId,
          cwd: opts.cwd,
          mcpServers,
          ...appendMeta,
        })
        .catch(() => null);
      if (resumed) return resumed;
    }
    if (initResult?.agentCapabilities?.loadSession) {
      const loaded = await client
        .request<AcpSessionMetadataResult>('session/load', {
          sessionId: opts.resumeProviderSessionId,
          cwd: opts.cwd,
          mcpServers,
          ...appendMeta,
        })
        .then((res) => ({
          ...res,
          sessionId: res?.sessionId ?? opts.resumeProviderSessionId!,
        }))
        .catch(() => null);
      if (loaded) return loaded;
    }
  }

  return client.request<AcpSessionMetadataResult>('session/new', {
    cwd: opts.cwd,
    mcpServers,
    ...appendMeta,
  });
}

export function extractAcpConfigState(configOptions: readonly AcpConfigOption[]): AcpSessionConfigState {
  const modelOpt = configOptions.find((o) => o.id === 'model' || o.category === 'model');
  const thoughtOpt = configOptions.find(
    (o) => o.id === 'thought_level' || o.category === 'thought_level',
  );
  return {
    modelId: modelOpt?.currentValue ?? '',
    thinkingLevel: thoughtOpt?.currentValue ?? '',
    hasThoughtLevel: Boolean(thoughtOpt),
    supportedThoughtLevels: new Set((thoughtOpt?.options ?? []).map((o) => o.value)),
  };
}

export async function syncAcpSessionConfig(
  client: JsonRpcStdioClient,
  sessionConfigs: Map<string, AcpSessionConfigState>,
  sessionId: string,
  targetModelId: string,
  targetThinking: string,
): Promise<void> {
  let state = sessionConfigs.get(sessionId);
  if (!state) {
    state = {
      modelId: '',
      thinkingLevel: '',
      hasThoughtLevel: true,
      supportedThoughtLevels: new Set(),
    };
    sessionConfigs.set(sessionId, state);
  }

  if (targetModelId && targetModelId !== state.modelId) {
    const res = await client.request<{ configOptions?: readonly AcpConfigOption[] }>(
      'session/set_config_option',
      { sessionId, configId: 'model', value: targetModelId },
    );
    state = res?.configOptions
      ? extractAcpConfigState(res.configOptions)
      : { ...state, modelId: targetModelId };
    sessionConfigs.set(sessionId, state);
  }

  if (
    targetThinking &&
    targetThinking !== state.thinkingLevel &&
    state.hasThoughtLevel &&
    (state.supportedThoughtLevels.size === 0 || state.supportedThoughtLevels.has(targetThinking))
  ) {
    const res = await client.request<{ configOptions?: readonly AcpConfigOption[] }>(
      'session/set_config_option',
      { sessionId, configId: 'thought_level', value: targetThinking },
    );
    state = res?.configOptions
      ? extractAcpConfigState(res.configOptions)
      : { ...state, thinkingLevel: targetThinking };
    sessionConfigs.set(sessionId, state);
  }
}
