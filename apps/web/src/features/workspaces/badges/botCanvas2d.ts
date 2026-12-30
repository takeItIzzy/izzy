import { NEUTRAL_BOT_POSE, type BotPose } from './botMotion';

const TAU = Math.PI * 2;
let cachedGrainPattern: CanvasPattern | null = null;

function getGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (cachedGrainPattern) return cachedGrainPattern;
  if (typeof document === 'undefined') return null;
  const tile = document.createElement('canvas');
  tile.width = 64;
  tile.height = 64;
  const gctx = tile.getContext('2d');
  if (!gctx) return null;

  const img = gctx.createImageData(64, 64);
  let seed = 133791;
  for (let i = 0; i < img.data.length; i += 4) {
    // Deterministic fast LCG for powdery matte grain without frame flicker.
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = (seed >>> 24) & 0xff;
    const bright = n > 127 ? 245 : 24;
    const alpha = Math.round((Math.abs(n - 127.5) / 127.5) * 20);
    img.data[i] = bright;
    img.data[i + 1] = bright;
    img.data[i + 2] = Math.min(255, bright + 12);
    img.data[i + 3] = alpha;
  }
  gctx.putImageData(img, 0, 0);
  cachedGrainPattern = ctx.createPattern(tile, 'repeat');
  return cachedGrainPattern;
}

/**
 * Shared reference-accurate 2D renderer for the velvety matte Bot sphere
 * (used by both in-page Butler avatars and badgeRenderer's WebGL fallback).
 */
