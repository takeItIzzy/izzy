import type {
  ArtifactCanvasLayout,
  ArtifactCanvasLayoutUpdateItem,
  ArtifactKind,
  ArtifactMeta,
} from '@izzy/shared';
import { clampScale } from '@/lib/canvasZoom';

export const ARTIFACT_CANVAS_GRID_SIZE = 24;
export const ARTIFACT_CANVAS_GAP = 24;
export const ARTIFACT_CARD_MIN_WIDTH = 200;
export const ARTIFACT_CARD_MAX_WIDTH = 720;
export const ARTIFACT_CARD_MIN_HEIGHT = 150;
export const ARTIFACT_CARD_MAX_HEIGHT = 720;
export const ARTIFACT_CANVAS_MIN_ZOOM = 0.25;
export const ARTIFACT_CANVAS_MAX_ZOOM = 2;

const DEFAULT_SLOT_COLS = 3;
const DEFAULT_COL_PITCH = 336;
const DEFAULT_ROW_PITCH = 336;

export interface ArtifactCanvasViewport {
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
}

const DEFAULT_SIZE_BY_KIND: Record<
  ArtifactKind,
  { readonly width: number; readonly height: number }
> = {
  markdown: { width: 264, height: 312 },
  html: { width: 312, height: 240 },
  image: { width: 288, height: 240 },
  video: { width: 288, height: 216 },
};

export function getDefaultCardSize(kind: ArtifactKind): { width: number; height: number } {
  const size = DEFAULT_SIZE_BY_KIND[kind];
  return { width: size.width, height: size.height };
}

export function clampCardSize(width: number, height: number): { width: number; height: number } {
  return {
    width: Math.round(Math.max(ARTIFACT_CARD_MIN_WIDTH, Math.min(ARTIFACT_CARD_MAX_WIDTH, width))),
    height: Math.round(
      Math.max(ARTIFACT_CARD_MIN_HEIGHT, Math.min(ARTIFACT_CARD_MAX_HEIGHT, height)),
    ),
  };
}

function snapToGrid(value: number): number {
  return Math.round(value / ARTIFACT_CANVAS_GRID_SIZE) * ARTIFACT_CANVAS_GRID_SIZE;
}

function snapUpToGrid(value: number): number {
  return Math.ceil(value / ARTIFACT_CANVAS_GRID_SIZE) * ARTIFACT_CANVAS_GRID_SIZE;
}

function rectsOverlapWithGap(
  a: Pick<ArtifactCanvasLayout, 'x' | 'y' | 'width' | 'height'>,
  b: Pick<ArtifactCanvasLayout, 'x' | 'y' | 'width' | 'height'>,
  gap: number,
): boolean {
  return !(
    a.x + a.width + gap <= b.x ||
    b.x + b.width + gap <= a.x ||
    a.y + a.height + gap <= b.y ||
    b.y + b.height + gap <= a.y
  );
}

/**
 * Resolves a complete layout map for all artifacts in a workspace.
 * Preserves persisted layouts and assigns deterministic non-overlapping grid slots to new items.
 */
export function resolveWorkspaceCanvasLayouts(
  artifacts: readonly ArtifactMeta[],
): Record<string, ArtifactCanvasLayout> {
  const result: Record<string, ArtifactCanvasLayout> = {};
  const placed: ArtifactCanvasLayout[] = [];
  let maxZ = 0;

  const unpositioned: ArtifactMeta[] = [];
  for (const art of artifacts) {
    if (art.canvasLayout) {
      result[art.id] = art.canvasLayout;
      placed.push(art.canvasLayout);
      if (art.canvasLayout.zIndex > maxZ) maxZ = art.canvasLayout.zIndex;
    } else {
      unpositioned.push(art);
    }
  }

  unpositioned.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  let nextZ = placed.length > 0 ? maxZ + 1 : 1;
  for (const art of unpositioned) {
    const { width, height } = getDefaultCardSize(art.kind);
    let chosen: ArtifactCanvasLayout | null = null;
    for (let slot = 0; slot < Math.max(24, placed.length * 4 + 24); slot++) {
      const col = slot % DEFAULT_SLOT_COLS;
      const row = Math.floor(slot / DEFAULT_SLOT_COLS);
      const candidate: ArtifactCanvasLayout = {
        x: col * DEFAULT_COL_PITCH,
        y: row * DEFAULT_ROW_PITCH,
        width,
        height,
        zIndex: nextZ,
      };
      if (!placed.some((other) => rectsOverlapWithGap(candidate, other, ARTIFACT_CANVAS_GAP))) {
        chosen = candidate;
        break;
      }
    }
    if (!chosen) {
      const row = Math.floor(placed.length / DEFAULT_SLOT_COLS);
      const col = placed.length % DEFAULT_SLOT_COLS;
      chosen = {
        x: col * DEFAULT_COL_PITCH,
        y: row * DEFAULT_ROW_PITCH,
        width,
        height,
        zIndex: nextZ,
      };
    }
    result[art.id] = chosen;
    placed.push(chosen);
    nextZ += 1;
  }

  return result;
}

