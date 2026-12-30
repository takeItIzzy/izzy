import type { VoiceHoldIntent } from './voiceDictationHelpers';

export const ARC_STAGE_WIDTH = 276;
export const ARC_STAGE_HEIGHT = 154;
export const ARC_CENTER_X = 186;
export const ARC_CENTER_Y = 228;
export const ARC_OUTER_RADIUS = 210;
export const ARC_INNER_RADIUS = 164;
export const ARC_OUTER_CAP_RADIUS = 22.5;
export const ARC_SEAM_CORNER_RADIUS = 8;
export const ARC_BORDER_PX = 1;

export const ARC_TILT_DEG = -18;
export const ARC_LEFT_START_DEG = -58;
export const ARC_SEAM_HALF_DEG = 1.0;
export const ARC_RIGHT_END_DEG = 22;
export const ARC_LEFT_TIP_ABOVE_CENTER_PX = 95;

export const ARC_ENTER_RADIUS_PX = 46;
export const ARC_EXIT_RADIUS_PX = 34;
export const ARC_SPLIT_HYSTERESIS_DEG = 5;

export interface ArcGlyphPlacement {
  readonly key: string;
  readonly kind: 'icon' | 'char';
  readonly char?: string;
  readonly x: number;
  readonly y: number;
  readonly angleDeg: number;
}

export interface ArcCapsuleGeometry {
  readonly outerPath: string;
  readonly innerPath: string;
  readonly borderRingPath: string;
  readonly maskImageUrl: string;
  readonly labelX: number;
  readonly labelY: number;
  readonly midAngleDeg: number;
  readonly glyphs: readonly ArcGlyphPlacement[];
}

export interface ArcAnchor {
  readonly arcLeft: number;
  readonly arcBottom: number;
  readonly arcCenterX: number;
  readonly arcCenterY: number;
  readonly scale: number;
}

