import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ARC_TILT_DEG,
  buildArcCapsulePath,
  computeArcAnchor,
  computeArcHoldGesture,
  LEFT_ARC_GEOMETRY,
  RIGHT_ARC_GEOMETRY,
  SEND_CUE_GLYPHS,
  SEND_CUE_MASK_URL,
} from '../arcCapsuleGeometry';
import { ComposerShell } from '../ComposerShell';
import {
  composeDictationText,
  computeSlideUpState,
  type VoiceDictationController,
} from '../useVoiceDictation';
import { VoiceDictationButton } from '../VoiceDictationButton';

const noop = () => {};

function makeVoice(overrides: Partial<VoiceDictationController> = {}): VoiceDictationController {
  return {
    phase: 'idle',
    isRecording: false,
    isHoldMode: false,
    isFinalizing: false,
    holdIntent: 'send',
    upProgress: 0,
    clearPull: 0,
    keepPull: 0,
    arcAnchor: null,
    level: 0,
    bars: [0, 0, 0, 0, 0],
    shellAura: { active: false, level: 0, intent: 'send' },
    handlers: {
      onPointerDown: noop,
      onPointerMove: noop,
      onPointerUp: noop,
      onPointerCancel: noop,
      onClick: noop,
    },
    cancel: noop,
    ...overrides,
  };
}

