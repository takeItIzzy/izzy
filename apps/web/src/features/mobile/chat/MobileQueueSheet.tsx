import { resolveEffectiveMessageOrigin, type MessageOrigin } from '@izzy/shared';
import { ArrowDown, ArrowUp, Pencil, Play, Send, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { MessageOriginCapsule } from '@/components/patterns/MessageOriginCapsule';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { moveQueueMessageByStep } from '@/features/chat/queue/queueDnDMath';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { ComposerController } from './MobileComposerDock';

const EMPTY_TITLES: Readonly<Record<string, string>> = {};

export interface MobileQueueSheetProps {
  readonly open: boolean;
  readonly controller: ComposerController;
  readonly onClose: () => void;
  readonly onOpenOrigin?: (origin: MessageOrigin) => void;
}

export function MobileQueueSheet({
  open,
  controller,
  onClose,
  onOpenOrigin,
}: MobileQueueSheetProps) {
  const {
    session,
    sessionQueue,
    replaceSessionQueue,
    directSendQueuedMessage,
    removeQueuedMessage,
    resumeSessionQueue,
    handleEditQueuedMessage,
  } = controller;

  const batches = sessionQueue?.batches ?? [];
  const allMessages = batches.flatMap((b) => b.messages);
  const originTitles = useWorkbenchStore(
    useShallow((s) => {
      if (!open || allMessages.length === 0) return EMPTY_TITLES;
      const out: Record<string, string> = {};
      for (const msg of allMessages) {
        const originId =
          msg.originSessionId ??
          (msg.origin?.kind === 'session_message' || msg.origin?.kind === 'workflow_handoff'
            ? msg.origin.sourceSessionId
            : undefined);
        if (originId && !(originId in out)) {
          const title = s.sessionsById[originId]?.title;
          if (title) out[originId] = title;
        }
      }
      return out;
    }),
  );

  const moveStep = (messageId: string, direction: 'up' | 'down') => {
    if (!session || !sessionQueue) return;
    const nextBatches = moveQueueMessageByStep(
      sessionQueue.batches,
      messageId,
      direction,
      () => `qb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    );
    void replaceSessionQueue(session.id, nextBatches);
  };

  return (
    <MobileBottomSheet open={open} title={`排队中 · ${allMessages.length} 条`} onClose={onClose}>
      <div className="flex flex-col gap-2.5">
        {session && sessionQueue?.paused ? (
          <Button
            type="button"
            variant="soft"
            onClick={() => void resumeSessionQueue(session.id)}
            className="h-10 w-full justify-center gap-1.5 rounded-xl text-[13px] font-medium"
          >
            <Play className="size-3.5 fill-current" />
            <span>恢复队列</span>
          </Button>
        ) : null}

        {allMessages.length === 0 ? (
          <div className="py-8 text-center text-[12.5px] text-muted-foreground">队列为空</div>
        ) : (
          allMessages.map((msg, idx) => {
            const origin = resolveEffectiveMessageOrigin(
              { origin: msg.origin, originSessionId: msg.originSessionId },
              (id) => originTitles[id],
            );
            return (
              <div
                key={msg.id}
                className="flex flex-col gap-2 rounded-2xl border border-border/75 bg-card p-3"
              >
                {origin ? (
                  <div className="flex items-center">
                    <MessageOriginCapsule
                      origin={origin}
                      onClick={
                        onOpenOrigin
                          ? () => {
                              onClose();
                              onOpenOrigin(origin);
                            }
                          : undefined
                      }
                      className="h-5 px-1.5"
                    />
                  </div>
                ) : null}
                <div className="line-clamp-3 text-[13px] leading-snug text-foreground">
                  {msg.text || '（附件消息）'}
                </div>
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="surface"
                      size="xs"
                      disabled={idx === 0}
                      aria-label="上移"
                      onClick={() => moveStep(msg.id, 'up')}
                      className="h-8 gap-1 rounded-lg px-2 text-[11.5px]"
                    >
                      <ArrowUp className="size-3.5" />
                      <span>上移</span>
                    </Button>
                    <Button
                      type="button"
                      variant="surface"
                      size="xs"
                      disabled={idx === allMessages.length - 1}
                      aria-label="下移"
                      onClick={() => moveStep(msg.id, 'down')}
                      className="h-8 gap-1 rounded-lg px-2 text-[11.5px]"
                    >
                      <ArrowDown className="size-3.5" />
                      <span>下移</span>
                    </Button>
                  </div>

                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="编辑回填"
                      onClick={() => {
                        handleEditQueuedMessage(msg);
                        onClose();
                      }}
                      className="size-8"
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="soft"
                      size="xs"
                      onClick={() => {
                        if (session) void directSendQueuedMessage(session.id, msg.id);
                        onClose();
                      }}
                      className="h-8 gap-1 rounded-lg px-2 text-[11.5px]"
                    >
                      <Send className="size-3" />
                      <span>立即发送</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="删除"
                      onClick={() => {
                        if (session) void removeQueuedMessage(session.id, msg.id);
                      }}
                      className="size-8 text-destructive hover:bg-destructive-soft"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </MobileBottomSheet>
  );
}
