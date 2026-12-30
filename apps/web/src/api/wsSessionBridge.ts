type DevicesUpdatedListener = () => void;

const deviceListeners = new Set<DevicesUpdatedListener>();
let presenceSender: ((visible: boolean, focusedSessionId: string | null) => void) | null = null;
let resumeChecker: (() => void) | null = null;
let sessionReadSender: ((sessionId: string, upToTurnSeq: number) => void) | null = null;
let butlerReadSender: ((upToEntrySeq: number) => void) | null = null;
let activelyViewedSessionId: string | null = null;

export function registerWsControlHandlers(handlers: {
  readonly sendPresence: (visible: boolean, focusedSessionId: string | null) => void;
  readonly handleResumeCheck: () => void;
  readonly sendMarkSessionRead?: (sessionId: string, upToTurnSeq: number) => void;
  readonly sendMarkButlerRead?: (upToEntrySeq: number) => void;
}): void {
  presenceSender = handlers.sendPresence;
  resumeChecker = handlers.handleResumeCheck;
  sessionReadSender = handlers.sendMarkSessionRead ?? null;
  butlerReadSender = handlers.sendMarkButlerRead ?? null;
}

export function reportClientPresence(visible: boolean, focusedSessionId: string | null): void {
  presenceSender?.(visible, focusedSessionId);
}

export function reportSessionRead(sessionId: string, upToTurnSeq: number): void {
  sessionReadSender?.(sessionId, upToTurnSeq);
}

export function reportButlerRead(upToEntrySeq: number): void {
  butlerReadSender?.(upToEntrySeq);
}

export function setActivelyViewedSessionId(sessionId: string | null): void {
  activelyViewedSessionId = sessionId;
}

export function getActivelyViewedSessionId(): string | null {
  return activelyViewedSessionId;
}

export function triggerWsResumeCheck(): void {
  resumeChecker?.();
}

export function subscribeMobileDevicesUpdated(listener: DevicesUpdatedListener): () => void {
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

export function emitMobileDevicesUpdated(): void {
  for (const listener of deviceListeners) {
    listener();
  }
}