describe('VoiceDictation helpers, twin-arc geometry & UI', () => {
  it('composeDictationText adds spaces only on ASCII alphanumeric boundaries', () => {
    expect(composeDictationText('你好', '', '世界')).toBe('你好世界');
    expect(composeDictationText('hello', '', 'world')).toBe('hello world');
    expect(composeDictationText('run ', '', 'tests')).toBe('run tests');
    expect(composeDictationText('hello', 'again', 'world')).toBe('hello world again');
    expect(composeDictationText('打开', '', 'Izzy')).toBe('打开Izzy');
    expect(composeDictationText('keep', '', '   ')).toBe('keep');
  });

  it('builds valid closed arc capsule paths and curved glyphs for left and right halves', () => {
    for (const geom of [LEFT_ARC_GEOMETRY, RIGHT_ARC_GEOMETRY]) {
      expect(geom.outerPath.startsWith('M ')).toBe(true);
      expect(geom.outerPath.endsWith(' Z')).toBe(true);
      expect(geom.innerPath.startsWith('M ')).toBe(true);
      expect(geom.innerPath.endsWith(' Z')).toBe(true);
      expect(geom.outerPath).not.toBe(geom.innerPath);
      expect(geom.borderRingPath.match(/\bM /g)).toHaveLength(2);
      expect(geom.maskImageUrl.startsWith('url("data:image/svg+xml,')).toBe(true);
      expect(geom.maskImageUrl.endsWith('")')).toBe(true);
      expect(geom.glyphs).toHaveLength(5);
      expect(geom.glyphs[0]?.kind).toBe('icon');
      for (let i = 1; i < geom.glyphs.length; i++) {
        expect(geom.glyphs[i]!.angleDeg).toBeGreaterThan(geom.glyphs[i - 1]!.angleDeg);
      }
    }
    expect(SEND_CUE_GLYPHS.map((g) => g.char).join('')).toBe('松开发送');
    expect(SEND_CUE_MASK_URL.startsWith('url("data:image/svg+xml,')).toBe(true);
    expect(SEND_CUE_MASK_URL.endsWith('")')).toBe(true);
    const custom = buildArcCapsulePath({
      cx: 186,
      cy: 228,
      rOuter: 210,
      rInner: 164,
      startDeg: -50,
      endDeg: -20,
      startCornerRadius: 22,
      endCornerRadius: 8,
    });
    expect(custom).toContain('A ');
    expect(custom.endsWith(' Z')).toBe(true);
  });

  it('computeArcAnchor orbits voice capsule and clamps cleanly on mobile 390px and desktop 1280px viewports', () => {
    const mobile = computeArcAnchor({
      micRect: { left: 268, top: 782, width: 36, height: 36 },
      composerRect: { left: 12, top: 736, width: 366 },
      viewportWidth: 390,
      viewportHeight: 844,
    });
    expect(mobile.scale).toBe(1);
    expect(mobile.arcCenterX).toBe(286);
    expect(mobile.arcCenterY).toBe(800);
    expect(mobile.arcLeft).toBeGreaterThanOrEqual(8);
    expect(mobile.arcLeft + 276).toBeLessThanOrEqual(382);

    const desktop = computeArcAnchor({
      micRect: { left: 1052, top: 734, width: 32, height: 32 },
      composerRect: { left: 300, top: 678, width: 850 },
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(desktop.scale).toBe(1);
    expect(desktop.arcCenterX).toBe(1068);
    expect(desktop.arcCenterY).toBe(750);
  });

  it('computeArcHoldGesture handles tilted polar send -> keep -> clear hysteresis and pull values', () => {
    const arcCenterX = 286;
    const arcCenterY = 800;
    const polarPt = (radius: number, deg: number) => ({
      x: arcCenterX + radius * Math.sin((deg * Math.PI) / 180),
      y: arcCenterY - radius * Math.cos((deg * Math.PI) / 180),
    });

    // Resting near button -> send
    expect(
      computeArcHoldGesture({
        startX: arcCenterX,
        startY: arcCenterY,
        currentX: arcCenterX - 4,
        currentY: arcCenterY - 12,
        arcCenterX,
        arcCenterY,
        prevIntent: 'send',
      }).intent,
    ).toBe('send');

    // Slide straight up (0 deg > -18 deg tilt seam) -> keep
    const upKeep = computeArcHoldGesture({
      startX: arcCenterX,
      startY: arcCenterY,
      currentX: arcCenterX,
      currentY: arcCenterY - 64,
      arcCenterX,
      arcCenterY,
      prevIntent: 'send',
    });
    expect(upKeep.intent).toBe('keep');
    expect(upKeep.keepPull).toBe(1);
    expect(upKeep.clearPull).toBeLessThan(0.3);

    // Slight cross within +/-5 deg hysteresis around ARC_TILT_DEG stays keep
    const wobble = polarPt(72, ARC_TILT_DEG - 3);
    expect(
      computeArcHoldGesture({
        startX: arcCenterX,
        startY: arcCenterY,
        currentX: wobble.x,
        currentY: wobble.y,
        arcCenterX,
        arcCenterY,
        prevIntent: 'keep',
      }).intent,
    ).toBe('keep');

    // Sweep up-left past hysteresis -> clear
    const clearPt = polarPt(72, -42);
    const sweptClear = computeArcHoldGesture({
      startX: arcCenterX,
      startY: arcCenterY,
      currentX: clearPt.x,
      currentY: clearPt.y,
      arcCenterX,
      arcCenterY,
      prevIntent: 'keep',
    });
    expect(sweptClear.intent).toBe('clear');
    expect(sweptClear.clearPull).toBe(1);

    // Drag back toward button (< 34px exit radius) -> send
    const nearPt = polarPt(24, -42);
    expect(
      computeArcHoldGesture({
        startX: arcCenterX,
        startY: arcCenterY,
        currentX: nearPt.x,
        currentY: nearPt.y,
        arcCenterX,
        arcCenterY,
        prevIntent: 'clear',
      }).intent,
    ).toBe('send');
  });

  it('keeps legacy computeSlideUpState working', () => {
    expect(computeSlideUpState(100, 52, false)).toEqual({ keep: true, progress: 1 });
    expect(computeSlideUpState(100, 65, true).keep).toBe(false);
  });

  it('renders VoiceDictationButton idle and active states with intent echo', () => {
    const idleHtml = renderToStaticMarkup(<VoiceDictationButton voice={makeVoice()} />);
    expect(idleHtml).toContain('aria-label="语音输入"');
    expect(idleHtml).toContain('aria-pressed="false"');
    expect(idleHtml).toContain('data-voice-phase="idle"');

    const clearHtml = renderToStaticMarkup(
      <VoiceDictationButton
        voice={makeVoice({
          phase: 'recording_hold',
          isRecording: true,
          isHoldMode: true,
          holdIntent: 'clear',
          clearPull: 1,
          bars: [0.3, 0.7, 0.9, 0.5, 0.2],
          level: 0.7,
          shellAura: { active: true, level: 0.7, intent: 'clear' },
        })}
      />,
    );
    expect(clearHtml).toContain('aria-label="停止语音输入"');
    expect(clearHtml).toContain('data-voice-intent="clear"');
    expect(clearHtml).toContain('scaleY(');
  });

  it('applies voice aura intent and CSS var on ComposerShell when listening', () => {
    const keepHtml = renderToStaticMarkup(
      <ComposerShell
        surface="desktop"
        voiceAura={{ active: true, level: 0.7, intent: 'keep' }}
        trailing={<span>ok</span>}
      >
        <span>input</span>
      </ComposerShell>,
    );
    expect(keepHtml).toContain('data-composer-shell=""');
    expect(keepHtml).toContain('data-voice-listening="true"');
    expect(keepHtml).toContain('data-voice-intent="keep"');
    expect(keepHtml).toContain('--voice-level:0.7');

    const clearHtml = renderToStaticMarkup(
      <ComposerShell
        surface="desktop"
        voiceAura={{ active: true, level: 0.5, intent: 'clear' }}
        trailing={<span>ok</span>}
      >
        <span>input</span>
      </ComposerShell>,
    );
    expect(clearHtml).toContain('data-voice-intent="clear"');
  });
});
