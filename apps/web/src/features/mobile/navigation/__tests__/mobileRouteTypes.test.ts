import { describe, expect, it } from 'vitest';
import {
  buildMobileRouteQuery,
  getMobileStackKey,
  getMobileStackLayerKey,
  parseInitialMobileTab,
  parseMobileDeepLink,
} from '../mobileRouteTypes';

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
      buildMobileRouteQuery({
        tab: 'workspaces',
        stack: [{ kind: 'workflow_run', workspaceId: 'ws_1', runId: 'wf_2' }],
      }),
    ).toBe('/?ws=ws_1&wf=wf_2');
    expect(
      buildMobileRouteQuery({
        tab: 'workspaces',
        stack: [{ kind: 'butler' }],
      }),
    ).toBe('/?view=butler');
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
});
