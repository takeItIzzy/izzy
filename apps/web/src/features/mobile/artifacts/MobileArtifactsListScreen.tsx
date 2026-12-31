import { useMemo, useState } from 'react';
import type { ArtifactKind, ArtifactMeta } from '@izzy/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { VideoPosterThumbnail } from '@/components/patterns/VideoPosterThumbnail';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/lib/attachments';
import { resolveVideoPosterAssetUrl } from '@/lib/mediaDelivery';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_IDS: readonly string[] = [];

type FilterKind = 'all' | ArtifactKind;

const FILTER_OPTIONS: readonly { readonly id: FilterKind; readonly label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'markdown', label: '文档' },
  { id: 'html', label: '网页' },
  { id: 'image', label: '图片' },
  { id: 'video', label: '视频' },
];

export interface MobileArtifactsListScreenProps {
  readonly workspaceId: string;
  readonly onBack: () => void;
  readonly onPreviewArtifact: (workspaceId: string, artifactId: string) => void;
  readonly resolveVideoPosterUrl?: (artifact: ArtifactMeta) => string | undefined;
}

export function MobileArtifactsListScreen({
  workspaceId,
  onBack,
  onPreviewArtifact,
  resolveVideoPosterUrl,
}: MobileArtifactsListScreenProps) {
  const [filter, setFilter] = useState<FilterKind>('all');
  const workspace = useWorkbenchStore((s) => s.workspacesById[workspaceId]);
  const artifactIds = useWorkbenchStore((s) => s.artifactIdsByWorkspace[workspaceId] ?? EMPTY_IDS);
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);
  const mediaCapabilities = useWorkbenchStore((s) => s.mediaCapabilities);

  const sortedArtifacts = useMemo(() => {
    const list: ArtifactMeta[] = [];
    for (const id of artifactIds) {
      const art = artifactsById[id];
      if (art) list.push(art);
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [artifactIds, artifactsById]);

  const filtered = useMemo(
    () => (filter === 'all' ? sortedArtifacts : sortedArtifacts.filter((a) => a.kind === filter)),
    [filter, sortedArtifacts],
  );
  const media = filtered.filter((a) => a.kind === 'image' || a.kind === 'video');
  const docs = filtered.filter((a) => a.kind === 'markdown' || a.kind === 'html');

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-circle"
          aria-label="返回"
          onClick={onBack}
          className="size-10"
        >
          <ChevronLeft className="size-5" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-semibold tracking-tight text-foreground">
            产物 ({sortedArtifacts.length})
          </div>
          {workspace ? (
            <div className="truncate text-[11px] text-muted-foreground">{workspace.title}</div>
          ) : null}
        </div>
      </header>

      <div className="mx-2 mb-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card/75 shadow-panel backdrop-blur-xl">
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-3 pt-2.5 pb-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {FILTER_OPTIONS.map((opt) => (
            <Button
              key={opt.id}
              type="button"
              variant={filter === opt.id ? 'surface' : 'ghost'}
              size="xs"
              onClick={() => setFilter(opt.id)}
              className="h-8 shrink-0 rounded-lg px-2.5 text-[12px] motion-safe:transition-all"
            >
              {opt.label}
            </Button>
          ))}
        </div>

        <div
          key={filter}
          className="flex-1 overflow-y-auto overscroll-y-contain p-3 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200"
        >
          {media.length > 0 ? (
            <div className="mb-3 grid grid-cols-2 gap-2.5">
              {media.map((art) => {
                const imageUrl =
                  art.kind === 'image'
                    ? daemonClient.resolveAssetUrl(art.rawUrl, { thumbWidth: 480, format: 'webp' })
                    : '';
                const posterUrl =
                  art.kind === 'video'
                    ? resolveVideoPosterUrl
                      ? resolveVideoPosterUrl(art)
                      : resolveVideoPosterAssetUrl(
                          art.rawUrl,
                          (path, opts) => daemonClient.resolveAssetUrl(path, opts),
                          mediaCapabilities,
                        )
                    : undefined;
                return (
                  <Button
                    key={art.id}
                    type="button"
                    variant="ghost"
                    onClick={() => onPreviewArtifact(workspaceId, art.id)}
                    className="flex h-auto flex-col items-stretch overflow-hidden rounded-2xl border border-border bg-card p-0 text-left font-normal shadow-card hover:bg-card active:translate-y-0"
                  >
                    <div className="relative flex h-[112px] w-full items-center justify-center overflow-hidden bg-muted">
                      {art.kind === 'image' ? (
                        <img
                          src={imageUrl}
                          alt={art.title}
                          loading="lazy"
                          decoding="async"
                          className="size-full object-cover"
                        />
                      ) : (
                        <VideoPosterThumbnail
                          posterUrl={posterUrl}
                          title={art.title}
                          playButtonSize="sm"
                        />
                      )}
                    </div>
                    <div className="flex flex-col gap-0.5 px-2.5 py-2">
                      <span className="truncate text-[12px] font-medium text-foreground">
                        {art.title}
                      </span>
                      <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                        {formatFileSize(art.sizeBytes)}
                      </span>
                    </div>
                  </Button>
                );
              })}
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            {docs.map((art) => (
              <Button
                key={art.id}
                type="button"
                variant="outline"
                onClick={() => onPreviewArtifact(workspaceId, art.id)}
                className="flex h-auto w-full items-center justify-between gap-2.5 rounded-2xl border-border bg-card px-3 py-2.5 text-left font-normal whitespace-normal shadow-card hover:border-border-strong hover:bg-secondary active:translate-y-0"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <ArtifactTypeIcon kind={art.kind} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-foreground">
                      {art.title}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                      {formatFileSize(art.sizeBytes)}
                    </div>
                  </div>
                </div>
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
              </Button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <div className="py-12 text-center text-[12.5px] text-muted-foreground">
              暂无该类型产物
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
