import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArchiveRestore,
  AtSign,
  Globe,
  Highlighter,
  ListOrdered,
  Lock,
  MessageSquare,
  Paperclip,
  X,
} from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { ComposerActionButton } from '@/components/patterns/ComposerActionButton';
import { ComposerShell } from '@/components/patterns/ComposerShell';
import { ModelSheetTrigger } from '@/components/patterns/ModelSelectorPopover';
import { notifyToast } from '@/components/patterns/notifyToast';
import { VoiceDictationButton } from '@/components/patterns/VoiceDictationButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SessionUserInputDock } from '@/features/chat/SessionUserInputDock';
import type { useComposerController } from '@/features/chat/useComposerController';
import { useComposerVoice } from '@/features/speech/useComposerVoice';
import { isSessionWaitingForSubworkflow } from '@/features/workflows/workflowHierarchySelectors';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export type ComposerController = ReturnType<typeof useComposerController>;
export type MobileQueueEnqueueOutcome = 'queued' | 'dispatched' | 'failed';

export interface MobileQueueHoldStartOptions {
  readonly canHold: boolean;
  readonly isStillRunning: () => boolean;
  readonly onHoldChange: (holding: boolean) => void;
  readonly onSendDirect: () => void;
  readonly onEnqueue: () => Promise<MobileQueueEnqueueOutcome>;
  readonly onQueued: () => void;
}

export function createMobileQueueHoldController() {
  let holdStartTimer: ReturnType<typeof setTimeout> | null = null;
  let holdFireTimer: ReturnType<typeof setTimeout> | null = null;
  let holding = false;
  let firedLong = false;
  let activeOnHoldChange: ((holding: boolean) => void) | null = null;

  const clearTimers = () => {
    if (holdStartTimer !== null) clearTimeout(holdStartTimer);
    if (holdFireTimer !== null) clearTimeout(holdFireTimer);
    holdStartTimer = null;
    holdFireTimer = null;
    if (holding) {
      holding = false;
      activeOnHoldChange?.(false);
    }
    activeOnHoldChange = null;
  };

  return {
    start(opts: MobileQueueHoldStartOptions) {
      firedLong = false;
      clearTimers();
      if (!opts.canHold) return;
      activeOnHoldChange = opts.onHoldChange;
      holdStartTimer = setTimeout(() => {
        holding = true;
        opts.onHoldChange(true);
      }, 100);
      holdFireTimer = setTimeout(() => {
        firedLong = true;
        clearTimers();
        if (!opts.isStillRunning()) {
          opts.onSendDirect();
          return;
        }
        void opts.onEnqueue().then((outcome) => {
          if (outcome === 'queued') {
            opts.onQueued();
          }
        });
      }, 350);
    },
    cancel() {
      clearTimers();
    },
    consumeClickSkip(): boolean {
      if (!firedLong) return false;
      firedLong = false;
      return true;
    },
    dispose() {
      clearTimers();
      firedLong = false;
    },
  };
}

export interface MobileComposerDockProps {
  readonly controller: ComposerController;
  readonly onOpenModelSheet: () => void;
  readonly onOpenQueueSheet?: () => void;
  readonly onOpenAnnotationsSheet?: () => void;
  readonly onOpenWebAnnotationsSheet?: () => void;
  readonly onOpenSideChatSheet?: () => void;
  readonly onToggleMentionStrip?: () => void;
  readonly mentionSlot?: React.ReactNode;
}

