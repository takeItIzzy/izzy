import type * as React from 'react';
import type { ArcAnchor } from './arcCapsuleGeometry';

export const HOLD_THRESHOLD_MS = 250;
export const PERMISSION_ABORT_MS = 350;
export const SLIDE_UP_KEEP_PX = 48;
export const SLIDE_UP_RESET_PX = 36;

export const VOICE_TOAST_PERMISSION = '请允许使用麦克风权限';
export const VOICE_TOAST_HTTPS = '语音输入需要通过 HTTPS 访问';
export const VOICE_TOAST_FAILED = '语音转写失败，请重试';

export type VoiceDictationPhase =
  | 'idle'
  | 'arming'
  | 'recording_click'
  | 'recording_hold'
  | 'finalizing';

export type VoiceHoldIntent = 'send' | 'keep' | 'clear';

export interface VoiceShellAura {
  readonly active: boolean;
  readonly level: number;
  readonly intent: VoiceHoldIntent;
}

export interface SlideUpState {
  readonly keep: boolean;
  readonly progress: number;
}

function isAsciiAlnum(ch: string | undefined): boolean {
  return Boolean(ch && /^[A-Za-z0-9]$/.test(ch));
}

export function composeDictationText(prefix: string, suffix: string, liveText: string): string {
  const spoken = liveText.trim();
  if (!spoken) {
    return `${prefix}${suffix}`;
  }
  const leadGap =
    prefix.length > 0 && isAsciiAlnum(prefix[prefix.length - 1]) && isAsciiAlnum(spoken[0])
      ? ' '
      : '';
  const tailGap =
    suffix.length > 0 && isAsciiAlnum(spoken[spoken.length - 1]) && isAsciiAlnum(suffix[0])
      ? ' '
      : '';
  return `${prefix}${leadGap}${spoken}${tailGap}${suffix}`;
}

export function computeSlideUpState(
  startY: number,
  currentY: number,
  prevKeep: boolean,
): SlideUpState {
  const delta = startY - currentY;
  const keep = prevKeep ? delta >= SLIDE_UP_RESET_PX : delta >= SLIDE_UP_KEEP_PX;
  const progress = Math.max(0, Math.min(1, delta / SLIDE_UP_KEEP_PX));
  return { keep, progress };
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError';
}

export interface UseVoiceDictationOptions {
  readonly enabled?: boolean;
  readonly getText: () => string;
  readonly setText: (nextText: string) => void;
  readonly getInputElement?: () => HTMLElement | null;
  readonly onFocusInput?: () => void;
  readonly onAutoSend?: (finalText: string) => void;
  readonly language?: string;
  readonly hotwords?: readonly string[];
}

export interface VoiceDictationController {
  readonly phase: VoiceDictationPhase;
  readonly isRecording: boolean;
  readonly isHoldMode: boolean;
  readonly isFinalizing: boolean;
  readonly holdIntent: VoiceHoldIntent;
  readonly upProgress: number;
  readonly clearPull: number;
  readonly keepPull: number;
  readonly arcAnchor: ArcAnchor | null;
  readonly level: number;
  readonly bars: readonly [number, number, number, number, number];
  readonly shellAura: VoiceShellAura;
  readonly handlers: {
    readonly onPointerDown: React.PointerEventHandler<HTMLButtonElement>;
    readonly onPointerMove: React.PointerEventHandler<HTMLButtonElement>;
    readonly onPointerUp: React.PointerEventHandler<HTMLButtonElement>;
    readonly onPointerCancel: React.PointerEventHandler<HTMLButtonElement>;
    readonly onClick: React.MouseEventHandler<HTMLButtonElement>;
  };
  readonly cancel: () => void;
}

export const ZERO_BARS: readonly [number, number, number, number, number] = [0, 0, 0, 0, 0];