/**
 * Ensures unpositioned neighbor artifacts persist their resolved initial slots when one card
 * is mutated, preventing unrelated cards from jumping on reload.
 */
export function buildCommitLayoutUpdates(
  artifacts: readonly ArtifactMeta[],
  resolvedLayouts: Readonly<Record<string, ArtifactCanvasLayout>>,
  mutatedUpdates: readonly ArtifactCanvasLayoutUpdateItem[],
): ArtifactCanvasLayoutUpdateItem[] {
  const byId = new Map<string, ArtifactCanvasLayoutUpdateItem>();
  for (const art of artifacts) {
    if (!art.canvasLayout && resolvedLayouts[art.id]) {
      byId.set(art.id, { artifactId: art.id, layout: resolvedLayouts[art.id]! });
    }
  }
  for (const item of mutatedUpdates) {
    byId.set(item.artifactId, item);
  }
  return Array.from(byId.values());
}

/**
 * Groups cards into visual rows and columns aligned to the canvas grid, preserving each card's
 * resized dimensions, z-order, relative reading order, and overall centroid.
 */
export function tidyCanvasLayouts(
  artifacts: readonly ArtifactMeta[],
  resolvedLayouts: Readonly<Record<string, ArtifactCanvasLayout>>,
): ArtifactCanvasLayoutUpdateItem[] {
  if (artifacts.length === 0) return [];

  interface MutableBox {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    zIndex: number;
  }

  const boxes: MutableBox[] = [];
  for (const art of artifacts) {
    const layout = resolvedLayouts[art.id];
    if (!layout) continue;
    boxes.push({
      id: art.id,
      x: layout.x,
      y: layout.y,
      width: layout.width,
      height: layout.height,
      zIndex: layout.zIndex,
    });
  }
  if (boxes.length === 0) return [];

  const origCx = boxes.reduce((sum, b) => sum + b.x + b.width / 2, 0) / boxes.length;
  const origCy = boxes.reduce((sum, b) => sum + b.y + b.height / 2, 0) / boxes.length;

  boxes.sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));

  const rows: MutableBox[][] = [];
  for (const box of boxes) {
    const lastRow = rows[rows.length - 1];
    const boxCx = box.x + box.width / 2;
    const boxCy = box.y + box.height / 2;
    const fitsLastRow =
      lastRow !== undefined &&
      lastRow.every((existing) => {
        const overlapY =
          Math.min(existing.y + existing.height, box.y + box.height) - Math.max(existing.y, box.y);
        if (overlapY <= Math.min(existing.height, box.height) * 0.15) {
          return false;
        }
        const overlapX =
          Math.min(existing.x + existing.width, box.x + box.width) - Math.max(existing.x, box.x);
        if (overlapX > 0) {
          const existingCx = existing.x + existing.width / 2;
          const existingCy = existing.y + existing.height / 2;
          if (Math.abs(boxCy - existingCy) > Math.abs(boxCx - existingCx)) {
            return false;
          }
        }
        return true;
      });
    if (fitsLastRow) {
      lastRow.push(box);
    } else {
      rows.push([box]);
    }
  }

  for (const row of rows) {
    row.sort(
      (a, b) => a.x + a.width / 2 - (b.x + b.width / 2) || a.x - b.x || a.id.localeCompare(b.id),
    );
  }

  const maxCols = Math.max(...rows.map((r) => r.length));
  const colWidths = Array.from({ length: maxCols }, () => 0);
  const rowHeights = rows.map((row) => Math.max(...row.map((b) => b.height)));

  for (const row of rows) {
    for (let c = 0; c < row.length; c++) {
      const box = row[c]!;
      if (box.width > colWidths[c]!) {
        colWidths[c] = box.width;
      }
    }
  }

  const colX = Array.from({ length: maxCols }, () => 0);
  for (let c = 1; c < maxCols; c++) {
    colX[c] = snapUpToGrid(colX[c - 1]! + colWidths[c - 1]! + ARTIFACT_CANVAS_GAP);
  }

  const rowY = Array.from({ length: rows.length }, () => 0);
  for (let r = 1; r < rows.length; r++) {
    rowY[r] = snapUpToGrid(rowY[r - 1]! + rowHeights[r - 1]! + ARTIFACT_CANVAS_GAP);
  }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    for (let c = 0; c < row.length; c++) {
      const box = row[c]!;
      box.x = colX[c]!;
      box.y = rowY[r]!;
    }
  }

  const nextCx = boxes.reduce((sum, b) => sum + b.x + b.width / 2, 0) / boxes.length;
  const nextCy = boxes.reduce((sum, b) => sum + b.y + b.height / 2, 0) / boxes.length;
  const deltaX = snapToGrid(origCx - nextCx);
  const deltaY = snapToGrid(origCy - nextCy);

  return boxes.map((b) => ({
    artifactId: b.id,
    layout: {
      x: b.x + deltaX,
      y: b.y + deltaY,
      width: b.width,
      height: b.height,
      zIndex: b.zIndex,
    },
  }));
}

