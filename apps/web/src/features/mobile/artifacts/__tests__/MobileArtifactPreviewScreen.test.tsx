import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactMeta } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  resolveArtifactSlides,
  resolveClosestSlideIndex,
  shouldMountArtifactSlide,
} from '../artifactCarouselLogic';
import { MobileArtifactPreviewScreen } from '../MobileArtifactPreviewScreen';

const initialState = useWorkbenchStore.getState();

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

function makeArtifact(
  overrides: Partial<ArtifactMeta> & { id: string; title: string },
): ArtifactMeta {
  return {
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    kind: 'markdown',
    mimeType: 'text/markdown',
    sizeBytes: 120,
    rawUrl: `/api/artifacts/${overrides.id}/raw`,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

describe('artifactCarouselLogic', () => {
  const a1 = makeArtifact({ id: 'art_1', title: 'one.md', updatedAt: 4000 });
  const a2 = makeArtifact({ id: 'art_2', title: 'two.md', updatedAt: 3000 });
  const a3 = makeArtifact({ id: 'art_3', title: 'three.md', updatedAt: 2000 });

  it('returns sorted artifacts when current artifact is included, or singleton fallback otherwise', () => {
    expect(resolveArtifactSlides([a1, a2, a3], a2)).toEqual([a1, a2, a3]);
    const orphan = makeArtifact({ id: 'art_orphan', title: 'orphan.md', updatedAt: 100 });
    expect(resolveArtifactSlides([a1, a2], orphan)).toEqual([orphan]);
  });

  it('resolves the closest slide index from scrollLeft and slide offsets', () => {
    expect(resolveClosestSlideIndex(0, [])).toBe(0);
    expect(resolveClosestSlideIndex(0, [0, 390, 780])).toBe(0);
    expect(resolveClosestSlideIndex(180, [0, 390, 780])).toBe(0);
    expect(resolveClosestSlideIndex(220, [0, 390, 780])).toBe(1);
    expect(resolveClosestSlideIndex(760, [0, 390, 780])).toBe(2);
  });

  it('mounts only the active slide, preview slide, and their immediate neighbors', () => {
    expect(shouldMountArtifactSlide(0, 0, 0)).toBe(true);
    expect(shouldMountArtifactSlide(1, 0, 0)).toBe(true);
    expect(shouldMountArtifactSlide(2, 0, 0)).toBe(false);
    expect(shouldMountArtifactSlide(3, 0, 2)).toBe(true);
    expect(shouldMountArtifactSlide(0, 2, 2)).toBe(false);
    expect(shouldMountArtifactSlide(1, 2, 2)).toBe(true);
    expect(shouldMountArtifactSlide(2, 2, 2)).toBe(true);
    expect(shouldMountArtifactSlide(3, 2, 2)).toBe(true);
  });
});

describe('MobileArtifactPreviewScreen', () => {
  beforeEach(() => {
    const a1 = makeArtifact({
      id: 'art_1',
      title: 'first.md',
      updatedAt: 4000,
    });
    const a2 = makeArtifact({
      id: 'art_2',
      title: 'second.md',
      updatedAt: 3000,
    });
    const a3 = makeArtifact({
      id: 'art_3',
      title: 'third.md',
      updatedAt: 2000,
    });
    const a4 = makeArtifact({
      id: 'art_4',
      title: 'fourth.md',
      updatedAt: 1000,
    });

    useWorkbenchStore.setState({
      theme: 'light',
      artifactIdsByWorkspace: {
        ws_1: ['art_1', 'art_2', 'art_3', 'art_4'],
      },
      artifactsById: {
        art_1: a1,
        art_2: a2,
        art_3: a3,
        art_4: a4,
      },
      artifactContentById: {
        art_1: '# First\n\nFirst body',
        art_2: '# Second\n\n```ts\nconst veryLongLine = "abcdefghijklmnopqrstuvwxyz";\n```',
        art_3: '# Third\n\nThird body',
        art_4: '# Fourth\n\nFourth body',
      },
      sessionsById: {},
    });
  });

  it('keeps header stationary outside the scroll-snap carousel track and isolates code-block overscroll', () => {
    const html = renderToStaticMarkup(
      <MobileArtifactPreviewScreen
        workspaceId="ws_1"
        artifactId="art_2"
        onBack={vi.fn()}
        onSelectArtifact={vi.fn()}
        onJumpSession={vi.fn()}
      />,
    );

    const headerIdx = html.indexOf('<header');
    const trackIdx = html.indexOf('data-artifact-carousel-track="true"');
    expect(headerIdx).toBeGreaterThan(-1);
    expect(html).toContain('data-artifact-carousel-track="true"');
    expect(trackIdx).toBeGreaterThan(headerIdx);

    const trackTag = html.slice(trackIdx, html.indexOf('>', trackIdx) + 1);
    expect(trackTag).toContain('overflow-x-auto');
    expect(trackTag).toContain('overscroll-x-contain');
    expect(trackTag).toContain('[scroll-snap-type:x_mandatory]');
    expect(trackTag).toContain('touch-manipulation');

    // Windowed mounting: active art_2 mounts art_1, art_2, art_3, omits distant art_4 body
    expect(html).toContain('data-item-id="art:art_1"');
    expect(html).toContain('data-item-id="art:art_2"');
    expect(html).toContain('data-item-id="art:art_3"');
    expect(html).not.toContain('data-item-id="art:art_4"');
    expect(html).toContain('data-artifact-slide-id="art_4"');

    // Markdown body wrapper blocks outer horizontal overflow, code block contains its own x-overscroll
    expect(html).toContain('overflow-x-hidden overflow-y-auto overscroll-y-contain p-4');
    expect(html).not.toContain('overflow-x-auto overflow-y-auto overscroll-y-contain p-4');
    expect(html).toContain('overflow-x-auto overscroll-x-contain');
  });

  it('mounts only the active HTML slide iframe and keeps adjacent HTML slides as placeholders', () => {
    const html1 = makeArtifact({
      id: 'art_html_1',
      kind: 'html',
      mimeType: 'text/html; charset=utf-8',
      title: 'journey.html',
      sizeBytes: 1_744_371,
      previewUrl: '/preview/artifacts/tok1/art_html_1/ver_1/journey.html',
      updatedAt: 2000,
    });
    const html2 = makeArtifact({
      id: 'art_html_2',
      kind: 'html',
      mimeType: 'text/html; charset=utf-8',
      title: 'demo.html',
      sizeBytes: 157_389,
      previewUrl: '/preview/artifacts/tok2/art_html_2/ver_1/demo.html',
      updatedAt: 1000,
    });

    useWorkbenchStore.setState({
      artifactIdsByWorkspace: { ws_1: ['art_html_1', 'art_html_2'] },
      artifactsById: { art_html_1: html1, art_html_2: html2 },
      artifactContentById: {},
      sessionsById: {},
    });

    const html = renderToStaticMarkup(
      <MobileArtifactPreviewScreen
        workspaceId="ws_1"
        artifactId="art_html_1"
        onBack={vi.fn()}
        onSelectArtifact={vi.fn()}
        onJumpSession={vi.fn()}
      />,
    );

    expect(html.match(/<iframe/g)).toHaveLength(1);
    expect(html).toContain('src="/preview/artifacts/tok1/art_html_1/ver_1/journey.html"');
    expect(html).toContain('data-html-slide-placeholder="art_html_2"');
    expect(html).not.toContain('src="/preview/artifacts/tok2/art_html_2/ver_1/demo.html"');
  });
});
