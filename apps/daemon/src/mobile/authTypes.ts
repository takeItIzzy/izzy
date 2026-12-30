import type { AuthPrincipalKind, TailscaleServeStatus } from '@izzy/shared';

export interface AuthContext {
  readonly kind: AuthPrincipalKind;
  readonly deviceId: string | null;
}

export interface AuthVerifier {
  verifyBearer(token: string): boolean;
  verifyDeviceCookie(cookieHeader: string | undefined): AuthContext | null;
  verifyHttpRequest(opts: {
    readonly authorization?: string;
    readonly queryToken?: string;
    readonly cookie?: string;
  }): AuthContext | null;
}

export interface TailscaleOriginDetector {
  detectHttpsOrigin(): Promise<string | null>;
  inspectServe?(port: number): Promise<{
    readonly origin: string | null;
    readonly status: TailscaleServeStatus;
  }>;
  enableServe?(port: number): Promise<string>;
  ensureAutoServe?(port: number): Promise<string | null>;
}

export interface PushDispatcher {
  onUserInputRequired(input: {
    readonly workspaceId: string;
    readonly workspaceTitle: string;
    readonly sessionId: string;
    readonly promptPreview: string;
  }): void;
  onWorkflowAttention(input: {
    readonly workspaceId: string;
    readonly runId: string;
    readonly runName: string;
    readonly reason: 'waiting_input' | 'paused_limit' | 'error';
    readonly detail?: string;
  }): void;
  onTurnSettled(input: {
    readonly workspaceId: string;
    readonly workspaceTitle: string;
    readonly sessionId: string;
    readonly status: 'completed' | 'failed';
  }): void;
}
