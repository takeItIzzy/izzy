import { describe, expect, it } from 'vitest';
import type { LocalFilePreviewDescriptor } from '@izzy/shared';
import {
  buildMobileRouteQuery,
  getMobileStackKey,
  getMobileStackLayerKey,
  parseInitialMobileTab,
  parseMobileDeepLink,
} from '../mobileRouteTypes';

const LOCAL_PREVIEW: LocalFilePreviewDescriptor = {
  kind: 'markdown',
  title: 'secret-notes.md',
  filePath: '/Users/dev/secret/path.md',
  mimeType: 'text/markdown; charset=utf-8',
  sizeBytes: 512,
  rawUrl: '/api/local-preview/lp_grant_tok/raw',
  contentUrl: '/api/local-preview/lp_grant_tok/content',
};

describe('mobileRouteTypes', () => {
  it('builds single-segment query URLs compatible with base ./', () => {
    expect(buildMobileRouteQuery({ tab: 'workspaces', stack: [] })).toBe('/');
    expect(buildMobileRouteQuery({ tab: 'tasks', stack: [] })).toBe('/?tab=tasks');
    expect(
      buildMobileRouteQuery({
        tab: 'workspaces',
        stack: [{ kind: 'workspace', workspaceId: 'ws_1' }],
      }),
    ).toBe('/?ws=ws_1');
    expect(
      buildMobileRouteQuery(
        {
          tab: 'workspaces',
          stack: [{ kind: 'workspace', workspaceId: 'ws_1' }],
        },
        'wf_2',
      ),
    ).toBe('/?ws=ws_1&wf=wf_2');
    expect(
      buildMobileRouteQuery(
        {
          tab: 'workspaces',
          stack: [{ kind: 'workspace', workspaceId: 'ws_1' }],
        },
        null,
      ),
    ).toBe('/?ws=ws_1');
    expect(
      buildMobileRouteQuery(
        {
          tab: 'workspaces',
          stack: [{ kind: 'butler' }],
        },
        'wf_ignored',
      ),
    ).toBe('/?view=butler');
    expect(
      buildMobileRouteQuery(
        {
          tab: 'workspaces',
          stack: [{ kind: 'artifacts', workspaceId: 'ws_1' }],
        },
        'wf_ignored',
      ),
    ).toBe('/?ws=ws_1&view=artifacts');
    expect(buildMobileRouteQuery({ tab: 'workspaces', stack: [] }, 'wf_ignored')).toBe('/');
  });

  it('parses deep links and tabs accurately', () => {
    expect(parseMobileDeepLink('?ws=ws_1&ses=ses_2')).toEqual({
      workspaceId: 'ws_1',
      sessionId: 'ses_2',
    });
    expect(parseMobileDeepLink('?ws=ws_1&wf=wf_9')).toEqual({
      workspaceId: 'ws_1',
      workflowRunId: 'wf_9',
    });
    expect(parseMobileDeepLink('?view=butler')).toEqual({
      view: 'butler',
    });
    expect(parseMobileDeepLink('?tab=tasks&task=tsk_1')).toEqual({
      taskId: 'tsk_1',
    });
    expect(parseMobileDeepLink('?ses=only')).toBeNull();
    expect(parseInitialMobileTab('?tab=workflows')).toBe('workflows');
    expect(parseInitialMobileTab('?tab=unknown')).toBe('workspaces');
  });

  it('produces stable stack keys', () => {
    expect(getMobileStackKey({ kind: 'workspace', workspaceId: null })).toBe('ws:draft');
    expect(
      getMobileStackKey({ kind: 'artifact_preview', workspaceId: 'ws_1', artifactId: 'art_3' }),
    ).toBe('artifact:ws_1:art_3');
    expect(getMobileStackKey({ kind: 'butler' })).toBe('butler');
  });

  it('keeps artifact preview layer keys stable per stack slot while varying across slots', () => {
    expect(
      getMobileStackLayerKey(
        { kind: 'artifact_preview', workspaceId: 'ws_1', artifactId: 'art_1' },
        0,
      ),
    ).toBe('artifact-preview-slot-0');
    expect(
      getMobileStackLayerKey(
        { kind: 'artifact_preview', workspaceId: 'ws_1', artifactId: 'art_2' },
        0,
      ),
    ).toBe('artifact-preview-slot-0');
    expect(
      getMobileStackLayerKey(
        { kind: 'artifact_preview', workspaceId: 'ws_1', artifactId: 'art_2' },
        2,
      ),
    ).toBe('artifact-preview-slot-2');
    expect(getMobileStackLayerKey({ kind: 'workspace', workspaceId: 'ws_1' }, 1)).toBe(
      'workspace-slot-1',
    );
    expect(getMobileStackLayerKey({ kind: 'artifacts', workspaceId: 'ws_1' }, 1)).toBe(
      getMobileStackKey({ kind: 'artifacts', workspaceId: 'ws_1' }),
    );
    expect(getMobileStackLayerKey({ kind: 'butler' }, 0)).toBe('butler');
  });

  it('handles local_preview stack key, slot-stable layer key, and strips sensitive path/grant from query', () => {
    const entry = { kind: 'local_preview' as const, workspaceId: 'ws_1', preview: LOCAL_PREVIEW };
    expect(getMobileStackKey(entry)).toBe('local_preview:ws_1:/api/local-preview/lp_grant_tok/raw');
    expect(getMobileStackLayerKey(entry, 1)).toBe('local-preview-slot-1');
    expect(
      getMobileStackLayerKey(
        {
          kind: 'local_preview',
          workspaceId: 'ws_1',
          preview: { ...LOCAL_PREVIEW, rawUrl: '/api/local-preview/lp_other/raw' },
        },
        1,
      ),
    ).toBe('local-preview-slot-1');
    const query = buildMobileRouteQuery({ tab: 'workspaces', stack: [entry] });
    expect(query).toBe('/?ws=ws_1');
    expect(query).not.toContain('secret');
    expect(query).not.toContain('lp_grant_tok');
    expect(query).not.toContain('local_preview');
  });
});
