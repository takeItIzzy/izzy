import type { Session } from '@izzy/shared';
import { useShallow } from 'zustand/react/shallow';
import { SessionStatusCard } from '@/components/patterns/SessionStatusCard';
import {
  openDesktopSession,
  useWorkbenchNavigation,
} from '@/features/navigation/WorkbenchNavigationContext';
import { resolveSessionCardViewModel } from '@/features/workspaces/sessionStatusCardSelector';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const MISSING_SESSION = { exists: false as const };

export interface InlineSessionCardProps {
  readonly sessionId: string;
  readonly compact?: boolean;
  readonly onOpenOriginSession?: (sessionId: string) => void;
  readonly onOpenSession?: (workspaceId: string, sessionId: string) => void;
}

export async function navigateToReferencedSession(opts: {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly kind: Session['kind'];
  readonly onOpenOriginSession?: (sessionId: string) => void;
  readonly onOpenSession?: (workspaceId: string, sessionId: string) => void;
}): Promise<void> {
  if (opts.kind === 'side') {
    opts.onOpenOriginSession?.(opts.sessionId);
    return;
  }
  if (opts.onOpenSession) {
    opts.onOpenSession(opts.workspaceId, opts.sessionId);
    return;
  }
  await openDesktopSession(opts.workspaceId, opts.sessionId);
}

export function InlineSessionCard({
  sessionId,
  compact = false,
  onOpenOriginSession,
  onOpenSession,
}: InlineSessionCardProps) {
  const nav = useWorkbenchNavigation();
  const data = useWorkbenchStore(
    useShallow((s) => {
      const session = s.sessionsById[sessionId];
      if (!session) return MISSING_SESSION;
      return {
        exists: true as const,
        workspaceId: session.workspaceId,
        kind: session.kind,
        ...resolveSessionCardViewModel(sessionId, undefined, s),
      };
    }),
  );

  if (!data.exists) {
    return (
      <span
        data-session-ref-deleted={sessionId}
        className="inline-flex w-fit items-center rounded-full border border-border bg-secondary px-2.5 py-1 text-[11.5px] text-muted-foreground"
      >
        会话已不存在
      </span>
    );
  }

  const handleClick = () => {
    void navigateToReferencedSession({
      sessionId,
      workspaceId: data.workspaceId,
      kind: data.kind,
      onOpenOriginSession: onOpenOriginSession ?? nav.openSideSession,
      onOpenSession: onOpenSession ?? nav.openSession,
    });
  };

  return (
    <div data-inline-session-card={sessionId} className="my-1.5 w-full">
      <SessionStatusCard
        auraId={`inline-session-${sessionId}`}
        status={data.status}
        statusLabel={data.statusLabel}
        directoryLabel={data.directoryLabel}
        title={data.title}
        preview={data.preview}
        footerMeta={data.footerMeta}
        onClick={handleClick}
        className={cn('w-full', compact ? 'max-w-full' : 'max-w-[min(92%,420px)]')}
      />
    </div>
  );
}
