import type { ArtifactMeta } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  buildWorkspaceArtifactIndex,
  collectInlineMediaArtifactIds,
} from '../useWorkspaceMediaAdapter';

const ART_WS_IMG: ArtifactMeta = {
  id: 'art_ws_img',
  workspaceId: 'ws_1',
  sessionId: 'ses_1',
  kind: 'image',
  title: 'Home Screen',
  sourcePath: 'shots/home.png',
  mimeType: 'image/png',
  sizeBytes: 1200,
  rawUrl: '/api/artifacts/art_ws_img/versions/av_1/raw',
  latestVersionId: 'av_1',
  createdAt: 100,
  updatedAt: 100,
};

const ART_TMP_IMG: ArtifactMeta = {
  id: 'art_tmp_img',
  workspaceId: 'ws_1',
  sessionId: 'ses_1',
  kind: 'image',
  title: 'Temp Banner',
  sourcePath: '/private/tmp/izzy-shots/banner.png',
  mimeType: 'image/png',
  sizeBytes: 3400,
  rawUrl: '/api/artifacts/art_tmp_img/raw',
  createdAt: 200,
  updatedAt: 200,
};

describe('buildWorkspaceArtifactIndex', () => {
  it('indexes workspace relative, absolute, /tmp aliases, versioned and legacy rawUrl, and targetAliases in O(1)', () => {
    const aliases = new Map([['file:///custom/alias.png', 'art_tmp_img']]);
    const index = buildWorkspaceArtifactIndex(
      [ART_WS_IMG, ART_TMP_IMG],
      '/Users/dev/.izzy/worktrees/ws_1',
      aliases,
    );

    expect(index.get('shots/home.png')?.id).toBe('art_ws_img');
    expect(index.get('/Users/dev/.izzy/worktrees/ws_1/shots/home.png')?.id).toBe('art_ws_img');
    expect(index.get('/api/artifacts/art_ws_img/versions/av_1/raw')?.id).toBe('art_ws_img');
    expect(index.get('/api/artifacts/art_ws_img/raw')?.id).toBe('art_ws_img');
    expect(index.get('/private/tmp/izzy-shots/banner.png')?.id).toBe('art_tmp_img');
    expect(index.get('/tmp/izzy-shots/banner.png')?.id).toBe('art_tmp_img');
    expect(index.get('file:///custom/alias.png')?.id).toBe('art_tmp_img');
    expect(index.get('/custom/alias.png')?.id).toBe('art_tmp_img');
  });
});

describe('collectInlineMediaArtifactIds', () => {
  it('collects only ready artifact IDs rendered inline inside assistant_text', () => {
    const ids = collectInlineMediaArtifactIds(
      [
        'Look at ![Home](shots/home.png) and [Banner](file:///tmp/izzy-shots/banner.png)',
        'Ignoring `[Ignored](file:///tmp/ignored.png)` and [Missing](file:///tmp/missing.png)',
      ],
      {
        resolveMedia(rawTarget) {
          if (rawTarget === 'shots/home.png') {
            return {
              kind: 'image',
              title: 'Home',
              artifactId: 'art_ws_img',
              status: 'ready',
              url: 'u1',
            };
          }
          if (rawTarget === 'file:///tmp/izzy-shots/banner.png') {
            return {
              kind: 'image',
              title: 'Banner',
              artifactId: 'art_tmp_img',
              status: 'ready',
              url: 'u2',
            };
          }
          return { kind: 'image', title: 'Missing', status: 'resolving' };
        },
      },
    );

    expect([...ids]).toEqual(['art_ws_img', 'art_tmp_img']);
  });
});
