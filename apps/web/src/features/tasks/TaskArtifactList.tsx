import { startTransition, useEffect, useState, type KeyboardEvent } from 'react';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { ArtifactThumbnailPreview } from '@/features/artifacts/ArtifactThumbnailPreview';
import type { ProjectedTaskArtifact } from './taskSelectors';

export interface TaskArtifactListProps {
  readonly projectedArtifacts: readonly ProjectedTaskArtifact[];
  readonly linkedWorkspaceCount: number;
  readonly isVisible: boolean;
  readonly onOpenArtifact: (artifactId: string) => void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function TaskArtifactList({
  projectedArtifacts,
  linkedWorkspaceCount,
  isVisible,
  onOpenArtifact,
}: TaskArtifactListProps) {
  const [previewReady, setPreviewReady] = useState(prefersReducedMotion);
  const [prevVisible, setPrevVisible] = useState(isVisible);

  if (isVisible !== prevVisible) {
    setPrevVisible(isVisible);
    if (!isVisible && !prefersReducedMotion()) {
      setPreviewReady(false);
    }
  }

  useEffect(() => {
    if (!isVisible || previewReady) return;
    const rafId = window.requestAnimationFrame(() => {
      startTransition(() => {
        setPreviewReady(true);
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isVisible, previewReady]);

  const handleCardKeyDown = (e: KeyboardEvent<HTMLElement>, artifactId: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpenArtifact(artifactId);
    }
  };

  return (
    <section className="@container flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="text-[11.5px] font-medium text-muted-foreground">产物</span>
      </div>

      {projectedArtifacts.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">暂无产物</p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 @[300px]:grid-cols-2 @[580px]:grid-cols-3">
          {projectedArtifacts.map(({ artifact, workspaceTitle }) => (
            <article
              key={artifact.id}
              role="button"
              tabIndex={0}
              aria-label={artifact.title}
              data-task-artifact-row={artifact.id}
              onClick={() => onOpenArtifact(artifact.id)}
              onKeyDown={(e) => handleCardKeyDown(e, artifact.id)}
              className="group flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-card text-left shadow-card transition-colors outline-none hover:border-border-strong focus-visible:border-ring"
            >
              <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border/70 bg-background/60 px-2.5">
                <ArtifactTypeIcon kind={artifact.kind} />
                <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
                  {artifact.title}
                </span>
              </div>

              <div className="relative aspect-[4/3] w-full overflow-hidden">
                <ArtifactThumbnailPreview
                  artifact={artifact}
                  isVisible={isVisible && previewReady}
                  markdownScale={0.48}
                  playButtonSize="sm"
                />
              </div>

              {linkedWorkspaceCount > 1 ? (
                <div className="flex shrink-0 items-center border-t border-border/60 bg-background/40 px-2.5 py-1">
                  <span className="truncate text-[10.5px] text-muted-foreground">
                    {workspaceTitle}
                  </span>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