export function MobileComposerDock({
  controller,
  onOpenModelSheet,
  onOpenQueueSheet,
  onOpenAnnotationsSheet,
  onOpenWebAnnotationsSheet,
  onOpenSideChatSheet,
  onToggleMentionStrip,
  mentionSlot,
}: MobileComposerDockProps) {
  const {
    workspace,
    session,
    text,
    setText,
    attachments,
    restoredAttachments,
    addFiles,
    removeAttachment,
    removeRestoredAttachment,
    submitting,
    uploadProgress,
    modelSelection,
    pendingUserInput,
    sessionQueue,
    pendingAnnotations,
    webAnnotationGroups,
    hasComposerContent,
    handleSend,
    handleEnqueue,
    stopGeneration,
    unarchiveWorkspace,
    sideSessionCount,
  } = controller;

  const models = useWorkbenchStore((s) => s.models);
  const lastTurnStatus = useWorkbenchStore((s) =>
    session ? s.turnsBySession[session.id]?.at(-1)?.status : undefined,
  );
  const resumeSession = useWorkbenchStore((s) => s.resumeSession);
  const isWaitingSubworkflow = useWorkbenchStore((s) =>
    isSessionWaitingForSubworkflow(session, s.workflowRunsById),
  );

  const [holdingQueue, setHoldingQueue] = useState(false);
  const [queuePulse, setQueuePulse] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdController = useMemo(() => createMobileQueueHoldController(), []);

  const voice = useComposerVoice({
    enabled: workspace?.status !== 'archived' && !submitting,
    getText: () =>
      useWorkbenchStore.getState().composerTextBySessionKey[controller.composerKey] ?? text,
    setText,
    getInputElement: () => textareaRef.current,
    onAutoSend: (finalText) => {
      void handleSend(finalText);
    },
  });

  const isRunning = session?.status === 'running';
  const canHoldQueue = isRunning && hasComposerContent && Boolean(session);
  const canResume = Boolean(
    session && !isRunning && (lastTurnStatus === 'failed' || lastTurnStatus === 'interrupted'),
  );
  const queueCount = sessionQueue
    ? sessionQueue.batches.reduce((sum, b) => sum + b.messages.length, 0)
    : 0;
  const sideCount = sideSessionCount;
  const webAnnotationCount = (webAnnotationGroups ?? []).reduce(
    (sum, g) => sum + g.comments.length,
    0,
  );

  useEffect(() => {
    if (!canHoldQueue) holdController.cancel();
  }, [canHoldQueue, holdController]);

  useEffect(
    () => () => {
      holdController.dispose();
      if (pulseTimerRef.current !== null) clearTimeout(pulseTimerRef.current);
    },
    [holdController],
  );

  const clearHold = () => {
    holdController.cancel();
  };

  const handlePointerDown = () => {
    const targetSessionId = session?.id;
    holdController.start({
      canHold: canHoldQueue && Boolean(targetSessionId),
      isStillRunning: () =>
        Boolean(
          targetSessionId &&
          useWorkbenchStore.getState().sessionsById[targetSessionId]?.status === 'running',
        ),
      onHoldChange: setHoldingQueue,
      onSendDirect: () => {
        void handleSend();
      },
      onEnqueue: () => handleEnqueue(),
      onQueued: () => {
        notifyToast('info', '已加入队列');
        setQueuePulse(true);
        if (pulseTimerRef.current !== null) clearTimeout(pulseTimerRef.current);
        pulseTimerRef.current = setTimeout(() => {
          pulseTimerRef.current = null;
          setQueuePulse(false);
        }, 450);
      },
    });
  };

  const handleSendClick = () => {
    if (holdController.consumeClickSkip()) {
      return;
    }
    void handleSend();
  };

  if (workspace?.status === 'archived') {
    return (
      <div className="shrink-0 px-3 pt-2 pb-[max(10px,env(safe-area-inset-bottom,0px))]">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 shadow-card">
          <div className="flex items-center gap-2 text-[12.5px] text-secondary-foreground">
            <Lock className="size-3.5 text-muted-foreground" />
            <span>已归档</span>
          </div>
          <Button
            variant="soft"
            size="xs"
            onClick={() => void unarchiveWorkspace(workspace.id)}
            className="gap-1"
          >
            <ArchiveRestore className="size-3.5" />
            <span>恢复</span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}
      className="flex shrink-0 flex-col gap-1.5 px-3 pt-1.5"
    >
      {session && pendingUserInput ? <SessionUserInputDock sessionId={session.id} /> : null}

      {queueCount > 0 ||
      pendingAnnotations.length > 0 ||
      webAnnotationCount > 0 ||
      sideCount > 0 ? (
        <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {queueCount > 0 ? (
            <Button
              type="button"
              variant="surface"
              size="xs"
              data-mobile-queue-pill=""
              onClick={onOpenQueueSheet}
              className={cn(
                'h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-[11.5px] font-medium transition-transform',
                queuePulse && 'scale-105 border-primary',
                sessionQueue?.paused && 'border-warning/60 text-warning',
              )}
            >
              <ListOrdered className="size-3.5" />
              <span>
                {sessionQueue?.paused ? `已暂停 · ${queueCount} 条` : `排队中 · ${queueCount} 条`}
              </span>
            </Button>
          ) : null}
          {pendingAnnotations.length > 0 ? (
            <Button
              type="button"
              variant="surface"
              size="xs"
              onClick={onOpenAnnotationsSheet}
              className="h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-[11.5px] font-medium"
            >
              <Highlighter className="size-3.5 text-warning" />
              <span>待发批注 · {pendingAnnotations.length} 条</span>
            </Button>
          ) : null}
          {webAnnotationCount > 0 ? (
            <Button
              type="button"
              variant="surface"
              size="xs"
              onClick={onOpenWebAnnotationsSheet}
              className="h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-[11.5px] font-medium"
            >
              <Globe className="size-3.5 text-primary" />
              <span>网页标注 · {webAnnotationCount} 条</span>
            </Button>
          ) : null}
          {sideCount > 0 ? (
            <Button
              type="button"
              variant="surface"
              size="xs"
              onClick={onOpenSideChatSheet}
              className="h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-[11.5px] font-medium"
            >
              <MessageSquare className="size-3.5" />
              <span>侧边聊天 · {sideCount}</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {mentionSlot}

      {restoredAttachments.length > 0 || attachments.length > 0 ? (
        <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {restoredAttachments.map((att) => (
            <div
              key={att.id}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-2.5 text-[11.5px]"
            >
              <span className="max-w-[140px] truncate text-foreground">{att.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`移除 ${att.name}`}
                onClick={() => removeRestoredAttachment(att.id)}
                className="size-5 text-muted-foreground"
              >
                <X className="size-3" />
              </Button>
            </div>
          ))}
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-card px-2.5 text-[11.5px]"
            >
              <span className="max-w-[140px] truncate text-foreground">{att.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`移除 ${att.name}`}
                onClick={() => removeAttachment(att.id)}
                className="size-5 text-muted-foreground"
              >
                <X className="size-3" />
              </Button>
            </div>
          ))}
        </div>
      ) : null}

      <ComposerShell
        surface="mobile"
        voiceAura={voice.shellAura}
        header={
          isWaitingSubworkflow ? (
            <div
              data-mobile-composer-suspended-bar
              className="flex items-center gap-2 border-b border-border/70 bg-secondary/50 px-3 py-1.5 text-[11.5px] text-secondary-foreground"
            >
              <AuraOrbLoader pulseSeq={1} className="shrink-0" />
              <span className="truncate">挂起等待子流完成 · 可直接发消息插话</span>
            </div>
          ) : undefined
        }
        leading={
          <>
            <Input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="添加附件"
              onClick={() => fileInputRef.current?.click()}
              className="size-8 rounded-xl text-secondary-foreground"
            >
              <Paperclip className="size-4" />
            </Button>
            {onToggleMentionStrip ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="引用任务或工作流"
                onClick={onToggleMentionStrip}
                className="size-8 rounded-xl text-secondary-foreground"
              >
                <AtSign className="size-4" />
              </Button>
            ) : null}
            <ModelSheetTrigger
              selection={modelSelection}
              models={models}
              onOpen={onOpenModelSheet}
            />
          </>
        }
        trailing={
          <>
            {voice.available ? <VoiceDictationButton voice={voice} mobile /> : null}
            <div
              data-mobile-action-wrap=""
              onPointerDown={handlePointerDown}
              onPointerUp={clearHold}
              onPointerCancel={clearHold}
              onPointerLeave={clearHold}
              className="relative flex size-11 shrink-0 items-center justify-center rounded-full touch-none"
            >
              {holdingQueue && canHoldQueue ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full [background:conic-gradient(var(--primary)_0deg,var(--primary)_320deg,var(--border)_320deg)] [mask-image:radial-gradient(farthest-side,transparent_calc(100%_-_2.5px),var(--foreground)_calc(100%_-_2.5px))]"
                />
              ) : null}
              <ComposerActionButton
                hasContent={hasComposerContent}
                isRunning={Boolean(isRunning)}
                hasPendingUserInput={Boolean(pendingUserInput)}
                canInterrupt={Boolean(session)}
                canResume={canResume}
                submitting={submitting}
                uploadProgress={uploadProgress}
                onSend={handleSendClick}
                onStop={() => {
                  if (session) void stopGeneration(session.id);
                }}
                onResume={
                  session
                    ? () => {
                        void resumeSession(session.id);
                      }
                    : undefined
                }
              />
            </div>
          </>
        }
      >
        <Textarea
          ref={textareaRef}
          data-mobile-composer-input=""
          value={text}
          rows={1}
          enterKeyHint="enter"
          onChange={(e) => setText(e.target.value)}
          placeholder={
            isRunning ? '输入补充指令（点击直发 · 长按入队）...' : '输入消息，Return 换行...'
          }
          className="min-h-[42px] max-h-[128px] resize-none border-0 bg-transparent px-3.5 pt-2.5 pb-1 text-[16px] leading-snug shadow-none focus-visible:border-transparent dark:bg-transparent"
        />
      </ComposerShell>
    </div>
  );
}
