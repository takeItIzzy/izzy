import type { PendingUserInputRequest } from '@izzy/shared';
import { UserInputDockCard } from '@/components/patterns/UserInputDockCard';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_ANSWERS = {};

export function resolveUserInputKeyboardOwner(opts: {
  readonly sideChatOpen: boolean;
  readonly primarySessionId: string | undefined;
  readonly sideSessionId: string | null | undefined;
  readonly pendingUserInputsBySession: Record<string, PendingUserInputRequest>;
}): 'side' | 'primary' | 'none' {
  if (
    opts.sideChatOpen &&
    opts.sideSessionId &&
    opts.pendingUserInputsBySession[opts.sideSessionId]
  ) {
    return 'side';
  }
  if (opts.primarySessionId && opts.pendingUserInputsBySession[opts.primarySessionId]) {
    return 'primary';
  }
  return 'none';
}

export function SessionUserInputDock({
  sessionId,
  compact = false,
  keyboardEnabled = true,
}: {
  readonly sessionId: string | undefined;
  readonly compact?: boolean;
  readonly keyboardEnabled?: boolean;
}) {
  const pending = useWorkbenchStore((s) =>
    sessionId ? s.pendingUserInputsBySession[sessionId] : undefined,
  );
  const answers = useWorkbenchStore((s) =>
    pending ? (s.userInputDraftsByRequestId[pending.requestId] ?? EMPTY_ANSWERS) : EMPTY_ANSWERS,
  );
  const submitting = useWorkbenchStore((s) =>
    sessionId ? Boolean(s.submittingUserInputBySession[sessionId]) : false,
  );
  const setUserInputDraftAnswer = useWorkbenchStore((s) => s.setUserInputDraftAnswer);
  const resolveUserInput = useWorkbenchStore((s) => s.resolveUserInput);

  if (!sessionId || !pending) return null;

  return (
    <UserInputDockCard
      request={pending}
      answers={answers}
      submitting={submitting}
      compact={compact}
      keyboardEnabled={keyboardEnabled}
      onChangeAnswer={(qId, answer) => setUserInputDraftAnswer(pending.requestId, qId, answer)}
      onSubmit={() => void resolveUserInput(sessionId, pending.requestId, 'submit', answers)}
      onSkip={() => void resolveUserInput(sessionId, pending.requestId, 'skip')}
    />
  );
}
