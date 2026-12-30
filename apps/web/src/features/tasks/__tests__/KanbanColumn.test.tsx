import { renderToStaticMarkup } from 'react-dom/server';
import type { Task } from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';
import { KanbanColumn, resolveKanbanDragVisuals } from '../KanbanColumn';
import { TaskCard } from '../TaskCard';

function makeTask(id: string, status: Task['status']): Task {
  return {
    id,
    title: `Task ${id}`,
    description: '',
    status,
    priority: 'none',
    dueDate: null,
    workspaceIds: [],
    sortOrder: 1000,
    createdAt: 100,
    updatedAt: 100,
    archivedAt: null,
  };
}

describe('resolveKanbanDragVisuals', () => {
  const reviewTasks = [
    makeTask('t1', 'review'),
    makeTask('t2', 'review'),
    makeTask('t3', 'review'),
  ];
  const doneTasks = [makeTask('d1', 'done'), makeTask('d2', 'done')];

  it('highlights empty columns without showing an insertion line', () => {
    expect(
      resolveKanbanDragVisuals({
        status: 'review',
        tasks: [],
        draggingTaskId: 'other',
        isDraggingOver: true,
        dragOverIndex: 0,
      }),
    ).toEqual({
      showDropHighlight: true,
      effectiveDropIndex: null,
    });
  });

  it('highlights non-empty non-done columns and preserves insertion index for cross-column drags', () => {
    expect(
      resolveKanbanDragVisuals({
        status: 'review',
        tasks: reviewTasks,
        draggingTaskId: 'other',
        isDraggingOver: true,
        dragOverIndex: 1,
      }),
    ).toEqual({
      showDropHighlight: true,
      effectiveDropIndex: 1,
    });
  });

  it('suppresses column highlight on same-column reorder while showing valid insertion line', () => {
    expect(
      resolveKanbanDragVisuals({
        status: 'review',
        tasks: reviewTasks,
        draggingTaskId: 't1',
        isDraggingOver: true,
        dragOverIndex: 2,
      }),
    ).toEqual({
      showDropHighlight: false,
      effectiveDropIndex: 2,
    });
  });

  it('hides insertion line for same-column no-op drop slots', () => {
    expect(
      resolveKanbanDragVisuals({
        status: 'review',
        tasks: reviewTasks,
        draggingTaskId: 't2',
        isDraggingOver: true,
        dragOverIndex: 1,
      }),
    ).toEqual({
      showDropHighlight: false,
      effectiveDropIndex: null,
    });
    expect(
      resolveKanbanDragVisuals({
        status: 'review',
        tasks: reviewTasks,
        draggingTaskId: 't2',
        isDraggingOver: true,
        dragOverIndex: 2,
      }),
    ).toEqual({
      showDropHighlight: false,
      effectiveDropIndex: null,
    });
  });

  it('highlights done column for cross-column drag without showing an insertion line', () => {
    expect(
      resolveKanbanDragVisuals({
        status: 'done',
        tasks: doneTasks,
        draggingTaskId: 'other',
        isDraggingOver: true,
        dragOverIndex: 0,
      }),
    ).toEqual({
      showDropHighlight: true,
      effectiveDropIndex: null,
    });
  });

  it('suppresses highlight and insertion line when dragging within done column', () => {
    expect(
      resolveKanbanDragVisuals({
        status: 'done',
        tasks: doneTasks,
        draggingTaskId: 'd1',
        isDraggingOver: true,
        dragOverIndex: 2,
      }),
    ).toEqual({
      showDropHighlight: false,
      effectiveDropIndex: null,
    });
  });

  it('highlights and preserves insertion line for synthetic drags without draggingTaskId', () => {
    expect(
      resolveKanbanDragVisuals({
        status: 'review',
        tasks: reviewTasks,
        draggingTaskId: null,
        isDraggingOver: true,
        dragOverIndex: 1,
      }),
    ).toEqual({
      showDropHighlight: true,
      effectiveDropIndex: 1,
    });
  });
});

describe('KanbanColumn and TaskCard drag rendering', () => {
  it('renders soft rounded padded column container without wireframe ring', () => {
    const html = renderToStaticMarkup(
      <KanbanColumn
        status="review"
        tasks={[makeTask('t1', 'review')]}
        workspacesById={{}}
        activeTaskId={null}
        todayIso="2026-12-22"
        onCreateInColumn={vi.fn()}
        onOpenTask={vi.fn()}
        onJumpWorkspace={vi.fn()}
        onMoveTask={vi.fn()}
      />,
    );

    expect(html).toContain('rounded-2xl');
    expect(html).toContain('p-2');
    expect(html).toContain('border-transparent');
    expect(html).not.toContain('ring-primary/35');
  });

  it('renders dragged TaskCard with dimmed opacity and data-dragging attribute', () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={makeTask('t1', 'review')}
        workspacesById={{}}
        dragging
        todayIso="2026-12-22"
        onOpen={vi.fn()}
        onJumpWorkspace={vi.fn()}
      />,
    );

    expect(html).toContain('opacity-45');
    expect(html).toContain('data-dragging="true"');
  });
});
