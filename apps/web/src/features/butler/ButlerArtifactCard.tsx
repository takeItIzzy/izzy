import type { ButlerEntityRef } from '@izzy/shared';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { InlineArtifactCard } from '@/features/artifacts/InlineArtifactCard';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface ButlerArtifactCardProps {
  readonly entity: ButlerEntityRef;
  readonly mobile: boolean;
  readonly onOpenArtifact?: (artifactId: string) => void;
}

export function ButlerArtifactCard({ entity, mobile, onOpenArtifact }: ButlerArtifactCardProps) {
  const artifact = useWorkbenchStore((s) => s.artifactsById[entity.id]);

  if (!artifact) {
    return (
      <article
        data-butler-artifact-fallback={entity.id}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-xl border border-border/80 bg-card/85 px-3 py-2.5 text-left',
          mobile
            ? 'min-h-12 max-w-full rounded-2xl [background:var(--ds-mobile-glass-bg-elevated)] backdrop-blur-md'
            : 'max-w-[min(92%,420px)]',
        )}
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary">
          <ArtifactTypeIcon kind={entity.artifactKind ?? 'markdown'} className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[13px] font-medium text-secondary-foreground">
            {entity.title}
          </span>
          <span className="truncate text-[11px] font-normal text-muted-foreground">
            产物已不存在
          </span>
        </span>
      </article>
    );
  }

  return (
    <div
      data-butler-artifact-card={entity.id}
      className={cn('w-full [&>*]:my-0', mobile ? 'max-w-full' : 'max-w-[min(92%,540px)]')}
    >
      <InlineArtifactCard artifact={artifact} mobile={mobile} onOpenArtifact={onOpenArtifact} />
    </div>
  );
}
