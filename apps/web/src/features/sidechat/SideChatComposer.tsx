import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { QuoteReference, Session } from '@izzy/shared';
import { ComposerActionButton } from '@/components/patterns/ComposerActionButton';
import { ComposerShell } from '@/components/patterns/ComposerShell';
import { QuoteReferenceCard } from '@/components/patterns/QuoteReferenceCard';
import { VoiceDictationButton } from '@/components/patterns/VoiceDictationButton';
import { Textarea } from '@/components/ui/textarea';
import { ComposerModelControls } from '@/features/chat/ComposerModelControls';
import { SessionUserInputDock } from '@/features/chat/SessionUserInputDock';
import { useComposerKeyboard } from '@/features/chat/useComposerKeyboard';
import { useKeyedSubmitting } from '@/features/chat/useKeyedSubmitting';
import { useComposerVoice } from '@/features/speech/useComposerVoice';
import { cn } from '@/lib/utils';
import { resolveSideComposerKey } from '@/store/sideChatStoreSlice';
import { resolveActiveSideSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_QUOTES: readonly QuoteReference[] = [];

export function canAutoFocusSideChatComposer(opts: {
  readonly sideChatOpen: boolean;
  readonly hasPendingUserInput: boolean;
  readonly hasBlockingOverlay: boolean;
}): boolean {
  return opts.sideChatOpen && !opts.hasPendingUserInput && !opts.hasBlockingOverlay;
}

function scheduleSideChatFocus(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  parentSessionId: string,
): () => void {
  const rafId = window.requestAnimationFrame(() => {
    const s = useWorkbenchStore.getState();
    const activeSideId = resolveActiveSideSessionId({
      parentSessionId,
      sessionsById: s.sessionsById,
      sideSessionIdsByParent: s.sideSessionIdsByParent,
      activeSideSessionByParent: s.activeSideSessionByParent,
    });
    const hasPendingUserInput = Boolean(activeSideId && s.pendingUserInputsBySession[activeSideId]);
    const hasBlockingOverlay =
      s.dirtyArchiveConflict !== null ||
      s.pendingDirtyLru !== null ||
      s.pendingDeleteTaskId !== null ||
      s.lightboxArtifact !== null;
    if (
      canAutoFocusSideChatComposer({
        sideChatOpen: Boolean(s.sideChatOpenBySession[parentSessionId]),
        hasPendingUserInput,
        hasBlockingOverlay,
      })
    ) {
      textareaRef.current?.focus({ preventScroll: true });
    }
  });
  return () => window.cancelAnimationFrame(rafId);
}

interface SideChatComposerProps {
  readonly workspaceId: string;
  readonly parentSessionId: string;
  readonly session: Session | undefined;
  readonly sideChatOpen: boolean;
  readonly focusNonce: number;
  readonly onJumpQuote: (quote: QuoteReference) => void;
}

export function SideChatComposer({
  workspaceId,
  parentSessionId,
  session,
  sideChatOpen,
  focusNonce,
  onJumpQuote,
}: SideChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sideComposerKey = resolveSideComposerKey(parentSessionId, session?.id);
  const text = useWorkbenchStore((s) => s.composerTextBySessionKey[sideComposerKey] ?? '');
  const setComposerText = useWorkbenchStore((s) => s.setComposerText);
  const { submitting, runForKey } = useKeyedSubmitting(sideComposerKey);

  const sideDraftModel = useWorkbenchStore((s) => s.sideDraftModel);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const rawDraftQuotes = useWorkbenchStore((s) => s.sideDraftQuotesByParent[parentSessionId]);
  const draftQuotes = useMemo(() => rawDraftQuotes ?? EMPTY_QUOTES, [rawDraftQuotes]);
  const setSessionModel = useWorkbenchStore((s) => s.setSessionModel);
  const resumeSession = useWorkbenchStore((s) => s.resumeSession);
  const setSideDraftModel = useWorkbenchStore((s) => s.setSideDraftModel);
  const removeSideQuote = useWorkbenchStore((s) => s.removeSideQuote);
  const sendSideMessage = useWorkbenchStore((s) => s.sendSideMessage);
  const stopGeneration = useWorkbenchStore((s) => s.stopGeneration);

  const isNewSideChat = sideChatOpen && !session;

  useEffect(() => {
    if (!isNewSideChat) return;
    return scheduleSideChatFocus(textareaRef, parentSessionId);
  }, [isNewSideChat, parentSessionId]);

  useEffect(() => {
    if (!sideChatOpen || focusNonce === 0) return;
    return scheduleSideChatFocus(textareaRef, parentSessionId);
  }, [sideChatOpen, focusNonce, parentSessionId]);

  useEffect(() => {
    if (!sideChatOpen || draftQuotes.length === 0) return;
    return scheduleSideChatFocus(textareaRef, parentSessionId);
  }, [sideChatOpen, draftQuotes.length, parentSessionId]);

  const isRunning = session?.status === 'running';
  const pendingUserInput = session ? pendingUserInputsBySession[session.id] : undefined;
  const mainPaneHidden = useWorkbenchStore(
    (s) => s.mainView !== 'workspace' || (s.rightDrawerMode !== 'closed' && s.mainPaneCollapsed),
  );
  const lastTurnStatus = useWorkbenchStore((s) => {
    if (!session) return undefined;
    const turns = s.turnsBySession[session.id];
    return turns && turns.length > 0 ? turns[turns.length - 1]!.status : undefined;
  });
  const canResume = Boolean(
    session &&
    !isRunning &&
    !pendingUserInput &&
    (session.status === 'error' || lastTurnStatus === 'failed' || lastTurnStatus === 'interrupted'),
  );
  const providerLocked = Boolean(session?.providerLocked);
  const hasContent = Boolean(text.trim()) || draftQuotes.length > 0;

  const selection = session
    ? {
        provider: session.provider,
        modelId: session.modelId,
        thinkingLevel: session.thinkingLevel,
      }
    : sideDraftModel;

  const handleSend = async (overrideText?: string) => {
    const effective =
      overrideText ??
      useWorkbenchStore.getState().composerTextBySessionKey[sideComposerKey] ??
      text;
    if (submitting || (!effective.trim() && draftQuotes.length === 0)) return;
    const submitKey = sideComposerKey;
    const payload = effective.trim();
    await runForKey(submitKey, async () => {
      await sendSideMessage(workspaceId, parentSessionId, payload);
    });
  };

  const voice = useComposerVoice({
    enabled: !submitting,
    getText: () => useWorkbenchStore.getState().composerTextBySessionKey[sideComposerKey] ?? text,
    setText: (nextText) => setComposerText(sideComposerKey, nextText),
    getInputElement: () => textareaRef.current,
    onAutoSend: (finalText) => {
      void handleSend(finalText);
    },
  });

  useComposerKeyboard({
    enabled: sideChatOpen && !mainPaneHidden && !pendingUserInput && hasContent && !submitting,
    canSubmit: hasContent && !submitting,
    canEnqueue: false,
    scope: 'sidechat',
    onSend: () => {
      void handleSend();
    },
    onEnqueue: () => {
      void handleSend();
    },
  });

  return (
    <div className="shrink-0 px-2 pt-2 pb-2">
      <SessionUserInputDock sessionId={session?.id} compact keyboardEnabled={sideChatOpen} />
      <ComposerShell
        surface="desktop"
        voiceAura={voice.shellAura}
        header={
          draftQuotes.length > 0 ? (
            <div className="flex max-h-[168px] flex-col gap-1.5 overflow-y-auto px-1 pt-1 pb-0.5">
              {draftQuotes.map((q) => (
                <QuoteReferenceCard
                  key={q.id}
                  quote={q.quote}
                  comment={q.annotationComment}
                  tone="quote"
                  collapsible
                  className="rounded-sm"
                  onJump={() => onJumpQuote(q)}
                  onRemove={() => removeSideQuote(parentSessionId, q.id)}
                />
              ))}
            </div>
          ) : undefined
        }
        leading={
          <ComposerModelControls
            selection={selection}
            providerLocked={providerLocked}
            isCenteredDraft={false}
            onChangeModel={(provider, modelId, thinkingLevel) => {
              if (session) {
                void setSessionModel(session.id, provider, modelId, thinkingLevel);
              } else {
                setSideDraftModel(provider, modelId, thinkingLevel);
              }
            }}
          />
        }
        trailing={
          <>
            {voice.available ? <VoiceDictationButton voice={voice} compact /> : null}
            <ComposerActionButton
              compact
              hasContent={hasContent}
              isRunning={Boolean(isRunning)}
              hasPendingUserInput={Boolean(pendingUserInput)}
              canInterrupt={Boolean(session)}
              canResume={canResume}
              submitting={submitting}
              onSend={() => void handleSend()}
              onStop={() => {
                if (session) void stopGeneration(session.id);
              }}
              onResume={() => {
                if (session) void resumeSession(session.id);
              }}
            />
          </>
        }
      >
        <Textarea
          ref={textareaRef}
          data-sidechat-input="true"
          value={text}
          onChange={(e) => setComposerText(sideComposerKey, e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.altKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault();
              if (e.repeat) return;
              void handleSend();
            }
          }}
          placeholder="输入消息..."
          className={cn(
            'min-h-[56px] max-h-[180px] w-full resize-none overflow-y-auto rounded-t-lg rounded-b-none border-0 bg-transparent px-3.5 pb-1 text-[13.5px] leading-relaxed text-foreground shadow-none placeholder:text-muted-foreground md:text-[13.5px] dark:bg-transparent',
            draftQuotes.length > 0 ? 'pt-2' : 'pt-3',
          )}
        />
      </ComposerShell>
    </div>
  );
}
