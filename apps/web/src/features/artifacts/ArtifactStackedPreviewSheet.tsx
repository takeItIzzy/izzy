import { useCallback, useMemo } from 'react';
import type { ArtifactMeta } from '@izzy/shared';
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { canRevealInFinder } from '@/api/desktopBridge';
import {
  RightDrawerExpandButton,
  useRightDrawerShell,
} from '@/components/layout/RightDrawerShellContext';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { LocalFileTrigger } from '@/components/patterns/LocalFileTrigger';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { WorkbenchNavigationOverride } from '@/features/navigation/WorkbenchNavigationContext';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ArtifactPreviewPane } from './ArtifactPreviewPane';
import { resolveArtifactDisplayPath, revealArtifactInFinder } from './localFileActions';

export interface ArtifactStackedPreviewSheetProps {
  readonly artifact: ArtifactMeta;
  readonly orderedArtifacts: readonly ArtifactMeta[];
  readonly backLabel: string;
  readonly subtitle?: string;
  readonly isActive?: boolean;
  readonly onSelectArtifact: (artifactId: string) => void;
  readonly onBack: () => void;
  readonly onJumpSession?: (workspaceId: string, sessionId: string) => void;
}

export function ArtifactStackedPreviewSheet({
  artifact,
  orderedArtifacts,
  backLabel,
  subtitle,
  isActive = true,
  onSelectArtifact,
  onBack,
  onJumpSession,
}: ArtifactStackedPreviewSheetProps) {
  const { isDesktop, needsTrafficLightInset } = useRightDrawerShell();
  const workspace = useWorkbenchStore((s) => s.workspacesById[artifact.workspaceId]);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const targetPrimarySession = useMemo(() => {
    const origin = sessionsById[artifact.sessionId];
    if (!origin) return null;
    if (origin.kind === 'side' && origin.parentSessionId) {
      return sessionsById[origin.parentSessionId] ?? null;
    }
    return origin;
  }, [artifact.sessionId, sessionsById]);
  const pathInfo = resolveArtifactDisplayPath(artifact, workspace);
  const handleReveal = canRevealInFinder()
    ? () => void revealArtifactInFinder(artifact.workspaceId, artifact.id)
    : undefined;
  const currentIndex = orderedArtifacts.findIndex((a) => a.id === artifact.id);
  const prevArtifact = currentIndex > 0 ? orderedArtifacts[currentIndex - 1] : undefined;
  const nextArtifact =
    currentIndex >= 0 && currentIndex < orderedArtifacts.length - 1
      ? orderedArtifacts[currentIndex + 1]
      : undefined;

  const handleOpenArtifact = useCallback(
    (nextArtifactId: string) => onSelectArtifact(nextArtifactId),
    [onSelectArtifact],
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div
        className={cn(
          'flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-2.5',
          isDesktop &&
            'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
          needsTrafficLightInset && 'pl-[62px]',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <RightDrawerExpandButton />
          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={backLabel}
                onClick={onBack}
                className="shrink-0 text-secondary-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={8}>
              {backLabel}
            </TooltipContent>
          </Tooltip>

          <ArtifactTypeIcon kind={artifact.kind} />
          <div className="flex min-w-0 flex-1 flex-col justify-center">
            <div className="flex min-w-0 items-center gap-1.5">
              <LocalFileTrigger
                displayPath={pathInfo.displayPath}
                statusHint={pathInfo.archivedHint}
                side="bottom"
                onRevealInFinder={handleReveal}
              >
                <span className="desktop-no-drag max-w-full truncate text-[12.5px] leading-4 font-medium text-foreground">
                  {artifact.title}
                </span>
              </LocalFileTrigger>
              {subtitle ? (
                <span className="max-w-[110px] shrink-0 truncate text-[11px] leading-4 text-muted-foreground">
                  {subtitle}
                </span>
              ) : null}
            </div>
            {targetPrimarySession && onJumpSession ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-label="定位到来源会话"
                title="定位到来源会话"
                onClick={() => onJumpSession(artifact.workspaceId, targetPrimarySession.id)}
                className="desktop-no-drag h-4 max-w-full justify-start gap-1 self-start rounded px-0 text-[11px] leading-none font-normal text-muted-foreground hover:bg-transparent hover:text-foreground active:translate-y-0"
              >
                <ArrowUpRight className="size-3 shrink-0 text-primary" />
                <span className="truncate">{targetPrimarySession.title}</span>
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="上一个"
                  disabled={!prevArtifact}
                  onClick={() => prevArtifact && onSelectArtifact(prevArtifact.id)}
                  className="text-secondary-foreground hover:text-foreground"
                >
                  <ChevronLeft className="size-4" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={8}>
              上一个
            </TooltipContent>
          </Tooltip>

          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="下一个"
                  disabled={!nextArtifact}
                  onClick={() => nextArtifact && onSelectArtifact(nextArtifact.id)}
                  className="text-secondary-foreground hover:text-foreground"
                >
                  <ChevronRight className="size-4" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={8}>
              下一个
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      <WorkbenchNavigationOverride openArtifact={handleOpenArtifact}>
        <ArtifactPreviewPane artifact={artifact} isActive={isActive} />
      </WorkbenchNavigationOverride>
    </div>
  );
}
