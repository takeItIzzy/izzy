import { useCallback, useEffect, useRef, useState } from 'react';
import type { ButlerEntityRef } from '@izzy/shared';
import { Brain, ChevronLeft, Settings } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { notifyToast } from '@/components/patterns/notifyToast';
import { ScrollToBottomButton } from '@/components/patterns/ScrollToBottomButton';
import { Button } from '@/components/ui/button';
import { ButlerAvatarCanvas } from '@/features/butler/ButlerAvatarCanvas';
import { ButlerComposer } from '@/features/butler/ButlerComposer';
import { ButlerDispatchModelPicker } from '@/features/butler/ButlerDispatchModelPicker';
import { ButlerMemoryPanel } from '@/features/butler/ButlerMemoryPanel';
import { ButlerMessageFeed } from '@/features/butler/ButlerMessageFeed';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import { PROVIDER_META } from '@/lib/providers';
import { cn } from '@/lib/utils';
import { useVisualViewportInset } from '@/lib/visualViewport';
import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileModelSheet } from '../shared/MobileModelSheet';

export interface MobileButlerScreenProps {
  readonly onBack: () => void;
  readonly onOpenWorkspace: (workspaceId: string) => void;
  readonly onOpenSession: (workspaceId: string, sessionId: string) => void;
  readonly onOpenTasks: () => void;
  readonly onOpenWorkflows: () => void;
  readonly onOpenWorkflowRun: (workspaceId: string, runId: string) => void;
  readonly onOpenArtifactPreview: (workspaceId: string, artifactId: string) => void;
}

