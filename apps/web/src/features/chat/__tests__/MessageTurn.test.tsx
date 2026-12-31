import { renderToStaticMarkup } from 'react-dom/server';
import type { Turn } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import { TooltipProvider } from '@/components/ui/tooltip';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MessageTurn } from '../MessageTurn';

function makeTurn(overrides: Partial<Turn> = {}): Turn {
  return {
    id: 'trn_1',
    sessionId: 'ses_1',
    seq: 1,
    userText: '帮我实现复制按钮',
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status: 'completed',
    items: [{ id: 'a1', seq: 1, type: 'assistant_text', text: '已经完成实现。' }],
    createdAt: 1_000,
    completedAt: 181_000,
    ...overrides,
  };
}

describe('MessageTurn', () => {
  afterEach(() => {
    useWorkbenchStore.setState({
      pendingUserInputsBySession: {},
      sessionsById: {},
      artifactsById: {},
      artifactIdsByWorkspace: {},
      turnArtifactVersionsByTurn: {},
    });
  });

  it('omits top model label and renders completed toolbar in copy, duration, diff order', () => {
    const html = renderToStaticMarkup(
      <MessageTurn turn={makeTurn()} diffStat={{ additions: 12, deletions: 3 }} />,
    );

    expect(html).not.toContain('gpt-6.3-astra');
    expect(html).toContain('data-turn-agent-body="trn_1"');
    expect(html).toContain('data-user-message-actions="true"');
    expect(html).toContain('aria-label="复制用户消息"');
    expect(html).toContain('data-agent-message-toolbar="true"');
    expect(html).toContain('role="toolbar"');

    const copyIdx = html.indexOf('aria-label="复制回复"');
    const durationIdx = html.indexOf('工作了 3m');
    const diffIdx = html.indexOf('data-testid="worktree-diff-badge"');
    expect(copyIdx).toBeGreaterThan(-1);
    expect(durationIdx).toBeGreaterThan(copyIdx);
    expect(diffIdx).toBeGreaterThan(durationIdx);
  });

  it('renders running toolbar in orb, live duration, diff order without copy or browser orb attr', () => {
    const html = renderToStaticMarkup(
      <MessageTurn
        turn={makeTurn({ status: 'running', completedAt: undefined })}
        diffStat={{ additions: 5, deletions: 1 }}
      />,
    );

    expect(html).not.toContain('gpt-6.3-astra');
    expect(html).toContain('data-turn-agent-body="trn_1"');
    expect(html).toContain('data-user-message-actions="true"');
    expect(html).toContain('data-agent-message-toolbar="true"');
    expect(html).not.toContain('aria-label="复制回复"');
    expect(html).not.toContain('data-browser-running-orb');

    const orbIdx = html.indexOf('data-agent-running-orb=""');
    const durationIdx = html.indexOf('已工作 ');
    const diffIdx = html.indexOf('data-testid="worktree-diff-badge"');
    expect(orbIdx).toBeGreaterThan(-1);
    expect(durationIdx).toBeGreaterThan(orbIdx);
    expect(diffIdx).toBeGreaterThan(durationIdx);
  });

  it('renders waiting dot in place of the running orb when awaiting user input', () => {
    useWorkbenchStore.setState({
      pendingUserInputsBySession: {
        ses_1: {
          requestId: 'req_1',
          sessionId: 'ses_1',
          turnId: 'trn_1',
          provider: 'codex',
          origin: 'codex_request_user_input',
          questions: [
            {
              id: 'q1',
              question: '请选择方案',
              kind: 'single_select',
              required: true,
              allowCustomInput: true,
              options: [{ id: 'a', label: '方案 A' }],
            },
          ],
          createdAt: 1_000,
        },
      },
    });

    const html = renderToStaticMarkup(
      <MessageTurn turn={makeTurn({ status: 'running', completedAt: undefined })} />,
    );

    expect(html).toContain('aria-label="等待回答"');
    expect(html).not.toContain('data-agent-running-orb=""');
  });

  it('renders interrupted status inside the bottom toolbar', () => {
    const html = renderToStaticMarkup(
      <MessageTurn turn={makeTurn({ status: 'interrupted', completedAt: 61_000 })} />,
    );

    const toolbarStart = html.indexOf('data-agent-message-toolbar="true"');
    const interruptedIdx = html.indexOf('已中断');
    expect(toolbarStart).toBeGreaterThan(-1);
    expect(interruptedIdx).toBeGreaterThan(toolbarStart);
  });

  it('renders mid-turn user_steer messages identically to normal user bubbles', () => {
    const html = renderToStaticMarkup(
      <MessageTurn
        turn={makeTurn({
          items: [
            { id: 's1', seq: 1, type: 'user_steer', text: '补充一下边界情况', attachments: [] },
            { id: 'a1', seq: 2, type: 'assistant_text', text: '好的，已补充。' },
          ],
        })}
      />,
    );

    const userActionMatches = html.match(/data-user-message-actions="true"/g) ?? [];
    expect(userActionMatches).toHaveLength(2);
    expect(html).not.toContain('lucide-corner-down-right');
    expect(html).not.toContain('shadow-xs');
    expect(html).not.toContain('text-[13px]');
    expect(html.match(/text-\[13\.5px\]/g) ?? []).toHaveLength(2);
    expect(html.match(/shadow-card/g) ?? []).toHaveLength(2);
  });

  it('renders distinct pinned snapshot URLs for two turns referencing the same filename', () => {
    const v1 = {
      id: 'av_1',
      artifactId: 'art_same',
      versionNum: 1,
      mimeType: 'image/png',
      sizeBytes: 1000,
      rawUrl: '/api/artifacts/art_same/versions/av_1/raw',
      createdAt: 1_000,
    };
    const v2 = {
      id: 'av_2',
      artifactId: 'art_same',
      versionNum: 2,
      mimeType: 'image/png',
      sizeBytes: 2048,
      rawUrl: '/api/artifacts/art_same/versions/av_2/raw',
      createdAt: 2_000,
    };
    useWorkbenchStore.setState({
      sessionsById: {
        ses_1: {
          id: 'ses_1',
          workspaceId: 'ws_1',
          kind: 'primary',
          title: 'Test',
          provider: 'codex',
          providerLocked: true,
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'default',
          status: 'idle',
          turnCount: 2,
          openedAt: 1_000,
          createdAt: 1_000,
          updatedAt: 2_000,
        },
      },
      artifactsById: {
        art_same: {
          id: 'art_same',
          workspaceId: 'ws_1',
          sessionId: 'ses_1',
          kind: 'image',
          title: 'notice.png',
          sourcePath: 'notice.png',
          mimeType: 'image/png',
          sizeBytes: 2048,
          rawUrl: v2.rawUrl,
          latestVersionId: v2.id,
          createdAt: 1_000,
          updatedAt: 2_000,
        },
      },
      artifactIdsByWorkspace: { ws_1: ['art_same'] },
      turnArtifactVersionsByTurn: {
        trn_1: { art_same: v1 },
        trn_2: { art_same: v2 },
      },
    });

    const html1 = renderToStaticMarkup(
      <TooltipProvider>
        <MessageTurn
          turn={makeTurn({
            id: 'trn_1',
            items: [{ id: 'a1', seq: 1, type: 'assistant_text', text: '![Notice](notice.png)' }],
          })}
        />
      </TooltipProvider>,
    );
    const html2 = renderToStaticMarkup(
      <TooltipProvider>
        <MessageTurn
          turn={makeTurn({
            id: 'trn_2',
            seq: 2,
            items: [{ id: 'a2', seq: 1, type: 'assistant_text', text: '![Notice](notice.png)' }],
          })}
        />
      </TooltipProvider>,
    );

    expect(html1).toContain('/api/artifacts/art_same/versions/av_1/raw');
    expect(html1).not.toContain('/api/artifacts/art_same/versions/av_2/raw');
    expect(html2).toContain('/api/artifacts/art_same/versions/av_2/raw');
    expect(html2).not.toContain('/api/artifacts/art_same/versions/av_1/raw');
  });

  it('shows resolving placeholder instead of stale image for a running turn without a binding', () => {
    useWorkbenchStore.setState({
      sessionsById: {
        ses_1: {
          id: 'ses_1',
          workspaceId: 'ws_1',
          kind: 'primary',
          title: 'Test',
          provider: 'codex',
          providerLocked: true,
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'default',
          status: 'running',
          turnCount: 2,
          openedAt: 1_000,
          createdAt: 1_000,
          updatedAt: 2_000,
        },
      },
      artifactsById: {
        art_same: {
          id: 'art_same',
          workspaceId: 'ws_1',
          sessionId: 'ses_1',
          kind: 'image',
          title: 'notice.png',
          sourcePath: 'notice.png',
          mimeType: 'image/png',
          sizeBytes: 1000,
          rawUrl: '/api/artifacts/art_same/versions/av_1/raw',
          latestVersionId: 'av_1',
          createdAt: 1_000,
          updatedAt: 1_000,
        },
      },
      artifactIdsByWorkspace: { ws_1: ['art_same'] },
      turnArtifactVersionsByTurn: {},
    });

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <MessageTurn
          turn={makeTurn({
            id: 'trn_running',
            seq: 2,
            status: 'running',
            completedAt: undefined,
            items: [{ id: 'a2', seq: 1, type: 'assistant_text', text: '![Notice](notice.png)' }],
          })}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('加载中...');
    expect(html).not.toContain('/api/artifacts/art_same/versions/av_1/raw');
  });

  it('renders lazy collapsed trace disclosure headlines matching summary metadata', () => {
    const onlyTraceHtml = renderToStaticMarkup(
      <MessageTurn
        turn={makeTurn({
          collapsedTrace: {
            stepCount: 4,
            toolCallCount: 4,
            reasoningCount: 1,
            userInputCount: 0,
            intermediateAssistantCount: 0,
            hasError: true,
            onlyTrace: true,
          },
        })}
      />,
    );
    expect(onlyTraceHtml).toContain('4 步执行');
    expect(onlyTraceHtml).not.toContain('执行过程 ·');

    const mixedProcessHtml = renderToStaticMarkup(
      <MessageTurn
        turn={makeTurn({
          collapsedTrace: {
            stepCount: 6,
            toolCallCount: 5,
            reasoningCount: 2,
            userInputCount: 1,
            intermediateAssistantCount: 2,
            hasError: false,
            onlyTrace: false,
          },
        })}
      />,
    );
    expect(mixedProcessHtml).toContain('执行过程 · 6 步');
  });

  it('keeps live and deleted session_ref items visible in completed turns without collapsing', () => {
    useWorkbenchStore.setState({
      sessionsById: {
        ses_live: {
          id: 'ses_live',
          workspaceId: 'ws_1',
          kind: 'primary',
          title: 'Target Session',
          provider: 'codex',
          providerLocked: true,
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'default',
          status: 'running',
          turnCount: 1,
          openedAt: 1_000,
          createdAt: 1_000,
          updatedAt: 2_000,
        },
      },
    });

    const html = renderToStaticMarkup(
      <MessageTurn
        turn={makeTurn({
          items: [
            {
              id: 'tc1',
              seq: 1,
              type: 'tool_call',
              tool: { id: 't1', name: 'send_to_session', summary: 'notify', status: 'done' },
            },
            { id: 'sr1', seq: 2, type: 'session_ref', sessionId: 'ses_live' },
            { id: 'sr2', seq: 3, type: 'session_ref', sessionId: 'ses_gone' },
            { id: 'a1', seq: 4, type: 'assistant_text', text: '已通知目标会话。' },
          ],
        })}
      />,
    );

    expect(html).toContain('data-inline-session-card="ses_live"');
    expect(html).toContain('Target Session');
    expect(html).toContain('data-session-ref-deleted="ses_gone"');
    expect(html).toContain('会话已不存在');
  });
});
