import type * as React from 'react';
import { cn } from '@/lib/utils';
import type { VoiceShellAura } from './useVoiceDictation';
import voiceStyles from './VoiceDictation.module.css';

export type ComposerSurface = 'desktop' | 'mobile';

export interface ComposerShellProps {
  readonly surface: ComposerSurface;
  readonly header?: React.ReactNode;
  readonly children: React.ReactNode;
  readonly leading?: React.ReactNode;
  readonly trailing: React.ReactNode;
  readonly draggingOver?: boolean;
  readonly voiceAura?: VoiceShellAura;
  readonly className?: string;
  readonly footerClassName?: string;
  readonly onDragOver?: React.DragEventHandler<HTMLDivElement>;
  readonly onDragLeave?: React.DragEventHandler<HTMLDivElement>;
  readonly onDrop?: React.DragEventHandler<HTMLDivElement>;
}

export function ComposerShell({
  surface,
  header,
  children,
  leading,
  trailing,
  draggingOver = false,
  voiceAura,
  className,
  footerClassName,
  onDragOver,
  onDragLeave,
  onDrop,
}: ComposerShellProps) {
  const isMobile = surface === 'mobile';
  const voiceActive = Boolean(voiceAura?.active);
  const shellStyle = voiceActive
    ? ({ '--voice-level': String(voiceAura?.level ?? 0) } as React.CSSProperties)
    : undefined;

  return (
    <div
      style={shellStyle}
      data-composer-shell=""
      data-voice-listening={voiceActive ? 'true' : undefined}
      data-voice-intent={voiceActive ? voiceAura?.intent : undefined}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        'relative border bg-card shadow-card transition-all',
        isMobile ? 'overflow-hidden rounded-2xl' : 'rounded-lg',
        voiceActive
          ? voiceStyles.shellListening
          : draggingOver
            ? 'border-primary bg-primary-soft/30'
            : 'border-border-strong focus-within:border-primary/60',
        className,
      )}
    >
      {header}
      {children}
      <div
        className={cn(
          isMobile
            ? 'flex items-center justify-between gap-1 px-2 pt-0.5 pb-2'
            : 'flex flex-wrap items-center justify-between gap-2 px-3 pt-1.5 pb-2.5',
          footerClassName,
        )}
      >
        <div
          className={
            isMobile
              ? 'flex min-w-0 flex-1 items-center gap-0.5'
              : 'flex flex-wrap items-center gap-1'
          }
        >
          {leading}
        </div>
        <div className="flex shrink-0 items-center gap-2">{trailing}</div>
      </div>
    </div>
  );
}
