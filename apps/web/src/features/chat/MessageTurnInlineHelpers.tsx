import { useEffect, useState } from 'react';
import type { ArtifactVersionMeta } from '@izzy/shared';
import { InlineArtifactCard } from '@/features/artifacts/InlineArtifactCard';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { formatRunningWorkDuration } from './messageTurnUtils';

export function TurnArtifactRefCard({
  artifactId,
  pinnedVersion,
  mobile,
  onOpenArtifact,
}: {
  readonly artifactId: string;
  readonly pinnedVersion?: ArtifactVersionMeta;
  readonly mobile?: boolean;
  readonly onOpenArtifact?: (artifactId: string) => void;
}) {
  const art = useWorkbenchStore((s) => s.artifactsById[artifactId]);
  if (!art) return null;
  return (
    <InlineArtifactCard
      artifact={art}
      pinnedVersion={pinnedVersion}
      mobile={mobile}
      onOpenArtifact={onOpenArtifact}
    />
  );
}

/** Isolated leaf timer so 1s ticks never re-render MessageTurn markdown or annotations. */
export function LiveWorkDuration({ createdAt }: { readonly createdAt: number }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [createdAt]);

  const label = formatRunningWorkDuration(createdAt, now);
  if (!label) return null;

  return <span className="tabular-nums select-none">{label}</span>;
}
