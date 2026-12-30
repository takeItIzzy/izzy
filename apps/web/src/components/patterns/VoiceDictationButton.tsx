import { Mic, Loader2, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { VoiceDictationController } from './useVoiceDictation';
import styles from './VoiceDictation.module.css';
import { VoiceHoldArcPortal } from './VoiceHoldArcPortal';

export interface VoiceDictationButtonProps {
  readonly voice: VoiceDictationController;
  readonly compact?: boolean;
  readonly mobile?: boolean;
  readonly className?: string;
}

export function VoiceDictationButton({
  voice,
  compact = false,
  mobile = false,
  className,
}: VoiceDictationButtonProps) {
  const {
    isRecording,
    isHoldMode,
    isFinalizing,
    holdIntent,
    clearPull,
    keepPull,
    arcAnchor,
    bars,
    handlers,
  } = voice;
  const active = isRecording || isFinalizing;
  const label = isRecording ? '停止语音输入' : '语音输入';

  const idleSizeClass = mobile ? 'size-9' : compact ? 'size-7' : 'size-8';
  const activeHeightClass = mobile ? 'h-9 px-2.5' : compact ? 'h-7 px-2' : 'h-8 px-2.5';

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-circle"
        title={label}
        aria-label={label}
        aria-pressed={isRecording}
        aria-busy={isFinalizing || undefined}
        data-voice-dictation-btn=""
        data-voice-phase={voice.phase}
        data-voice-intent={isHoldMode ? holdIntent : undefined}
        disabled={isFinalizing}
        onPointerDown={handlers.onPointerDown}
        onPointerMove={handlers.onPointerMove}
        onPointerUp={handlers.onPointerUp}
        onPointerCancel={handlers.onPointerCancel}
        onClick={handlers.onClick}
        className={cn(
          styles.capsule,
          'shrink-0 gap-1.5 rounded-full border border-transparent text-secondary-foreground hover:text-foreground',
          active ? cn(styles.capsuleActive, 'w-auto', activeHeightClass) : cn(idleSizeClass, 'p-0'),
          className,
        )}
      >
        {isFinalizing ? (
          <Loader2
            className={cn(compact ? 'size-3' : 'size-3.5', 'motion-safe:animate-spin')}
            aria-hidden="true"
          />
        ) : isRecording ? (
          <>
            <span aria-hidden="true" className={styles.waveGroup}>
              {bars.map((v, idx) => (
                <span
                  key={idx}
                  className={styles.waveBar}
                  style={{ transform: `scaleY(${(0.22 + v * 0.78).toFixed(3)})` }}
                />
              ))}
            </span>
            <Square className={compact ? 'size-2 fill-current' : 'size-2.5 fill-current'} />
          </>
        ) : (
          <Mic className={mobile ? 'size-4' : compact ? 'size-3.5' : 'size-4'} />
        )}
      </Button>
      {isHoldMode && arcAnchor ? (
        <VoiceHoldArcPortal
          anchor={arcAnchor}
          intent={holdIntent}
          clearPull={clearPull}
          keepPull={keepPull}
        />
      ) : null}
    </>
  );
}
