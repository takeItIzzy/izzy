import type { ArtifactMeta } from '@izzy/shared';
import { ChevronRight } from 'lucide-react';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/lib/attachments';

export interface MobileNodeArtifactsSheetProps {
  readonly open: boolean;
  readonly workspaceId: string;
  readonly artifacts: readonly ArtifactMeta[];
  readonly onClose: () => void;
  readonly onOpenArtifact: (workspaceId: string, artifactId: string) => void;
}

export function MobileNodeArtifactsSheet({
  open,
  workspaceId,
  artifacts,
  onClose,
  onOpenArtifact,
}: MobileNodeArtifactsSheetProps) {
  return (
    <MobileBottomSheet open={open} title={`产物 (${artifacts.length})`} onClose={onClose}>
      <div className="flex flex-col gap-2">
        {artifacts.map((art) => (
          <Button
            key={art.id}
            type="button"
            variant="outline"
            data-mobile-node-sheet-artifact={art.id}
            onClick={() => {
              onClose();
              onOpenArtifact(workspaceId, art.id);
            }}
            className="flex h-auto w-full items-center justify-between gap-2.5 rounded-2xl border-border bg-card px-3 py-2.5 text-left font-normal whitespace-normal shadow-card hover:border-border-strong hover:bg-secondary active:translate-y-0"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <ArtifactTypeIcon kind={art.kind} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-foreground">{art.title}</div>
                <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                  {formatFileSize(art.sizeBytes)}
                </div>
              </div>
            </div>
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          </Button>
        ))}
      </div>
    </MobileBottomSheet>
  );
}
