import { useEffect } from 'react';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export function useEnsureSessionHydrated({
  sessionId,
  enabled = true,
}: {
  readonly sessionId: string | null | undefined;
  readonly enabled?: boolean;
}): void {
  const session = useWorkbenchStore((s) => (sessionId ? s.sessionsById[sessionId] : undefined));
  const hasRawTurns = useWorkbenchStore((s) =>
    sessionId ? s.turnsBySession[sessionId] !== undefined : false,
  );
  const isStale = useWorkbenchStore((s) =>
    sessionId ? Boolean(s.staleTurnsBySession[sessionId]) : false,
  );
  const isLoading = useWorkbenchStore((s) =>
    sessionId ? Boolean(s.loadingTurnsBySession[sessionId]) : false,
  );
  const loadError = useWorkbenchStore((s) =>
    sessionId ? s.turnLoadErrorBySession[sessionId] : undefined,
  );
  const ensureSessionHydrated = useWorkbenchStore((s) => s.ensureSessionHydrated);

  const hasExpectedTurns = Boolean(session && (session.providerLocked || session.turnCount > 0));

  useEffect(() => {
    if (!enabled || !sessionId || !session || isLoading || loadError) return;
    if ((!hasRawTurns && hasExpectedTurns) || isStale) {
      void ensureSessionHydrated(sessionId);
    }
  }, [
    enabled,
    ensureSessionHydrated,
    hasExpectedTurns,
    hasRawTurns,
    isLoading,
    isStale,
    loadError,
    session,
    sessionId,
  ]);
}
