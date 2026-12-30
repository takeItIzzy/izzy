import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { PenLine, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  ARC_STAGE_HEIGHT,
  ARC_STAGE_WIDTH,
  LEFT_ARC_GEOMETRY,
  RIGHT_ARC_GEOMETRY,
  SEND_CUE_GLYPHS,
  SEND_CUE_MASK_URL,
  type ArcAnchor,
} from './arcCapsuleGeometry';
import type { VoiceHoldIntent } from './voiceDictationHelpers';
import styles from './VoiceDictation.module.css';

export interface VoiceHoldArcPortalProps {
  readonly anchor: ArcAnchor;
  readonly intent: VoiceHoldIntent;
  readonly clearPull: number;
  readonly keepPull: number;
}

export function VoiceHoldArcPortal({
  anchor,
  intent,
  clearPull,
  keepPull,
}: VoiceHoldArcPortalProps) {
  if (typeof document === 'undefined') return null;

  const isClear = intent === 'clear';
  const isKeep = intent === 'keep';
  const isSend = intent === 'send';

  const portalStyle: CSSProperties = {
    left: `${anchor.arcLeft}px`,
    bottom: `${anchor.arcBottom}px`,
    width: `${ARC_STAGE_WIDTH * anchor.scale}px`,
    height: `${ARC_STAGE_HEIGHT * anchor.scale}px`,
  };

  const stageStyle: CSSProperties = {
    transform: anchor.scale < 1 ? `scale(${anchor.scale})` : undefined,
    transformOrigin: 'left bottom',
  };

  const clearSlotStyle = {
    '--pull': String(clearPull),
  } as CSSProperties;

  const keepSlotStyle = {
    '--pull': String(keepPull),
  } as CSSProperties;

  const announcement = isClear ? '松开清除' : isKeep ? '松开保留' : '松开发送';

  return createPortal(
    <div
      data-voice-arc-group=""
      data-voice-intent={intent}
      style={portalStyle}
      className={styles.arcPortal}
    >
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
      <div style={stageStyle} className={styles.arcStage}>
        <div
          data-voice-arc-option="clear"
          data-active={isClear ? 'true' : 'false'}
          aria-label="松开清除"
          style={clearSlotStyle}
          className={cn(
            styles.arcSlot,
            isClear && styles.arcSlotClearActive,
            isKeep && styles.arcSlotReceded,
          )}
        >
          <div
            className={cn(
              styles.arcGlassLayer,
              isClear
                ? styles.arcGlassClearActive
                : isKeep
                  ? styles.arcGlassClearReceded
                  : styles.arcGlassClearIdle,
            )}
            style={{
              maskImage: LEFT_ARC_GEOMETRY.maskImageUrl,
              WebkitMaskImage: LEFT_ARC_GEOMETRY.maskImageUrl,
            }}
          />
          <div
            className={cn(
              styles.arcBorderLayer,
              isClear ? styles.arcBorderActive : styles.arcBorderClearIdle,
            )}
            style={{ clipPath: `path(evenodd, '${LEFT_ARC_GEOMETRY.borderRingPath}')` }}
          />
          {LEFT_ARC_GEOMETRY.glyphs.map((g) => (
            <span
              key={g.key}
              aria-hidden="true"
              className={cn(
                styles.arcGlyph,
                isClear
                  ? styles.arcLabelActive
                  : isKeep
                    ? styles.arcLabelReceded
                    : styles.arcLabelClearIdle,
              )}
              style={{
                left: `${g.x}px`,
                top: `${g.y}px`,
                transform: `translate(-50%, -50%) rotate(${g.angleDeg}deg)`,
              }}
            >
              {g.kind === 'icon' ? <Trash2 className="size-3.5" strokeWidth={2} /> : g.char}
            </span>
          ))}
        </div>

        <div
          data-voice-arc-option="keep"
          data-active={isKeep ? 'true' : 'false'}
          aria-label="松开保留"
          style={keepSlotStyle}
          className={cn(
            styles.arcSlot,
            isKeep && styles.arcSlotKeepActive,
            isClear && styles.arcSlotReceded,
          )}
        >
          <div
            className={cn(
              styles.arcGlassLayer,
              isKeep
                ? styles.arcGlassKeepActive
                : isClear
                  ? styles.arcGlassKeepReceded
                  : styles.arcGlassKeepIdle,
            )}
            style={{
              maskImage: RIGHT_ARC_GEOMETRY.maskImageUrl,
              WebkitMaskImage: RIGHT_ARC_GEOMETRY.maskImageUrl,
            }}
          />
          <div
            className={cn(
              styles.arcBorderLayer,
              isKeep ? styles.arcBorderActive : styles.arcBorderKeepIdle,
            )}
            style={{ clipPath: `path(evenodd, '${RIGHT_ARC_GEOMETRY.borderRingPath}')` }}
          />
          {RIGHT_ARC_GEOMETRY.glyphs.map((g) => (
            <span
              key={g.key}
              aria-hidden="true"
              className={cn(
                styles.arcGlyph,
                isKeep
                  ? styles.arcLabelActive
                  : isClear
                    ? styles.arcLabelReceded
                    : styles.arcLabelKeepIdle,
              )}
              style={{
                left: `${g.x}px`,
                top: `${g.y}px`,
                transform: `translate(-50%, -50%) rotate(${g.angleDeg}deg)`,
              }}
            >
              {g.kind === 'icon' ? <PenLine className="size-3.5" strokeWidth={2} /> : g.char}
            </span>
          ))}
        </div>

        <div
          aria-hidden={!isSend}
          data-voice-hold-cue="send"
          data-visible={isSend ? 'true' : 'false'}
          className={cn(styles.sendCue, !isSend && styles.sendCueHidden)}
        >
          <div
            aria-hidden="true"
            className={styles.sendCueBackdrop}
            style={{
              maskImage: SEND_CUE_MASK_URL,
              WebkitMaskImage: SEND_CUE_MASK_URL,
            }}
          />
          {SEND_CUE_GLYPHS.map((g) => (
            <span
              key={g.key}
              className={styles.sendCueGlyph}
              style={{
                left: `${g.x}px`,
                top: `${g.y}px`,
                transform: `translate(-50%, -50%) rotate(${g.angleDeg}deg)`,
              }}
            >
              {g.char}
            </span>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
