import type {
  ArtifactKind,
  FileAttachment,
  ModelDescriptor,
  ProviderCapabilities,
  ProviderHealth,
  ProviderId,
  ThinkingLevel,
  ToolCallPayload,
  UserInputAction,
  UserInputAnswer,
  UserInputOrigin,
  UserInputQuestion,
} from '@izzy/shared';

export type SessionAccessMode = 'full' | 'read-only' | 'mcp-only';

export interface ProviderSessionHandle {
  readonly provider: ProviderId;
  readonly providerSessionId: string;
  readonly cwd: string;
  readonly modelId: string;
  readonly thinkingLevel: ThinkingLevel;
  readonly accessMode: SessionAccessMode;
}

export interface OpenProviderSessionInput {
  readonly productSessionId: string;
  readonly cwd: string;
  readonly modelId: string;
  readonly thinkingLevel: ThinkingLevel;
  readonly accessMode: SessionAccessMode;
  readonly resumeProviderSessionId?: string;
  readonly mcpEndpointUrl?: string;
  readonly mcpBearerToken?: string;
  readonly mcpAllowedTools?: readonly string[];
  readonly systemPromptAppend?: string;
  readonly resumedExtraSystemPrompt?: string;
}

export interface ProviderTurnMessageSegment {
  readonly text: string;
  readonly attachments: readonly FileAttachment[];
}

export interface ProviderTurnInput {
  readonly text: string;
  readonly attachments: readonly FileAttachment[];
  readonly messages?: readonly ProviderTurnMessageSegment[];
  readonly modelId: string;
  readonly thinkingLevel: ThinkingLevel;
}

export type CanonicalProviderEvent =
  | { readonly type: 'reasoning_delta'; readonly itemId: string; readonly delta: string }
  | { readonly type: 'reasoning_done'; readonly itemId: string; readonly durationMs?: number }
  | { readonly type: 'assistant_delta'; readonly itemId: string; readonly delta: string }
  | { readonly type: 'tool_start'; readonly itemId: string; readonly tool: ToolCallPayload }
  | {
      readonly type: 'tool_update';
      readonly itemId: string;
      readonly tool: Partial<ToolCallPayload> & { readonly id: string };
    }
  | { readonly type: 'tool_end'; readonly itemId: string; readonly tool: ToolCallPayload }
  | {
      readonly type: 'artifact_candidate';
      readonly filePath: string;
      readonly title?: string;
      readonly kind?: ArtifactKind;
    }
  | {
      readonly type: 'user_input_requested';
      readonly requestId: string;
      readonly origin: UserInputOrigin;
      readonly title?: string;
      readonly questions: readonly UserInputQuestion[];
    }
  | {
      readonly type: 'async_user_input_suggested';
      readonly requestId: string;
      readonly title?: string;
      readonly questions: readonly UserInputQuestion[];
    }
  | { readonly type: 'turn_completed' }
  | { readonly type: 'turn_interrupted' }
  | { readonly type: 'turn_failed'; readonly code: string; readonly message: string };

export interface ProviderUserInputResolution {
  readonly action: UserInputAction;
  readonly questions: readonly UserInputQuestion[];
  readonly answers: Record<string, UserInputAnswer>;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly capabilities: ProviderCapabilities;

  checkHealth(): Promise<ProviderHealth>;
  listModels(opts?: { forceRefresh?: boolean }): Promise<readonly ModelDescriptor[]>;

  openSession(input: OpenProviderSessionInput): Promise<ProviderSessionHandle>;
  sendTurn(
    handle: ProviderSessionHandle,
    input: ProviderTurnInput,
    signal: AbortSignal,
  ): AsyncIterable<CanonicalProviderEvent>;
  steerTurn?(handle: ProviderSessionHandle, input: ProviderTurnInput): Promise<void>;
  resolveUserInput?(
    handle: ProviderSessionHandle,
    requestId: string,
    resolution: ProviderUserInputResolution,
  ): Promise<void>;
  interruptTurn(handle: ProviderSessionHandle): Promise<void>;
  closeSession(handle: ProviderSessionHandle): Promise<void>;
  dispose?(): Promise<void>;
}
