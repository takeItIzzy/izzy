const QUIET_ZONE_MODULES = 2;
const FINDER_SIZE = 7;

export interface StyledQrOptions {
  readonly cssSize: number;
  readonly inkColor: string;
  readonly surfaceColor: string;
}

function isInsideFinder(row: number, col: number, matrixSize: number): boolean {
  const inTop = row < FINDER_SIZE;
  const inBottom = row >= matrixSize - FINDER_SIZE;
  const inLeft = col < FINDER_SIZE;
  const inRight = col >= matrixSize - FINDER_SIZE;
  return (inTop && inLeft) || (inTop && inRight) || (inBottom && inLeft);
}

function drawFinderPattern(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  cell: number,
  inkColor: string,
): void {
  const outerInset = cell * 0.5;
  const outerSize = cell * (FINDER_SIZE - 1);
  ctx.strokeStyle = inkColor;
  ctx.lineWidth = cell;
  ctx.beginPath();
  ctx.roundRect(originX + outerInset, originY + outerInset, outerSize, outerSize, cell * 1.25);
  ctx.stroke();

  const innerSize = cell * 3;
  const innerOffset = cell * 2;
  ctx.fillStyle = inkColor;
  ctx.beginPath();
  ctx.roundRect(originX + innerOffset, originY + innerOffset, innerSize, innerSize, cell * 0.7);
  ctx.fill();
}

export async function renderStyledQrToCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  options: StyledQrOptions,
): Promise<void> {
  const QRCode = await import('qrcode');
  const qr = QRCode.create(text, { errorCorrectionLevel: 'Q' });
  const matrixSize = qr.modules.size;
  const totalModules = matrixSize + QUIET_ZONE_MODULES * 2;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelSize = Math.round(options.cssSize * dpr);

  if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
    canvas.width = pixelSize;
    canvas.height = pixelSize;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, options.cssSize, options.cssSize);
  ctx.fillStyle = options.surfaceColor;
  ctx.fillRect(0, 0, options.cssSize, options.cssSize);

  const cell = options.cssSize / totalModules;
  const offset = QUIET_ZONE_MODULES * cell;

  drawFinderPattern(ctx, offset, offset, cell, options.inkColor);
  drawFinderPattern(
    ctx,
    offset + (matrixSize - FINDER_SIZE) * cell,
    offset,
    cell,
    options.inkColor,
  );
  drawFinderPattern(
    ctx,
    offset,
    offset + (matrixSize - FINDER_SIZE) * cell,
    cell,
    options.inkColor,
  );

  const center = (matrixSize - 1) / 2;
  const cutoutHalf = matrixSize * 0.095;
  const isDataModule = (row: number, col: number): boolean => {
    if (row < 0 || col < 0 || row >= matrixSize || col >= matrixSize) return false;
    if (isInsideFinder(row, col, matrixSize)) return false;
    if (Math.abs(row - center) <= cutoutHalf && Math.abs(col - center) <= cutoutHalf) return false;
    return Boolean(qr.modules.get(row, col));
  };

  const r = cell * 0.34;
  const seam = 0.35;

  ctx.fillStyle = options.inkColor;
  ctx.beginPath();
  for (let row = 0; row < matrixSize; row += 1) {
    for (let col = 0; col < matrixSize; col += 1) {
      if (!isDataModule(row, col)) continue;
      const top = isDataModule(row - 1, col);
      const bottom = isDataModule(row + 1, col);
      const left = isDataModule(row, col - 1);
      const right = isDataModule(row, col + 1);
      const x = offset + col * cell - (left ? seam : 0);
      const y = offset + row * cell - (top ? seam : 0);
      const w = cell + (left ? seam : 0) + (right ? seam : 0);
      const h = cell + (top ? seam : 0) + (bottom ? seam : 0);
      const radii: [number, number, number, number] = [
        !top && !left ? r : 0,
        !top && !right ? r : 0,
        !bottom && !right ? r : 0,
        !bottom && !left ? r : 0,
      ];
      ctx.roundRect(x, y, w, h, radii);
    }
  }
  ctx.fill();
}