export interface ArcHoldGestureResult {
  readonly intent: VoiceHoldIntent;
  readonly upProgress: number;
  readonly clearPull: number;
  readonly keepPull: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function fmt(n: number): string {
  return Number(n.toFixed(2)).toString();
}

function polarToCartesian(cx: number, cy: number, radius: number, angleRad: number) {
  return {
    x: cx + radius * Math.sin(angleRad),
    y: cy - radius * Math.cos(angleRad),
  };
}

export function buildArcCapsulePath(opts: {
  readonly cx: number;
  readonly cy: number;
  readonly rOuter: number;
  readonly rInner: number;
  readonly startDeg: number;
  readonly endDeg: number;
  readonly cornerRadius?: number;
  readonly startCornerRadius?: number;
  readonly endCornerRadius?: number;
}): string {
  const { cx, cy, rOuter, rInner } = opts;
  const startRad = opts.startDeg * DEG_TO_RAD;
  const endRad = opts.endDeg * DEG_TO_RAD;
  const spanRad = Math.max(0.01, endRad - startRad);
  const maxRadialR = Math.max(1, (rOuter - rInner) / 2 - 0.5);
  const maxAngularR = Math.max(1, rInner * Math.sin(spanRad / 2) - 0.5);
  const rS = Math.min(opts.startCornerRadius ?? opts.cornerRadius ?? 12, maxRadialR, maxAngularR);
  const rE = Math.min(opts.endCornerRadius ?? opts.cornerRadius ?? 12, maxRadialR, maxAngularR);

  const rOS = rOuter - rS;
  const rIS = rInner + rS;
  const alphaOS = Math.asin(Math.min(0.99, rS / rOS));
  const alphaIS = Math.asin(Math.min(0.99, rS / rIS));

  const rOE = rOuter - rE;
  const rIE = rInner + rE;
  const alphaOE = Math.asin(Math.min(0.99, rE / rOE));
  const alphaIE = Math.asin(Math.min(0.99, rE / rIE));

  const outerStartRadTan = polarToCartesian(cx, cy, rOS * Math.cos(alphaOS), startRad);
  const outerStartArcTan = polarToCartesian(cx, cy, rOuter, startRad + alphaOS);
  const outerEndArcTan = polarToCartesian(cx, cy, rOuter, endRad - alphaOE);
  const outerEndRadTan = polarToCartesian(cx, cy, rOE * Math.cos(alphaOE), endRad);

  const innerEndRadTan = polarToCartesian(cx, cy, rIE * Math.cos(alphaIE), endRad);
  const innerEndArcTan = polarToCartesian(cx, cy, rInner, endRad - alphaIE);
  const innerStartArcTan = polarToCartesian(cx, cy, rInner, startRad + alphaIS);
  const innerStartRadTan = polarToCartesian(cx, cy, rIS * Math.cos(alphaIS), startRad);

  return [
    `M ${fmt(outerStartRadTan.x)} ${fmt(outerStartRadTan.y)}`,
    `A ${fmt(rS)} ${fmt(rS)} 0 0 1 ${fmt(outerStartArcTan.x)} ${fmt(outerStartArcTan.y)}`,
    `A ${fmt(rOuter)} ${fmt(rOuter)} 0 0 1 ${fmt(outerEndArcTan.x)} ${fmt(outerEndArcTan.y)}`,
    `A ${fmt(rE)} ${fmt(rE)} 0 0 1 ${fmt(outerEndRadTan.x)} ${fmt(outerEndRadTan.y)}`,
    `L ${fmt(innerEndRadTan.x)} ${fmt(innerEndRadTan.y)}`,
    `A ${fmt(rE)} ${fmt(rE)} 0 0 1 ${fmt(innerEndArcTan.x)} ${fmt(innerEndArcTan.y)}`,
    `A ${fmt(rInner)} ${fmt(rInner)} 0 0 0 ${fmt(innerStartArcTan.x)} ${fmt(innerStartArcTan.y)}`,
    `A ${fmt(rS)} ${fmt(rS)} 0 0 1 ${fmt(innerStartRadTan.x)} ${fmt(innerStartRadTan.y)}`,
    'Z',
  ].join(' ');
}

export function buildCurvedGlyphs(opts: {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly centerDeg: number;
  readonly text: string;
  readonly charWidthPx: number;
  readonly charGapPx: number;
  readonly includeIcon?: boolean;
  readonly iconWidthPx?: number;
  readonly iconGapPx?: number;
}): ArcGlyphPlacement[] {
  const items: Array<{
    key: string;
    kind: 'icon' | 'char';
    char?: string;
    w: number;
    gap: number;
  }> = [];
  if (opts.includeIcon) {
    items.push({
      key: 'icon',
      kind: 'icon',
      w: opts.iconWidthPx ?? 14,
      gap: opts.iconGapPx ?? 5.5,
    });
  }
  const chars = Array.from(opts.text);
  chars.forEach((ch, idx) => {
    items.push({
      key: `c-${idx}-${ch}`,
      kind: 'char',
      char: ch,
      w: opts.charWidthPx,
      gap: idx < chars.length - 1 ? opts.charGapPx : 0,
    });
  });

  const totalWidth = items.reduce((sum, item) => sum + item.w + item.gap, 0);
  let cursor = -totalWidth / 2;
  return items.map((item) => {
    const midPx = cursor + item.w / 2;
    cursor += item.w + item.gap;
    const angleDeg = opts.centerDeg + (midPx / opts.radius) * RAD_TO_DEG;
    const pt = polarToCartesian(opts.cx, opts.cy, opts.radius, angleDeg * DEG_TO_RAD);
    return {
      key: item.key,
      kind: item.kind,
      ...(item.char !== undefined ? { char: item.char } : {}),
      x: Number(pt.x.toFixed(1)),
      y: Number(pt.y.toFixed(1)),
      angleDeg: Number(angleDeg.toFixed(2)),
    };
  });
}

export function buildArcMaskDataUri(pathData: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ARC_STAGE_WIDTH}" height="${ARC_STAGE_HEIGHT}" viewBox="0 0 ${ARC_STAGE_WIDTH} ${ARC_STAGE_HEIGHT}"><path d="${pathData}" fill="white"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function createArcGeometry(
  startDeg: number,
  endDeg: number,
  startCornerRadius: number,
  endCornerRadius: number,
  labelText: string,
): ArcCapsuleGeometry {
  const rMid = (ARC_OUTER_RADIUS + ARC_INNER_RADIUS) / 2;
  const angularInsetDeg = (ARC_BORDER_PX / rMid) * RAD_TO_DEG;
  const midAngleDeg = (startDeg + endDeg) / 2;
  const alphaCapDeg = Math.asin(Math.min(0.99, ARC_OUTER_CAP_RADIUS / rMid)) * RAD_TO_DEG;
  const labelDeg =
    endDeg < ARC_TILT_DEG
      ? (startDeg + alphaCapDeg * 0.35 + endDeg) / 2
      : (startDeg + endDeg - alphaCapDeg * 0.35) / 2;
  const labelPt = polarToCartesian(ARC_CENTER_X, ARC_CENTER_Y, rMid, labelDeg * DEG_TO_RAD);

  const outerPath = buildArcCapsulePath({
    cx: ARC_CENTER_X,
    cy: ARC_CENTER_Y,
    rOuter: ARC_OUTER_RADIUS,
    rInner: ARC_INNER_RADIUS,
    startDeg,
    endDeg,
    startCornerRadius,
    endCornerRadius,
  });
  const innerPath = buildArcCapsulePath({
    cx: ARC_CENTER_X,
    cy: ARC_CENTER_Y,
    rOuter: ARC_OUTER_RADIUS - ARC_BORDER_PX,
    rInner: ARC_INNER_RADIUS + ARC_BORDER_PX,
    startDeg: startDeg + angularInsetDeg,
    endDeg: endDeg - angularInsetDeg,
    startCornerRadius: Math.max(2, startCornerRadius - ARC_BORDER_PX),
    endCornerRadius: Math.max(2, endCornerRadius - ARC_BORDER_PX),
  });

  return {
    outerPath,
    innerPath,
    borderRingPath: `${outerPath} ${innerPath}`,
    maskImageUrl: buildArcMaskDataUri(outerPath),
    labelX: Number(labelPt.x.toFixed(1)),
    labelY: Number(labelPt.y.toFixed(1)),
    midAngleDeg,
    glyphs: buildCurvedGlyphs({
      cx: ARC_CENTER_X,
      cy: ARC_CENTER_Y,
      radius: rMid,
      centerDeg: labelDeg,
      text: labelText,
      includeIcon: true,
      iconWidthPx: 14,
      iconGapPx: 5.5,
      charWidthPx: 13.5,
      charGapPx: 1.2,
    }),
  };
}

