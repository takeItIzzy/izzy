import { AlertTriangle, GitBranch, RotateCcw } from 'lucide-react';
import { StepProgressCard } from '@/components/patterns/StepProgressCard';
import { Button } from '@/components/ui/button';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { WorkspaceCreationJob } from '@/store/workspaceCreationSlice';
import { ChatAttachmentCard } from './ChatAttachmentCard';

export interface WorkspaceCreationViewProps {
  readonly job: WorkspaceCreationJob;
}

/** Displays the submitted user bubble alongside the live, cancellable workspace creation progress card. */
export function WorkspaceCreationView({ job }: WorkspaceCreationViewProps) {
  const cancelWorkspaceCreation = useWorkbenchStore((s) => s.cancelWorkspaceCreation);
  const retryWorkspaceCreation = useWorkbenchStore((s) => s.retryWorkspaceCreation);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);

  const isCanceling = job.phase === 'canceling';
  const isError = job.phase === 'error';

  const cardTitle = isCanceling
    ? '正在取消并清理...'
    : isError
      ? '创建工作区失败'
      : '正在准备新工作区';
  const badgeTone = isCanceling ? 'warning' : isError ? 'destructive' : 'primary';
  const badgeIcon = isCanceling ? (
    <RotateCcw className="size-3.5" />
  ) : isError ? (
    <AlertTriangle className="size-3.5" />
  ) : (
    <GitBranch className="size-3.5" />
  );

  const footerContext = isCanceling
    ? '正在回滚目录、Worktree 与连接资源'
    : isError
      ? '创建失败 · 可重试或取消并还原输入'
      : job.targetFooterContext;

  const footerActions = (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isCanceling}
        onClick={() => void cancelWorkspaceCreation()}
        className="h-[30px] rounded-xl px-3 text-[12px]"
      >
        {isCanceling ? '清理中...' : isError ? '取消并还原' : '取消'}
      </Button>
      {isError ? (
        <Button
          type="button"
          size="sm"
          onClick={() => void retryWorkspaceCreation()}
          className="h-[30px] rounded-xl px-3 text-[12px]"
        >
          重试
        </Button>
      ) : null}
    </>
  );

  return (
    <div
      data-workspace-creation-view="true"
      className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] sm:px-6 sm:py-6"
    >
      <div className="mx-auto flex w-full max-w-[780px] flex-col gap-5">
        <div className="flex justify-end">
          <div className="max-w-[82%] overflow-hidden rounded-2xl border border-border bg-card text-[13.5px] leading-relaxed text-foreground shadow-card">
            <div className="flex flex-col gap-2 px-4 py-2.5">
              {job.rollback.attachments.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {job.rollback.attachments.map((att) => (
                    <ChatAttachmentCard
                      key={att.id}
                      kind={att.kind}
                      name={att.file.name}
                      sizeBytes={att.file.size}
                      previewUrl={att.previewUrl}
                      onPreview={
                        att.kind === 'image' && att.previewUrl
                          ? (sourceEl) => {
                              const img = sourceEl instanceof HTMLImageElement ? sourceEl : null;
                              setLightboxArtifact(
                                {
                                  title: att.file.name,
                                  url: att.previewUrl!,
                                  naturalWidth: img?.naturalWidth || undefined,
                                  naturalHeight: img?.naturalHeight || undefined,
                                },
                                sourceEl,
                              );
                            }
                          : undefined
                      }
                    />
                  ))}
                </div>
              ) : null}
              {job.promptText ? (
                <p className="break-words whitespace-pre-wrap">{job.promptText}</p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex justify-start">
          <StepProgressCard
            title={cardTitle}
            badgeTone={badgeTone}
            badgeIcon={badgeIcon}
            startedAt={job.startedAt}
            active={job.phase === 'provisioning'}
            steps={job.steps}
            footerContext={footerContext}
            footerActions={footerActions}
          />
        </div>
      </div>
    </div>
  );
}
