import { useRef, useState, type CSSProperties } from 'react';
import { CornerUpLeft, Plus, Send, ShieldCheck, X } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { VoiceDictationButton } from '@/components/patterns/VoiceDictationButton';
import voiceStyles from '@/components/patterns/VoiceDictation.module.css';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MessageTurn } from '@/features/chat/MessageTurn';
import { useEnsureSessionHydrated } from '@/features/chat/useEnsureSessionHydrated';
import { WorkbenchNavigationOverride } from '@/features/navigation/WorkbenchNavigationContext';
import { useComposerVoice } from '@/features/speech/useComposerVoice';
import { cn } from '@/lib/utils';
import { resolveSideComposerKey } from '@/store/sideChatStoreSlice';
import { resolveActiveSideSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_IDS: readonly string[] = [];

export function MobileSideChatSheet({
  open,
  workspaceId,
  parentSessionId,
  onClose,
}: {
  readonly open: boolean;
  readonly workspaceId: string | null;
  readonly parentSessionId: string | null;
  readonly onClose: () => void;
}) {
  const [full, setFull] = useState(false);
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const sideSessionIdsByParent = useWorkbenchStore((s) => s.sideSessionIdsByParent);
  const activeSideSessionByParent = useWorkbenchStore((s) => s.activeSideSessionByParent);
  const turnsBySession = useWorkbenchStore((s) => s.turnsBySession);
  const sideDraftQuotesByParent = useWorkbenchStore((s) => s.sideDraftQuotesByParent);
  const selectSideSession = useWorkbenchStore((s) => s.selectSideSession);
  const removeSideQuote = useWorkbenchStore((s) => s.removeSideQuote);
  const sendSideMessage = useWorkbenchStore((s) => s.sendSideMessage);
  const sendMessage = useWorkbenchStore((s) => s.sendMessage);

  const sideIds = parentSessionId
    ? (sideSessionIdsByParent[parentSessionId] ?? EMPTY_IDS)
    : EMPTY_IDS;
  const activeSideId = parentSessionId
    ? resolveActiveSideSessionId({
        parentSessionId,
        sessionsById,
        sideSessionIdsByParent,
        activeSideSessionByParent,
      })
    : null;
  useEnsureSessionHydrated({ sessionId: activeSideId, enabled: open });
  const sideComposerKey = parentSessionId
    ? resolveSideComposerKey(parentSessionId, activeSideId)
    : null;
  const draft = useWorkbenchStore((s) =>
    sideComposerKey ? (s.composerTextBySessionKey[sideComposerKey] ?? '') : '',
  );
  const setComposerText = useWorkbenchStore((s) => s.setComposerText);
  const quotes = parentSessionId ? (sideDraftQuotesByParent[parentSessionId] ?? []) : [];
  const turns = activeSideId ? (turnsBySession[activeSideId] ?? []) : [];

  const handleSend = async (overrideText?: string) => {
    const effective =
      overrideText ??
      (sideComposerKey
        ? (useWorkbenchStore.getState().composerTextBySessionKey[sideComposerKey] ?? draft)
        : draft);
    if (!workspaceId || !parentSessionId || (!effective.trim() && quotes.length === 0)) return;
    setSending(true);
    try {
      await sendSideMessage(workspaceId, parentSessionId, effective.trim());
    } finally {
      setSending(false);
    }
  };

  const voice = useComposerVoice({
    enabled: Boolean(sideComposerKey) && !sending,
    getText: () =>
      sideComposerKey
        ? (useWorkbenchStore.getState().composerTextBySessionKey[sideComposerKey] ?? draft)
        : '',
    setText: (nextText) => {
      if (sideComposerKey) setComposerText(sideComposerKey, nextText);
    },
    getInputElement: () => textareaRef.current,
    onAutoSend: (finalText) => {
      void handleSend(finalText);
    },
  });

  const handleSendReplyToMain = () => {
    if (!parentSessionId || turns.length === 0) return;
    const lastTurn = turns[turns.length - 1]!;
    const summary = lastTurn.items
      .filter((it) => it.type === 'assistant_text')
      .map((it) => it.text)
      .join('\n')
      .trim();
    if (!summary) return;
    void sendMessage(parentSessionId, summary.slice(0, 2000), []);
    onClose();
  };

  return (
    <MobileBottomSheet
      open={open}
      title="侧边聊天"
      detent="sidechat"
      full={full}
      onFullChange={setFull}
      onClose={onClose}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {sideIds.map((id) => {
              const s = sessionsById[id];
              if (!s) return null;
              const active = id === activeSideId;
              return (
                <Button
                  key={id}
                  type="button"
                  variant={active ? 'soft' : 'surface'}
                  size="xs"
                  onClick={() => {
                    if (parentSessionId) void selectSideSession(parentSessionId, id);
                  }}
                  className={cn('h-7 shrink-0 rounded-full px-2.5 text-[11.5px]')}
                >
                  {s.title}
                </Button>
              );
            })}
            {parentSessionId ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="新建侧边会话"
                onClick={() => void selectSideSession(parentSessionId, null)}
                className="size-7 shrink-0 rounded-full"
              >
                <Plus className="size-3.5" />
              </Button>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Badge variant="secondary" className="gap-1 px-2 text-[10.5px]">
              <ShieldCheck className="size-3 text-success" />
              <span>只读</span>
            </Badge>
            {turns.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="回传主会话"
                onClick={handleSendReplyToMain}
                className="size-7 rounded-full text-primary-text"
              >
                <CornerUpLeft className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-y-contain rounded-2xl border border-border/60 bg-background/60 px-3 py-3">
          {turns.length === 0 ? (
            <div className="m-auto text-[12.5px] text-muted-foreground">基于当前上下文追问</div>
          ) : (
            <WorkbenchNavigationOverride beforeNavigate={onClose}>
              {turns.map((turn) => (
                <MessageTurn key={turn.id} turn={turn} compact mobile />
              ))}
            </WorkbenchNavigationOverride>
          )}
        </div>

        {quotes.length > 0 && parentSessionId ? (
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {quotes.map((q) => (
              <div
                key={q.id}
                className="flex h-7 max-w-[200px] shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[11px]"
              >
                <span className="truncate">{q.quote}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="移除引用"
                  onClick={() => removeSideQuote(parentSessionId, q.id)}
                  className="size-4 text-muted-foreground"
                >
                  <X className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        <div data-mobile-sidechat-input-row="" className="flex shrink-0 items-end gap-2">
          <Textarea
            ref={textareaRef}
            value={draft}
            rows={1}
            enterKeyHint="enter"
            onFocus={() => setFull(true)}
            onChange={(e) => {
              if (sideComposerKey) setComposerText(sideComposerKey, e.target.value);
            }}
            data-voice-intent={voice.shellAura.active ? voice.shellAura.intent : undefined}
            style={
              voice.shellAura.active
                ? ({ '--voice-level': String(voice.shellAura.level) } as CSSProperties)
                : undefined
            }
            placeholder="侧边追问..."
            className={cn(
              'min-h-[42px] max-h-[110px] flex-1 resize-none rounded-2xl bg-card text-[16px]',
              voice.shellAura.active && voiceStyles.shellListening,
            )}
          />
          {voice.available ? (
            <div className="flex h-11 shrink-0 items-center">
              <VoiceDictationButton voice={voice} mobile />
            </div>
          ) : null}
          <Button
            type="button"
            size="icon-circle"
            disabled={sending || (!draft.trim() && quotes.length === 0)}
            aria-label="发送"
            onClick={() => void handleSend()}
            className="size-11 shrink-0"
          >
            <Send className="size-4" />
          </Button>
        </div>
      </div>
    </MobileBottomSheet>
  );
}
