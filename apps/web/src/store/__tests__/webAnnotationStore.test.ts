import { describe, expect, it, vi } from 'vitest';
import type { WebAnnotationSource, WebElementAnchor } from '@izzy/shared';
import {
  reduceAddWebAnnotationComment,
  reduceDeleteWebAnnotationComment,
  reduceRemoveGroups,
} from '../webAnnotationStoreSlice';

const htmlSource: WebAnnotationSource = {
  kind: 'artifact_html',
  sourceKey: 'artifact:art_1',
  artifactId: 'art_1',
  title: 'landing.html',
};

const browserSource: WebAnnotationSource = {
  kind: 'browser',
  sourceKey: 'browser:ws_1',
  url: 'http://localhost:3000',
  title: 'Local',
};

const anchorA: WebElementAnchor = {
  elementKey: 'el_a',
  selector: '#cta',
  tagName: 'button',
  textExcerpt: 'Start',
  htmlSnippet: '<button id="cta">Start</button>',
  rect: { x: 10, y: 20, width: 100, height: 40 },
  viewport: { width: 1280, height: 800 },
  pinAnchorRatio: { rx: 0.5, ry: 0.5 },
};

describe('webAnnotationStoreSlice reducers', () => {
  it('increments comment count on same elementKey and preserves first screenshot', () => {
    const shot1 = { blob: new Blob(['1']), objectUrl: 'blob:shot1', width: 200, height: 100 };
    const shot2 = { blob: new Blob(['2']), objectUrl: 'blob:shot2', width: 200, height: 100 };

    const first = reduceAddWebAnnotationComment(
      {},
      {
        workspaceKey: 'ws_1',
        source: htmlSource,
        anchor: anchorA,
        commentText: 'First note',
        screenshot: shot1,
        now: 1000,
      },
    );
    expect(first.group.comments).toHaveLength(1);
    expect(first.unusedScreenshot).toBeUndefined();

    const second = reduceAddWebAnnotationComment(first.nextMap, {
      workspaceKey: 'ws_1',
      source: htmlSource,
      anchor: anchorA,
      commentText: 'Second note',
      screenshot: shot2,
      now: 2000,
    });
    expect(second.group.comments).toHaveLength(2);
    expect(second.group.screenshot?.objectUrl).toBe('blob:shot1');
    expect(second.unusedScreenshot?.objectUrl).toBe('blob:shot2');
  });

  it('removes group and returns screenshot for revocation when last comment is deleted', () => {
    const shot = { blob: new Blob(['1']), objectUrl: 'blob:shot1', width: 200, height: 100 };
    const first = reduceAddWebAnnotationComment(
      {},
      {
        workspaceKey: 'ws_1',
        source: htmlSource,
        anchor: anchorA,
        commentText: 'Only note',
        screenshot: shot,
      },
    );
    const commentId = first.group.comments[0]!.id;
    const deleted = reduceDeleteWebAnnotationComment(
      first.nextMap,
      'ws_1',
      first.group.id,
      commentId,
    );
    expect(deleted.nextMap.ws_1).toBeUndefined();
    expect(deleted.removedScreenshots).toEqual([shot]);
  });

  it('clears only targeted source or submitted group IDs without losing concurrent annotations', () => {
    const s1 = reduceAddWebAnnotationComment(
      {},
      {
        workspaceKey: 'ws_1',
        source: htmlSource,
        anchor: anchorA,
        commentText: 'HTML note',
      },
    );
    const s2 = reduceAddWebAnnotationComment(s1.nextMap, {
      workspaceKey: 'ws_1',
      source: browserSource,
      anchor: { ...anchorA, elementKey: 'el_b' },
      commentText: 'Browser note',
    });

    const clearedHtml = reduceRemoveGroups(
      s2.nextMap,
      'ws_1',
      (g) => g.source.sourceKey === htmlSource.sourceKey,
    );
    expect(clearedHtml.nextMap.ws_1).toHaveLength(1);
    expect(clearedHtml.nextMap.ws_1?.[0]?.source.kind).toBe('browser');

    const consumed = reduceRemoveGroups(s2.nextMap, 'ws_1', (g) => g.id === s1.group.id);
    expect(consumed.nextMap.ws_1).toHaveLength(1);
    expect(consumed.nextMap.ws_1?.[0]?.id).toBe(s2.group.id);
    vi.restoreAllMocks();
  });
});
