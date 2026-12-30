import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TASK_STATUS_ORDER } from '@izzy/shared';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ArchivedTasksView } from './ArchivedTasksView';
import { KanbanColumn } from './KanbanColumn';
import { selectArchivedTasks, selectBoardColumns } from './taskSelectors';
import { todayIsoLocal } from './taskVisuals';

export function TasksBoardView() {
  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const taskOrder = useWorkbenchStore((s) => s.taskOrder);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const taskDirectoryFilter = useWorkbenchStore((s) => s.taskDirectoryFilter);
  const taskSearchQuery = useWorkbenchStore((s) => s.taskSearchQuery);
  const showArchivedTasks = useWorkbenchStore((s) => s.showArchivedTasks);
  const activeTaskId = useWorkbenchStore((s) => s.activeTaskId);
  const createTask = useWorkbenchStore((s) => s.createTask);
  const openTaskDrawer = useWorkbenchStore((s) => s.openTaskDrawer);
  const moveTask = useWorkbenchStore((s) => s.moveTask);
  const unarchiveTask = useWorkbenchStore((s) => s.unarchiveTask);
  const requestDeleteTask = useWorkbenchStore((s) => s.requestDeleteTask);
  const archiveCompletedTasks = useWorkbenchStore((s) => s.archiveCompletedTasks);
  const jumpToWorkspaceFromTask = useWorkbenchStore((s) => s.jumpToWorkspaceFromTask);

  const filterOpts = useMemo(
    () => ({
      directoryFilter: taskDirectoryFilter,
      searchQuery: taskSearchQuery,
      workspacesById,
    }),
    [taskDirectoryFilter, taskSearchQuery, workspacesById],
  );

  const columns = useMemo(
    () => selectBoardColumns(tasksById, taskOrder, filterOpts),
    [tasksById, taskOrder, filterOpts],
  );

  const archivedTasks = useMemo(
    () => (showArchivedTasks ? selectArchivedTasks(tasksById, taskOrder, filterOpts) : []),
    [showArchivedTasks, tasksById, taskOrder, filterOpts],
  );

  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const dragStartRafRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (dragStartRafRef.current !== null) {
        cancelAnimationFrame(dragStartRafRef.current);
      }
    },
    [],
  );

  const handleTaskDragStart = useCallback((taskId: string) => {
    if (dragStartRafRef.current !== null) {
      cancelAnimationFrame(dragStartRafRef.current);
    }
    dragStartRafRef.current = requestAnimationFrame(() => {
      dragStartRafRef.current = null;
      setDraggingTaskId(taskId);
    });
  }, []);

  const handleTaskDragEnd = useCallback(() => {
    if (dragStartRafRef.current !== null) {
      cancelAnimationFrame(dragStartRafRef.current);
      dragStartRafRef.current = null;
    }
    setDraggingTaskId(null);
  }, []);

  const todayIso = todayIsoLocal();

  if (showArchivedTasks) {
    return (
      <ArchivedTasksView
        tasks={archivedTasks}
        workspacesById={workspacesById}
        onOpenTask={openTaskDrawer}
        onUnarchiveTask={(id) => void unarchiveTask(id)}
        onRequestDeleteTask={requestDeleteTask}
        onJumpWorkspace={(wsId) => void jumpToWorkspaceFromTask(wsId)}
      />
    );
  }

  return (
    <div
      data-tasks-board
      className="@container/board min-h-0 flex-1 overflow-x-hidden overflow-y-auto @min-[860px]/board:overflow-hidden"
    >
      <div className="grid grid-cols-1 gap-2 p-2 @min-[520px]/board:grid-cols-2 @min-[860px]/board:h-full @min-[860px]/board:grid-cols-4">
        {TASK_STATUS_ORDER.map((status) => (
          <KanbanColumn
            key={status}
            status={status}
            tasks={columns[status]}
            workspacesById={workspacesById}
            activeTaskId={activeTaskId}
            draggingTaskId={draggingTaskId}
            todayIso={todayIso}
            onCreateInColumn={(colStatus) =>
              void createTask({ status: colStatus }, { openDrawer: true })
            }
            onArchiveCompleted={status === 'done' ? () => void archiveCompletedTasks() : undefined}
            onOpenTask={openTaskDrawer}
            onJumpWorkspace={(wsId) => void jumpToWorkspaceFromTask(wsId)}
            onMoveTask={(taskId, targetStatus, targetIndex) => {
              handleTaskDragEnd();
              void moveTask(taskId, targetStatus, targetIndex);
            }}
            onDragTaskStart={handleTaskDragStart}
            onDragTaskEnd={handleTaskDragEnd}
          />
        ))}
      </div>
    </div>
  );
}
