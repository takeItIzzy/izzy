import type { ArtifactMeta } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  ARTIFACT_CANVAS_GAP,
  ARTIFACT_CANVAS_GRID_SIZE,
  buildCommitLayoutUpdates,
  clampCardSize,
  computeFitViewport,
  isCardVisibleInViewport,
  resolveWorkspaceCanvasLayouts,
  sortArtifactsSpatialOrder,
  tidyCanvasLayouts,
} from '../artifactCanvasLayout';

function makeArt(id: string, overrides: Partial<ArtifactMeta> = {}): ArtifactMeta {
  return {
    id,
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    kind: 'markdown',
    title: id,
    mimeType: 'text/markdown',
    sizeBytes: 128,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function hasOverlapWithGap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  gap: number,
): boolean {
  return !(
    a.x + a.width + gap <= b.x ||
    b.x + b.width + gap <= a.x ||
    a.y + a.height + gap <= b.y ||
    b.y + b.height + gap <= a.y
  );
}

describe('artifactCanvasLayout', () => {
  it('preserves persisted layouts and auto-places unpositioned artifacts without overlap', () => {
    const pinned = makeArt('a_pinned', {
      canvasLayout: { x: 0, y: 0, width: 264, height: 312, zIndex: 4 },
    });
    const auto1 = makeArt('a_auto1', { kind: 'html', createdAt: 2000 });
    const auto2 = makeArt('a_auto2', { kind: 'image', createdAt: 3000 });

    const resolved = resolveWorkspaceCanvasLayouts([pinned, auto1, auto2]);
    expect(resolved.a_pinned).toEqual(pinned.canvasLayout);
    expect(hasOverlapWithGap(resolved.a_pinned!, resolved.a_auto1!, ARTIFACT_CANVAS_GAP)).toBe(
      false,
    );
    expect(hasOverlapWithGap(resolved.a_pinned!, resolved.a_auto2!, ARTIFACT_CANVAS_GAP)).toBe(
      false,
    );
    expect(hasOverlapWithGap(resolved.a_auto1!, resolved.a_auto2!, ARTIFACT_CANVAS_GAP)).toBe(
      false,
    );
    expect(resolved.a_auto1!.zIndex).toBe(5);
    expect(resolved.a_auto2!.zIndex).toBe(6);

    const updates = buildCommitLayoutUpdates([pinned, auto1, auto2], resolved, [
      { artifactId: 'a_pinned', layout: { ...pinned.canvasLayout!, x: 24 } },
    ]);
    expect(updates.map((u) => u.artifactId).sort()).toEqual(['a_auto1', 'a_auto2', 'a_pinned']);
    expect(updates.find((u) => u.artifactId === 'a_pinned')?.layout.x).toBe(24);
  });

  it('aligns a detached dragged-out card back into rows and columns while preserving resized sizes', () => {
    const md = makeArt('md', {
      canvasLayout: { x: -100, y: -130, width: 264, height: 312, zIndex: 6 },
    });
    const c1 = makeArt('c1', {
      kind: 'image',
      canvasLayout: { x: 336, y: 0, width: 288, height: 240, zIndex: 1 },
    });
    const c2 = makeArt('c2', {
      kind: 'image',
      canvasLayout: { x: 672, y: 12, width: 320, height: 240, zIndex: 2 },
    });
    const c3 = makeArt('c3', {
      kind: 'image',
      canvasLayout: { x: 0, y: 336, width: 288, height: 240, zIndex: 3 },
    });
    const c4 = makeArt('c4', {
      kind: 'image',
      canvasLayout: { x: 336, y: 342, width: 288, height: 240, zIndex: 4 },
    });
    const c5 = makeArt('c5', {
      kind: 'image',
      canvasLayout: { x: 672, y: 336, width: 288, height: 240, zIndex: 5 },
    });
    const all = [md, c1, c2, c3, c4, c5];
    const resolved = resolveWorkspaceCanvasLayouts(all);
    const tidied = tidyCanvasLayouts(all, resolved);
    const byId = new Map(tidied.map((u) => [u.artifactId, u.layout]));

    const lmd = byId.get('md')!;
    const lc1 = byId.get('c1')!;
    const lc2 = byId.get('c2')!;
    const lc3 = byId.get('c3')!;
    const lc4 = byId.get('c4')!;
    const lc5 = byId.get('c5')!;

    for (const l of [lmd, lc1, lc2, lc3, lc4, lc5]) {
      expect(Math.abs(l.x % ARTIFACT_CANVAS_GRID_SIZE)).toBe(0);
      expect(Math.abs(l.y % ARTIFACT_CANVAS_GRID_SIZE)).toBe(0);
    }

    expect({ w: lmd.width, h: lmd.height, z: lmd.zIndex }).toEqual({ w: 264, h: 312, z: 6 });
    expect({ w: lc2.width, h: lc2.height, z: lc2.zIndex }).toEqual({ w: 320, h: 240, z: 2 });

    expect(lmd.y).toBe(lc1.y);
    expect(lc1.y).toBe(lc2.y);
    expect(lc3.y).toBe(lc4.y);
    expect(lc4.y).toBe(lc5.y);

    expect(lmd.x).toBe(lc3.x);
    expect(lc1.x).toBe(lc4.x);
    expect(lc2.x).toBe(lc5.x);

    const list = [lmd, lc1, lc2, lc3, lc4, lc5];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        expect(hasOverlapWithGap(list[i]!, list[j]!, ARTIFACT_CANVAS_GAP)).toBe(false);
      }
    }
  });

  it('preserves swapped horizontal order and stacks vertically overlapping collisions into separate rows', () => {
    const left = makeArt('left', {
      canvasLayout: { x: 400, y: 10, width: 240, height: 200, zIndex: 1 },
    });
    const right = makeArt('right', {
      canvasLayout: { x: 20, y: 18, width: 240, height: 200, zIndex: 2 },
    });
    const below = makeArt('below', {
      canvasLayout: { x: 380, y: 160, width: 240, height: 200, zIndex: 3 },
    });

    const resolved = resolveWorkspaceCanvasLayouts([left, right, below]);
    const tidied = tidyCanvasLayouts([left, right, below], resolved);
    const byId = new Map(tidied.map((u) => [u.artifactId, u.layout]));

    const lLeft = byId.get('left')!;
    const lRight = byId.get('right')!;
    const lBelow = byId.get('below')!;

    expect(lRight.y).toBe(lLeft.y);
    expect(lRight.x).toBeLessThan(lLeft.x);
    expect(lBelow.y).toBeGreaterThanOrEqual(lLeft.y + lLeft.height + ARTIFACT_CANVAS_GAP);
    expect(hasOverlapWithGap(lLeft, lBelow, ARTIFACT_CANVAS_GAP)).toBe(false);
    expect(hasOverlapWithGap(lRight, lBelow, ARTIFACT_CANVAS_GAP)).toBe(false);
  });

  it('clamps card size, computes fit viewport, culls offscreen cards, and sorts spatially top-to-bottom left-to-right', () => {
    expect(clampCardSize(100, 999)).toEqual({ width: 200, height: 720 });
    const layouts = [
      { x: 0, y: 0, width: 264, height: 312, zIndex: 1 },
      { x: 900, y: 0, width: 264, height: 312, zIndex: 2 },
    ];
    const vp = computeFitViewport(layouts, 500, 600);
    expect(vp.zoom).toBeLessThan(1);
    expect(vp.zoom).toBeGreaterThanOrEqual(0.25);

    expect(
      isCardVisibleInViewport(
        { x: 0, y: 0, width: 200, height: 200, zIndex: 1 },
        { panX: 0, panY: 0, zoom: 1 },
        400,
        400,
      ),
    ).toBe(true);
    expect(
      isCardVisibleInViewport(
        { x: 2000, y: 2000, width: 200, height: 200, zIndex: 1 },
        { panX: 0, panY: 0, zoom: 1 },
        400,
        400,
      ),
    ).toBe(false);

    const r1b = makeArt('r1b', {
      canvasLayout: { x: 400, y: 40, width: 264, height: 240, zIndex: 1 },
    });
    const r1a = makeArt('r1a', {
      canvasLayout: { x: 0, y: 0, width: 264, height: 240, zIndex: 2 },
    });
    const r2a = makeArt('r2a', {
      canvasLayout: { x: 0, y: 320, width: 264, height: 240, zIndex: 3 },
    });
    const ordered = sortArtifactsSpatialOrder(
      [r2a, r1b, r1a],
      resolveWorkspaceCanvasLayouts([r2a, r1b, r1a]),
    );
    expect(ordered.map((a) => a.id)).toEqual(['r1a', 'r1b', 'r2a']);
  });
});
