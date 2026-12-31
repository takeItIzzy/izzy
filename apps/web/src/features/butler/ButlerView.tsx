import { useCallback, useEffect, useRef, useState } from 'react';
import type { ButlerEntityRef } from '@izzy/shared';
import { notifyToast } from '@/components/patterns/notifyToast';
import { ScrollToBottomButton } from '@/components/patterns/ScrollToBottomButton';
import { WorkbenchNavigationOverride } from '@/features/navigation/WorkbenchNavigationContext';
import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ButlerComposer } from './ButlerComposer';
import { ButlerMessageFeed } from './ButlerMessageFeed';

export function ButlerView() {
  const isRunning = useButlerStore((s) => s.isRunning);
  const config = useButlerStore((s) => s.config);
  const hydrate = useButlerStore((s) => s.hydrate);
  const sendMessage = useButlerStore((s) => s.sendMessage);
  const interrupt = useButlerStore((s) => s.interrupt);
  const resolveConfirmation = useButlerStore((s) => s.resolveConfirmation);
  const updateModel = useButlerStore((s) => s.updateModel);
  const openButlerArtifactPreview = useWorkbenchStore((s) => s.openButlerArtifactPreview);

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const scrollToBottomRef = useRef<(b?: ScrollBehavior) => void>(() => {});

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const handleScrollStateChange = useCallback(
    (show: boolean, scrollFn: (b?: ScrollBehavior) => void) => {
      scrollToBottomRef.current = scrollFn;
      setShowScrollBottom((prev) => (prev === show ? prev : show));
    },
    [],
  );

  const handleOpenEntity = useCallback((entity: ButlerEntityRef) => {
    const wb = useWorkbenchStore.getState();
    if (entity.kind === 'workspace') {
      if (wb.workspacesById[entity.id]) {
        void wb.selectWorkspace(entity.id);
      } else {
        notifyToast('info', '该工作区已不存在或已归档');
      }
      return;
    }
    if (entity.kind === 'session') {
      const wsId = entity.workspaceId ?? wb.sessionsById[entity.id]?.workspaceId;
      if (wsId && wb.workspacesById[wsId]) {
        void wb.selectWorkspace(wsId).then(() => wb.selectSessionTab(wsId, entity.id));
      } else {
        notifyToast('info', '该会话已不存在');
      }
      return;
    }
    if (entity.kind === 'task') {
      if (wb.tasksById[entity.id]) {
        wb.openTasksBoard();
        wb.openTaskDrawer(entity.id);
      } else {
        wb.openTasksBoard();
        notifyToast('info', '该任务已不存在或已删除');
      }
      return;
    }
    if (entity.kind === 'workflow_run') {
      const run = wb.workflowRunsById[entity.id];
      const wsId = entity.workspaceId ?? run?.workspaceId;
      if (wsId && wb.workspacesById[wsId] && run) {
        void wb.selectWorkspace(wsId).then(() => wb.selectWorkflowRunTab(wsId, run.id));
      } else {
        notifyToast('info', '该工作流运行已不存在');
      }
      return;
    }
    if (entity.kind === 'artifact') {
      if (wb.artifactsById[entity.id]) {
        wb.openButlerArtifactPreview(entity.id);
      } else {
        notifyToast('info', '该产物已不存在');
      }
      return;
    }
    wb.openWorkflowTemplates();
  }, []);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <WorkbenchNavigationOverride openArtifact={openButlerArtifactPreview}>
            <ButlerMessageFeed
              variant="desktop"
              onQuickPrompt={(prompt) => void sendMessage(prompt)}
              onResolveConfirmation={(id, decision) => void resolveConfirmation(id, decision)}
              onOpenEntity={handleOpenEntity}
              onOpenArtifact={openButlerArtifactPreview}
              onScrollStateChange={handleScrollStateChange}
            />
          </WorkbenchNavigationOverride>

          <ScrollToBottomButton
            visible={showScrollBottom}
            onClick={() => scrollToBottomRef.current('smooth')}
          />
        </div>

        <ButlerComposer
          isRunning={isRunning}
          modelConfig={config}
          onChangeModel={(next) => void updateModel(next)}
          onSend={sendMessage}
          onStop={() => void interrupt()}
        />
      </div>
    </div>
  );
}
