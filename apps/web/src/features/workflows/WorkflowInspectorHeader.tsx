import { useEffect, useRef, useState } from 'react';
import { Trash2, Workflow, X } from 'lucide-react';
import {
  RightDrawerExpandButton,
  useRightDrawerShell,
} from '@/components/layout/RightDrawerShellContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type {
  WorkflowGraphScope,
  WorkflowNodeDef,
  WorkflowNodePatch,
  WorkflowNodeRunState,
  WorkflowNodeRunStatus,
} from '@/store/workflowStoreTypes';
import type { WorkflowNodeAttention } from './workflowNodeAttention';

export interface WorkflowInspectorHeaderProps {
  readonly scope: WorkflowGraphScope;
  readonly runId?: string;
  readonly selectedNode?: WorkflowNodeDef;
  readonly nodeState?: WorkflowNodeRunState;
  readonly attention?: WorkflowNodeAttention | null;
  readonly isCompleted: boolean;
  readonly isRunCompleted?: boolean;
  readonly canDeleteNode: boolean;
  readonly hasRun: boolean;
  readonly showTemplateHeader?: boolean;
  readonly hideExpandMainButton?: boolean;
  readonly onUpdateNode: (
    scope: WorkflowGraphScope,
    nodeId: string,
    patch: WorkflowNodePatch,
  ) => void;
  readonly onDeleteNode: (scope: WorkflowGraphScope, nodeId: string) => void;
  readonly onClose: () => void;
}

function nodeStatusLabel(status: WorkflowNodeRunStatus, isRunCompleted = false): string {
  switch (status) {
    case 'running':
      return '运行中';
    case 'waiting_input':
      return '等待输入';
    case 'waiting_subworkflow':
      return '等待子流';
    case 'done':
      return '已完成';
    case 'error':
      return '报错';
    default:
      return isRunCompleted ? '已跳过' : '未执行';
  }
}

export function nodeStatusDotClass(status: WorkflowNodeRunStatus): string {
  switch (status) {
    case 'running':
      return 'bg-primary';
    case 'waiting_input':
    case 'waiting_subworkflow':
      return 'bg-warning';
    case 'done':
      return 'bg-success';
    case 'error':
      return 'bg-destructive';
    default:
      return 'bg-muted-foreground';
  }
}

export function WorkflowInspectorHeader({
  scope,
  runId,
  selectedNode,
  nodeState,
  attention,
  isCompleted,
  isRunCompleted = false,
  canDeleteNode,
  hasRun,
  showTemplateHeader = false,
  hideExpandMainButton = false,
  onUpdateNode,
  onDeleteNode,
  onClose,
}: WorkflowInspectorHeaderProps) {
  const { isDesktop, needsTrafficLightInset } = useRightDrawerShell();
  const nodeStateKey = `${scope}:${runId ?? ''}:${selectedNode?.id ?? ''}`;
  const [prevNodeStateKey, setPrevNodeStateKey] = useState(nodeStateKey);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);

  if (nodeStateKey !== prevNodeStateKey) {
    setPrevNodeStateKey(nodeStateKey);
    setEditingTitle(false);
  }

  useEffect(() => {
    if (editingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [editingTitle, nodeStateKey]);

  const commitTitle = () => {
    if (selectedNode && !isCompleted) {
      const next = titleDraft.trim();
      if (next && next !== selectedNode.title) {
        onUpdateNode(scope, selectedNode.id, { title: next });
      }
    }
    setEditingTitle(false);
  };

  return (
    <div
      className={cn(
        'flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3',
        isDesktop &&
          'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
        needsTrafficLightInset && 'pl-[74px]',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <RightDrawerExpandButton
          className={hideExpandMainButton ? 'pointer-events-none opacity-0' : undefined}
        />
        {selectedNode ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {isCompleted ? (
              <h2 className="truncate pl-1 text-[14px] font-semibold text-foreground">
                {selectedNode.title}
              </h2>
            ) : editingTitle ? (
              <Input
                ref={titleInputRef}
                data-inspector-node-title
                type="text"
                size="sm"
                aria-label="节点标题"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    commitTitle();
                  } else if (e.key === 'Escape') {
                    setEditingTitle(false);
                  }
                }}
                className="min-w-0 flex-1 px-2 text-[14px] font-semibold"
              />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-inspector-node-title-trigger
                onClick={() => {
                  setTitleDraft(selectedNode.title);
                  setEditingTitle(true);
                }}
                className="h-7 max-w-full min-w-0 shrink justify-start rounded-lg px-1.5 text-left hover:bg-accent"
              >
                <h2 className="truncate text-[14px] font-semibold text-foreground">
                  {selectedNode.title || '未命名节点'}
                </h2>
              </Button>
            )}
            {hasRun && nodeState && !editingTitle ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    attention
                      ? attention.severity === 'destructive'
                        ? 'bg-destructive'
                        : 'bg-warning'
                      : nodeStatusDotClass(nodeState.status),
                  )}
                />
                <span>
                  {attention
                    ? attention.headerLabel
                    : nodeStatusLabel(nodeState.status, isRunCompleted)}
                </span>
              </span>
            ) : null}
          </div>
        ) : showTemplateHeader ? (
          <div className="flex min-w-0 items-center gap-2 pl-1">
            <Workflow className="size-4 shrink-0 text-workflow-text" />
            <h2 className="truncate text-[14px] font-semibold text-foreground">模板信息</h2>
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {canDeleteNode && selectedNode ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="删除节点"
            title="删除节点"
            onClick={() => onDeleteNode(scope, selectedNode.id)}
            className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
          >
            <Trash2 className="size-4" />
          </Button>
        ) : null}

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="收起详情面板"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}