export const LEFT_ARC_GEOMETRY: ArcCapsuleGeometry = createArcGeometry(
  ARC_LEFT_START_DEG,
  ARC_TILT_DEG - ARC_SEAM_HALF_DEG,
  ARC_OUTER_CAP_RADIUS,
  ARC_SEAM_CORNER_RADIUS,
  '松开清除',
);
export const RIGHT_ARC_GEOMETRY: ArcCapsuleGeometry = createArcGeometry(
  ARC_TILT_DEG + ARC_SEAM_HALF_DEG,
  ARC_RIGHT_END_DEG,
  ARC_SEAM_CORNER_RADIUS,
  ARC_OUTER_CAP_RADIUS,
  '松开保留',
);
export const SEND_CUE_GLYPHS: readonly ArcGlyphPlacement[] = buildCurvedGlyphs({
  cx: ARC_CENTER_X,
  cy: ARC_CENTER_Y,
  radius: ARC_INNER_RADIUS - 20,
  centerDeg: ARC_TILT_DEG,
  text: '松开发送',
  charWidthPx: 11.5,
  charGapPx: 1.2,
});

const SEND_CUE_BACKDROP_PATH = buildArcCapsulePath({
  cx: ARC_CENTER_X,
  cy: ARC_CENTER_Y,
  rOuter: ARC_INNER_RADIUS - 9,
  rInner: ARC_INNER_RADIUS - 31,
  startDeg: ARC_TILT_DEG - 14,
  endDeg: ARC_TILT_DEG + 14,
  cornerRadius: 10.5,
});