export function computeFitViewport(
  layouts: readonly ArtifactCanvasLayout[],
  containerWidth: number,
  containerHeight: number,
): ArtifactCanvasViewport {
  if (layouts.length === 0 || containerWidth <= 0 || containerHeight <= 0) {
    return { panX: 0, panY: 0, zoom: 1 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const l of layouts) {
    if (l.x < minX) minX = l.x;
    if (l.y < minY) minY = l.y;
    if (l.x + l.width > maxX) maxX = l.x + l.width;
    if (l.y + l.height > maxY) maxY = l.y + l.height;
  }

  const pad = 32;
  const bottomPad = 56;
  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const availW = Math.max(120, containerWidth - pad * 2);
  const availH = Math.max(120, containerHeight - pad - bottomPad);

  const zoom = clampScale(
    Math.min(1, availW / contentW, availH / contentH),
    ARTIFACT_CANVAS_MIN_ZOOM,
    ARTIFACT_CANVAS_MAX_ZOOM,
  );
  const panX = Math.round((containerWidth - contentW * zoom) / 2 - minX * zoom);
  const panY = Math.round(pad + (availH - contentH * zoom) / 2 - minY * zoom);
  return { panX, panY, zoom };
}

export function isCardVisibleInViewport(
  layout: ArtifactCanvasLayout,
  viewport: ArtifactCanvasViewport,
  containerWidth: number,
  containerHeight: number,
  marginPx = 320,
): boolean {
  const left = layout.x * viewport.zoom + viewport.panX;
  const top = layout.y * viewport.zoom + viewport.panY;
  const right = left + layout.width * viewport.zoom;
  const bottom = top + layout.height * viewport.zoom;
  return (
    right >= -marginPx &&
    left <= containerWidth + marginPx &&
    bottom >= -marginPx &&
    top <= containerHeight + marginPx
  );
}

/**
 * Returns artifacts ordered top-to-bottom, left-to-right according to canvas row grouping.
 */
export function sortArtifactsSpatialOrder(
  artifacts: readonly ArtifactMeta[],
  resolvedLayouts: Readonly<Record<string, ArtifactCanvasLayout>>,
): ArtifactMeta[] {
  const items = artifacts.map((art) => ({
    art,
    layout: resolvedLayouts[art.id] ?? { x: 0, y: 0, width: 264, height: 240, zIndex: 0 },
  }));
  items.sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);

  const rows: Array<{ anchorY: number; anchorH: number; entries: typeof items }> = [];
  for (const item of items) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && item.layout.y < lastRow.anchorY + lastRow.anchorH * 0.5) {
      lastRow.entries.push(item);
    } else {
      rows.push({
        anchorY: item.layout.y,
        anchorH: item.layout.height,
        entries: [item],
      });
    }
  }

  const ordered: ArtifactMeta[] = [];
  for (const row of rows) {
    row.entries.sort((a, b) => a.layout.x - b.layout.x || a.layout.y - b.layout.y);
    for (const entry of row.entries) {
      ordered.push(entry.art);
    }
  }
  return ordered;
}