export function MobileButlerScreen({
  onBack,
  onOpenWorkspace,
  onOpenSession,
  onOpenTasks,
  onOpenWorkflows,
  onOpenWorkflowRun,
  onOpenArtifactPreview,
}: MobileButlerScreenProps) {
  useVisualViewportInset(true);
  const nav = useWorkbenchNavigation();
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const scrollToBottomRef = useRef<(b?: ScrollBehavior) => void>(() => {});

  const models = useWorkbenchStore((s) => s.models);
  const providers = useWorkbenchStore((s) => s.providers);
  const refreshModels = useWorkbenchStore((s) => s.refreshModels);

  const memories = useButlerStore((s) => s.memories);
  const isRunning = useButlerStore((s) => s.isRunning);
  const config = useButlerStore((s) => s.config);
  const dispatchModel = useButlerStore((s) => s.dispatchModel);
  const hydrate = useButlerStore((s) => s.hydrate);
  const sendMessage = useButlerStore((s) => s.sendMessage);
  const interrupt = useButlerStore((s) => s.interrupt);
  const resolveConfirmation = useButlerStore((s) => s.resolveConfirmation);
  const addMemory = useButlerStore((s) => s.addMemory);
  const updateMemory = useButlerStore((s) => s.updateMemory);
  const removeMemory = useButlerStore((s) => s.removeMemory);
  const updateModel = useButlerStore((s) => s.updateModel);
  const updateDispatchModel = useButlerStore((s) => s.updateDispatchModel);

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

  const handleOpenArtifact = useCallback(
    (artifactId: string) => {
      const wb = useWorkbenchStore.getState();
      const wsId = wb.artifactsById[artifactId]?.workspaceId;
      if (wsId) {
        onOpenArtifactPreview(wsId, artifactId);
      } else {
        notifyToast('info', '该产物已不存在');
      }
    },
    [onOpenArtifactPreview],
  );

  const handleOpenEntity = useCallback(
    (entity: ButlerEntityRef) => {
      const wb = useWorkbenchStore.getState();
      if (entity.kind === 'workspace') {
        if (wb.workspacesById[entity.id]) {
          onOpenWorkspace(entity.id);
        } else {
          notifyToast('info', '该工作区已不存在或已归档');
        }
        return;
      }
      if (entity.kind === 'session') {
        const wsId = entity.workspaceId ?? wb.sessionsById[entity.id]?.workspaceId;
        if (wsId && wb.workspacesById[wsId]) {
          onOpenSession(wsId, entity.id);
        } else {
          notifyToast('info', '该会话已不存在');
        }
        return;
      }
      if (entity.kind === 'task') {
        if (wb.tasksById[entity.id]) {
          nav.openTask(entity.id);
        } else {
          onOpenTasks();
          notifyToast('info', '该任务已不存在或已删除');
        }
        return;
      }
      if (entity.kind === 'workflow_run') {
        const run = wb.workflowRunsById[entity.id];
        const wsId = entity.workspaceId ?? run?.workspaceId;
        if (wsId && wb.workspacesById[wsId] && run) {
          onOpenWorkflowRun(wsId, run.id);
        } else {
          notifyToast('info', '该工作流运行已不存在');
        }
        return;
      }
      if (entity.kind === 'artifact') {
        const wsId = wb.artifactsById[entity.id]?.workspaceId ?? entity.workspaceId;
        if (wsId && wb.artifactsById[entity.id]) {
          onOpenArtifactPreview(wsId, entity.id);
        } else {
          notifyToast('info', '该产物已不存在');
        }
        return;
      }
      onOpenWorkflows();
    },
    [
      nav,
      onOpenArtifactPreview,
      onOpenSession,
      onOpenTasks,
      onOpenWorkflowRun,
      onOpenWorkflows,
      onOpenWorkspace,
    ],
  );

  return (
    <div
      style={{ paddingBottom: 'var(--mobile-kb-inset, 0px)' }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-border/65 px-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-circle"
          aria-label="返回"
          onClick={onBack}
          className="size-10"
        >
          <ChevronLeft className="size-5" />
        </Button>

        <div className="flex min-w-0 flex-1 items-center gap-2">
          <ButlerAvatarCanvas size={34} mode={isRunning ? 'working' : 'idle'} interactive />
          <span className="truncate text-[14px] font-semibold tracking-tight text-foreground">
            管家
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-circle"
            aria-label="设置"
            onClick={() => setSettingsOpen(true)}
            className="relative size-9 shrink-0 text-secondary-foreground"
          >
            <Settings className="size-4" />
            {dispatchModel ? (
              <span
                data-dispatch-model-dot=""
                className={cn(
                  'absolute top-2 right-2 size-1.5 rounded-full',
                  PROVIDER_META[dispatchModel.provider].dotClass,
                )}
              />
            ) : null}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-circle"
            aria-label="长期记忆"
            onClick={() => setMemoryOpen(true)}
            className="size-9 shrink-0 text-secondary-foreground"
          >
            <Brain className="size-4" />
          </Button>
        </div>
      </header>

      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <ButlerMessageFeed
          variant="mobile"
          onQuickPrompt={(prompt) => void sendMessage(prompt)}
          onResolveConfirmation={(id, decision) => void resolveConfirmation(id, decision)}
          onOpenEntity={handleOpenEntity}
          onOpenArtifact={handleOpenArtifact}
          onScrollStateChange={handleScrollStateChange}
        />

        <ScrollToBottomButton
          visible={showScrollBottom}
          onClick={() => scrollToBottomRef.current('smooth')}
        />
      </main>

      <ButlerComposer
        variant="mobile"
        isRunning={isRunning}
        modelConfig={config}
        onOpenModelSheet={() => setModelOpen(true)}
        onSend={sendMessage}
        onStop={() => void interrupt()}
      />

      <MobileBottomSheet
        open={memoryOpen}
        title="长期记忆"
        detent="sidechat"
        onClose={() => setMemoryOpen(false)}
      >
        <ButlerMemoryPanel
          memories={memories}
          mobile
          onAddMemory={(content) => void addMemory(content)}
          onUpdateMemory={(id, content) => void updateMemory(id, content)}
          onRemoveMemory={(id) => void removeMemory(id)}
        />
      </MobileBottomSheet>

      <MobileBottomSheet open={settingsOpen} title="设置" onClose={() => setSettingsOpen(false)}>
        <ButlerDispatchModelPicker
          dispatchModel={dispatchModel}
          models={models}
          providers={providers}
          mobile
          onSelect={(next) => void updateDispatchModel(next)}
          onRefreshModels={() => void refreshModels()}
        />
      </MobileBottomSheet>

      <MobileModelSheet
        open={modelOpen}
        selection={config}
        providerLocked={false}
        onSelect={(provider, modelId, thinkingLevel) =>
          void updateModel({ provider, modelId, thinkingLevel })
        }
        onClose={() => setModelOpen(false)}
      />
    </div>
  );
}