export const SEND_CUE_MASK_URL: string = buildArcMaskDataUri(SEND_CUE_BACKDROP_PATH);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function computeArcAnchor(opts: {
  readonly micRect: Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;
  readonly composerRect?: Pick<DOMRectReadOnly, 'left' | 'top' | 'width'> | null;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}): ArcAnchor {
  const { micRect, composerRect, viewportWidth, viewportHeight } = opts;
  const scale = Math.min(1, Math.max(0.76, (viewportWidth - 16) / ARC_STAGE_WIDTH));
  const scaledWidth = ARC_STAGE_WIDTH * scale;
  const scaledHeight = ARC_STAGE_HEIGHT * scale;

  const micCenterX = micRect.left + micRect.width / 2;
  const micCenterY = micRect.top + micRect.height / 2;

  const desiredLeft = micCenterX - ARC_CENTER_X * scale;
  const arcLeft = clamp(desiredLeft, 8, Math.max(8, viewportWidth - scaledWidth - 8));
  const arcCenterX = arcLeft + ARC_CENTER_X * scale;

  const leftTipAboveCenter = ARC_LEFT_TIP_ABOVE_CENTER_PX * scale;
  const desiredOrbitY = composerRect
    ? Math.min(micCenterY, composerRect.top - 14 + leftTipAboveCenter)
    : micCenterY;
  const arcTop = Math.max(12, desiredOrbitY - ARC_CENTER_Y * scale);
  const arcBottom = Math.max(8, viewportHeight - (arcTop + scaledHeight));
  const arcCenterY = arcTop + ARC_CENTER_Y * scale;

  return {
    arcLeft,
    arcBottom,
    arcCenterX,
    arcCenterY,
    scale,
  };
}

export function computeArcHoldGesture(opts: {
  readonly startX: number;
  readonly startY: number;
  readonly currentX: number;
  readonly currentY: number;
  readonly arcCenterX: number;
  readonly arcCenterY?: number;
  readonly prevIntent: VoiceHoldIntent;
}): ArcHoldGestureResult {
  const { startX, startY, currentX, currentY, arcCenterX, prevIntent } = opts;
  const arcCenterY = opts.arcCenterY ?? startY;
  const vx = currentX - startX;
  const vy = currentY - startY;
  const dist = Math.hypot(vx, vy);

  const tiltRad = ARC_TILT_DEG * DEG_TO_RAD;
  const axisDot = vx * Math.sin(tiltRad) + -vy * Math.cos(tiltRad);
  const upProgress = axisDot > 0 ? clamp(dist / ARC_ENTER_RADIUS_PX, 0, 1) : 0;

  const inUpperArc =
    prevIntent === 'send'
      ? dist >= ARC_ENTER_RADIUS_PX && axisDot >= 14
      : dist >= ARC_EXIT_RADIUS_PX && axisDot >= 8;

  const pointerAngleDeg = Math.atan2(currentX - arcCenterX, arcCenterY - currentY) * RAD_TO_DEG;

  let intent: VoiceHoldIntent = 'send';
  if (inUpperArc) {
    if (prevIntent === 'clear') {
      intent = pointerAngleDeg > ARC_TILT_DEG + ARC_SPLIT_HYSTERESIS_DEG ? 'keep' : 'clear';
    } else if (prevIntent === 'keep') {
      intent = pointerAngleDeg < ARC_TILT_DEG - ARC_SPLIT_HYSTERESIS_DEG ? 'clear' : 'keep';
    } else {
      intent = pointerAngleDeg < ARC_TILT_DEG ? 'clear' : 'keep';
    }
  }

  // Smooth angular bias around tilted center seam (-18 deg) across +/-34 deg
  const angNorm = clamp((ARC_TILT_DEG - pointerAngleDeg) / 34, -1, 1);
  const leftBias = clamp(0.5 + angNorm * 0.5, 0, 1);
  const rightBias = clamp(0.5 - angNorm * 0.5, 0, 1);

  const clearPull =
    intent === 'clear'
      ? 1
      : intent === 'keep'
        ? Math.max(0, leftBias * 0.25)
        : upProgress * leftBias * 0.85;
  const keepPull =
    intent === 'keep'
      ? 1
      : intent === 'clear'
        ? Math.max(0, rightBias * 0.25)
        : upProgress * rightBias * 0.85;

  return {
    intent,
    upProgress,
    clearPull: Number(clamp(clearPull, 0, 1).toFixed(3)),
    keepPull: Number(clamp(keepPull, 0, 1).toFixed(3)),
  };
}