export function paintBotSphere2D(
  ctx: CanvasRenderingContext2D,
  pxSize: number,
  pose: BotPose = NEUTRAL_BOT_POSE,
  options?: { readonly showShadow?: boolean },
): void {
  const showShadow = options?.showShadow ?? false;
  ctx.clearRect(0, 0, pxSize, pxSize);

  const cx = pxSize * 0.5;
  const cy = showShadow ? pxSize * 0.44 : pxSize * 0.5;
  const r = pxSize * (showShadow ? 0.4 : 0.435);
  const bobOffset = -pose.bobY * pxSize * (showShadow ? 0.46 : 0.55);

  const lerpCh = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);
  const unreadT = Math.max(0, Math.min(1, pose.unreadTint));
  const rgb = (c: readonly [number, number, number], w: readonly [number, number, number]) =>
    `${lerpCh(c[0], w[0], unreadT)}, ${lerpCh(c[1], w[1], unreadT)}, ${lerpCh(c[2], w[2], unreadT)}`;

  if (showShadow) {
    const lift = Math.max(-0.3, Math.min(1, pose.bobY * 4.5));
    const shRx = r * (0.76 + lift * 0.12);
    const shRy = r * (0.14 + lift * 0.03);
    const shY = pxSize * 0.895;
    const shAlpha = 0.28 - Math.max(0, lift) * 0.1;

    ctx.save();
    ctx.translate(cx, shY);
    ctx.scale(shRx, shRy);
    const shGrad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
    const shCore = rgb([128, 114, 244], [41, 168, 240]);
    const shEdge = rgb([148, 140, 232], [71, 199, 255]);
    shGrad.addColorStop(0, `rgba(${shCore}, ${shAlpha.toFixed(3)})`);
    shGrad.addColorStop(0.55, `rgba(${shEdge}, ${(shAlpha * 0.45).toFixed(3)})`);
    shGrad.addColorStop(1, `rgba(${shEdge}, 0)`);
    ctx.fillStyle = shGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(cx, cy + bobOffset);
  ctx.rotate(pose.headRoll);
  ctx.scale(pose.scaleX, pose.scaleY);

  // Clip sphere body for layered diffused gradients & fine matte grain.
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.clip();

  // Velvety twilight base blending indigo -> deep sapphire-cerulean when unread.
  const baseGrad = ctx.createRadialGradient(-r * 0.24, -r * 0.28, r * 0.08, 0, r * 0.06, r * 1.12);
  baseGrad.addColorStop(0, `rgb(${rgb([90, 95, 136], [42, 102, 148])})`);
  baseGrad.addColorStop(0.45, `rgb(${rgb([59, 62, 94], [28, 70, 112])})`);
  baseGrad.addColorStop(0.84, `rgb(${rgb([39, 41, 66], [22, 55, 88])})`);
  baseGrad.addColorStop(1, `rgb(${rgb([32, 34, 56], [18, 47, 80])})`);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Upper-left broad frosted mist (lavender-pearl -> glacial ice-sky).
  const mistGrad = ctx.createRadialGradient(
    -r * 0.56,
    -r * 0.54,
    r * 0.04,
    -r * 0.36,
    -r * 0.34,
    r * 1.24,
  );
  mistGrad.addColorStop(0, `rgba(${rgb([222, 224, 250], [209, 242, 255])}, 0.94)`);
  mistGrad.addColorStop(0.32, `rgba(${rgb([154, 158, 218], [117, 194, 235])}, 0.52)`);
  mistGrad.addColorStop(0.7, `rgba(${rgb([104, 108, 174], [64, 148, 204])}, 0.14)`);
  mistGrad.addColorStop(1, `rgba(${rgb([104, 108, 174], [64, 148, 204])}, 0)`);
  ctx.fillStyle = mistGrad;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Lower-right luminous subsurface bounce (cobalt-violet -> aurora cyan-azure).
  const pulse = Math.max(0, Math.min(1, pose.glowPulse));
  const violetGrad = ctx.createRadialGradient(
    r * 0.58,
    r * 0.46,
    r * 0.04,
    r * 0.44,
    r * 0.34,
    r * 1.08,
  );
  violetGrad.addColorStop(
    0,
    `rgba(${rgb([136, 114, 255], [87, 235, 252])}, ${(0.8 + pulse * 0.16).toFixed(3)})`,
  );
  violetGrad.addColorStop(
    0.38,
    `rgba(${rgb([92, 68, 232], [20, 184, 245])}, ${(0.48 + pulse * 0.16).toFixed(3)})`,
  );
  violetGrad.addColorStop(0.76, `rgba(${rgb([64, 52, 168], [18, 126, 194])}, 0.14)`);
  violetGrad.addColorStop(1, `rgba(${rgb([64, 52, 168], [18, 126, 194])}, 0)`);
  ctx.fillStyle = violetGrad;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Subtle cool/glacial-sky atmospheric rim wrap.
  const rimGrad = ctx.createRadialGradient(0, 0, r * 0.72, 0, 0, r);
  rimGrad.addColorStop(0, `rgba(${rgb([180, 186, 240], [163, 224, 255])}, 0)`);
  rimGrad.addColorStop(0.86, `rgba(${rgb([176, 182, 236], [163, 224, 255])}, 0.08)`);
  rimGrad.addColorStop(1, `rgba(${rgb([202, 206, 248], [188, 236, 255])}, 0.24)`);
  ctx.fillStyle = rimGrad;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Tactile powdery matte grain texture.
  const grain = getGrainPattern(ctx);
  if (grain) {
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = grain;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }

  ctx.restore();

  // Luminous warm-ivory pill eyes shifted by gaze & head follow, squashed smoothly on blink.
  const faceX = (pose.lookX * 0.16 + pose.headYaw * 0.26) * r;
  const faceY = -(pose.lookY * 0.13 + pose.headPitch * 0.24) * r - r * 0.03;
  const eyeGap = r * 0.25;
  const blink = Math.max(0, Math.min(1, pose.blink));
  const eyeW = r * (0.164 - blink * blink * 0.055);
  const eyeH = Math.max(r * 0.06, r * 0.394 * (1 - blink * 0.88));

  ctx.save();
  ctx.shadowColor = `rgba(${rgb([248, 244, 236], [235, 250, 255])}, ${(0.52 + pulse * 0.18).toFixed(3)})`;
  ctx.shadowBlur = Math.max(2, r * 0.18);

  const eyeGrad = ctx.createLinearGradient(0, faceY - eyeH * 0.5, 0, faceY + eyeH * 0.5);
  eyeGrad.addColorStop(0, '#fdfcf8');
  eyeGrad.addColorStop(0.68, '#f4f0e8');
  eyeGrad.addColorStop(1, '#e1dbd0');
  ctx.fillStyle = eyeGrad;
  ctx.strokeStyle = eyeGrad;

  const smileT = Math.max(0, Math.min(1, pose.smile));
  if (smileT < 0.995) {
    ctx.save();
    ctx.globalAlpha = 1 - smileT;
    const drawEye = (offsetX: number) => {
      const ex = faceX + offsetX;
      const ey = faceY;
      const rad = Math.min(eyeW, eyeH) * 0.5;
      ctx.beginPath();
      ctx.roundRect(ex - eyeW * 0.5, ey - eyeH * 0.5, eyeW, eyeH, rad);
      ctx.fill();
    };
    drawEye(-eyeGap);
    drawEye(eyeGap);
    ctx.restore();
  }
  if (smileT > 0.005) {
    ctx.save();
    ctx.globalAlpha = smileT;
    const arcHalfW = r * 0.145;
    const arcLift = r * 0.135;
    ctx.lineWidth = r * 0.1;
    ctx.lineCap = 'round';
    const drawSmile = (offsetX: number) => {
      const ex = faceX + offsetX;
      const baseY = faceY + arcLift * 0.28;
      ctx.beginPath();
      ctx.moveTo(ex - arcHalfW, baseY);
      ctx.quadraticCurveTo(ex, baseY - arcLift * 1.45, ex + arcHalfW, baseY);
      ctx.stroke();
    };
    drawSmile(-r * 0.27);
    drawSmile(r * 0.27);
    ctx.restore();
  }
  ctx.restore();

  ctx.restore();
}
