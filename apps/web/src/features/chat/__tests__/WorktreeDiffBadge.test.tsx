import type { Turn, Workspace } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  countCompletedToolCalls,
  getEligibleDiffWorkspaceId,
  WorktreeDiffBadge,
} from '../WorktreeDiffBadge';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  const now = 1_760_000_000_000;
  return {
    id: 'ws_test01',
    directoryId: 'dir_1',
    primarySessionId: 'ses_test01',
    activeSessionId: 'ses_test01',
    title: 'Test Workspace',
    kind: 'git',
    status: 'active',
    sourcePath: '/tmp/repo',
    repoRoot: '/tmp/repo',
    defaultRef: 'main',
    worktreePath: '/tmp/wt/ws_test01',
    worktreeState: 'active',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
    ...overrides,
  };
}

describe('WorktreeDiffBadge', () => {
  it('renders nothing when both additions and deletions are zero', () => {
    expect(renderToStaticMarkup(<WorktreeDiffBadge additions={0} deletions={0} />)).toBe('');
  });

  it('renders green additions and red deletions using semantic design tokens', () => {
    const html = renderToStaticMarkup(<WorktreeDiffBadge additions={12} deletions={3} />);
    expect(html).toContain('data-testid="worktree-diff-badge"');
    expect(html).toContain('aria-label="+12 -3"');
    expect(html).toContain('text-success');
    expect(html).toContain('+12');
    expect(html).toContain('text-destructive');
    expect(html).toContain('-3');
  });

  it('renders when only additions or only deletions are non-zero', () => {
    const addOnly = renderToStaticMarkup(<WorktreeDiffBadge additions={5} deletions={0} />);
    expect(addOnly).toContain('+5');
    expect(addOnly).toContain('-0');

    const delOnly = renderToStaticMarkup(<WorktreeDiffBadge additions={0} deletions={4} />);
    expect(delOnly).toContain('+0');
    expect(delOnly).toContain('-4');
  });

  it('omits forced top margin by default and accepts custom className', () => {
    const defaultHtml = renderToStaticMarkup(<WorktreeDiffBadge additions={2} deletions={1} />);
    expect(defaultHtml).not.toContain('mt-2');

    const customHtml = renderToStaticMarkup(
      <WorktreeDiffBadge additions={2} deletions={1} className="ml-auto" />,
    );
    expect(customHtml).toContain('ml-auto');
  });
});

describe('countCompletedToolCalls', () => {
  it('counts only non-running tool_call items', () => {
    expect(countCompletedToolCalls(undefined)).toBe(0);

    const turn: Turn = {
      id: 'trn_1',
      sessionId: 'ses_1',
      seq: 1,
      userText: 'hi',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
      status: 'running',
      items: [
        { id: 'r1', seq: 1, type: 'reasoning', text: 'thinking' },
        { id: 'a1', seq: 2, type: 'assistant_text', text: 'working' },
        {
          id: 't1',
          seq: 3,
          type: 'tool_call',
          tool: { id: 'c1', name: 'edit', summary: 'edit', status: 'running' },
        },
        {
          id: 't2',
          seq: 4,
          type: 'tool_call',
          tool: { id: 'c2', name: 'edit', summary: 'edit', status: 'done' },
        },
        {
          id: 't3',
          seq: 5,
          type: 'tool_call',
          tool: { id: 'c3', name: 'bash', summary: 'run', status: 'error' },
        },
      ],
      createdAt: 1_000,
    };

    expect(countCompletedToolCalls(turn)).toBe(2);
    expect(
      countCompletedToolCalls({
        ...turn,
        items: turn.items.slice(0, 3),
      }),
    ).toBe(0);
  });
});

describe('getEligibleDiffWorkspaceId', () => {
  it('returns workspace id only for active git workspaces with an active worktree', () => {
    expect(getEligibleDiffWorkspaceId(undefined)).toBeNull();
    expect(getEligibleDiffWorkspaceId(makeWorkspace())).toBe('ws_test01');
    expect(getEligibleDiffWorkspaceId(makeWorkspace({ kind: 'dir' }))).toBeNull();
    expect(getEligibleDiffWorkspaceId(makeWorkspace({ kind: 'scratch' }))).toBeNull();
    expect(getEligibleDiffWorkspaceId(makeWorkspace({ status: 'archived' }))).toBeNull();
    expect(getEligibleDiffWorkspaceId(makeWorkspace({ worktreeState: 'none' }))).toBeNull();
    expect(getEligibleDiffWorkspaceId(makeWorkspace({ worktreeState: 'evicted' }))).toBeNull();
    expect(getEligibleDiffWorkspaceId(makeWorkspace({ worktreeState: 'cleaned' }))).toBeNull();
  });
});
