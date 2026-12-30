import { renderToStaticMarkup } from 'react-dom/server';
import type { Task, TurnItem, Workspace } from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';
import { partitionTurnSegments } from '@/features/chat/turnSegments';
import { InlineTaskCard } from '../InlineTaskCard';
import { TaskCard } from '../TaskCard';

const sampleWorkspace: Workspace = {
  id: 'ws_1',
  directoryId: null,
  primarySessionId: 'ses_1',
  activeSessionId: 'ses_1',
  title: 'Izzy Core',
  kind: 'scratch',
  status: 'active',
  sourcePath: '/tmp/ws_1',
  worktreeState: 'none',
  dirtyFilesCount: 0,
  unreferencedCommits: 0,
  lastUsedAt: 100,
  createdAt: 100,
};

const sampleTask: Task = {
  id: 'tsk_1',
  title: 'Implement Task Card',
  description: '',
  status: 'in_progress',
  priority: 'high',
  dueDate: '2026-12-30',
  workspaceIds: ['ws_1'],
  sortOrder: 1000,
  createdAt: 100,
  updatedAt: 200,
  archivedAt: null,
};

describe('task_ref turn visibility and InlineTaskCard', () => {
  it('keeps task_ref visible in visibleSegments on completed turns', () => {
    const items: TurnItem[] = [
      { id: 'i1', seq: 0, type: 'reasoning', text: 'planning' },
      { id: 'i2', seq: 1, type: 'task_ref', taskId: 'tsk_1', action: 'created' },
      { id: 'i3', seq: 2, type: 'assistant_text', text: 'Done.' },
    ];
    const partitioned = partitionTurnSegments(items, 'completed');
    const visibleTypes = partitioned.visibleSegments.map((s) =>
      s.kind === 'item' ? s.item.type : 'trace',
    );
    expect(visibleTypes).toEqual(['task_ref', 'assistant_text']);
  });

  it('renders shared TaskCard in inline chat mode with status, action pill, priority, and workspace chip', () => {
    const createdHtml = renderToStaticMarkup(
      <TaskCard
        task={sampleTask}
        workspacesById={{ ws_1: sampleWorkspace }}
        inlineAction="created"
        draggable={false}
        todayIso="2026-12-19"
        onOpen={vi.fn()}
        onJumpWorkspace={vi.fn()}
      />,
    );
    expect(createdHtml).toContain('Implement Task Card');
    expect(createdHtml).toContain('进行中');
    expect(createdHtml).toContain('已创建');
    expect(createdHtml).toContain('高');
    expect(createdHtml).toContain('Izzy Core');
    expect(createdHtml).toContain('draggable="false"');

    const updatedHtml = renderToStaticMarkup(
      <TaskCard
        task={sampleTask}
        workspacesById={{ ws_1: sampleWorkspace }}
        inlineAction="updated"
        draggable={false}
        todayIso="2026-12-19"
        onOpen={vi.fn()}
        onJumpWorkspace={vi.fn()}
      />,
    );
    expect(updatedHtml).toContain('已更新');
  });

  it('supports showStatus without inlineAction and merges custom className', () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={sampleTask}
        workspacesById={{ ws_1: sampleWorkspace }}
        showStatus
        draggable={false}
        todayIso="2026-12-19"
        className="w-full max-w-[min(92%,420px)]"
        onOpen={vi.fn()}
        onJumpWorkspace={vi.fn()}
      />,
    );
    expect(html).toContain('进行中');
    expect(html).not.toContain('已创建');
    expect(html).not.toContain('已更新');
    expect(html).toContain('max-w-[min(92%,420px)]');
  });

  it('renders deleted fallback pill when referenced task no longer exists', () => {
    const html = renderToStaticMarkup(<InlineTaskCard taskId="tsk_missing" action="created" />);
    expect(html).toContain('任务已删除');
    expect(html).toContain('data-task-ref-deleted="tsk_missing"');
  });
});
