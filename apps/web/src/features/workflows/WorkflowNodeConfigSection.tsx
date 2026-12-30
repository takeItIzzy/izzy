import { isAgentWorkflowNode, isSubworkflowNode } from '@izzy/shared';
import { useState } from 'react';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { resolveDraftModel } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type {
  WorkflowGraph,
  WorkflowGraphScope,
  WorkflowNodeDef,
  WorkflowNodePatch,
} from '@/store/workflowStoreTypes';
import { WorkflowSubworkflowConfigSection } from './WorkflowSubworkflowConfigSection';
import { isSubworkflowCandidateInvalid } from './workflowTemplateHierarchy';

export interface WorkflowNodeConfigSectionProps {
  readonly scope: WorkflowGraphScope;
  readonly node: WorkflowNodeDef;
  readonly graph?: WorkflowGraph;
  readonly currentTemplateId?: string | null;
  readonly isCompleted: boolean;
  readonly onUpdate: (scope: WorkflowGraphScope, nodeId: string, patch: WorkflowNodePatch) => void;
  readonly onOpenSubTemplate?: (templateId: string) => void;
}

export function WorkflowNodeConfigSection({
  scope,
  node,
  graph,
  currentTemplateId = null,
  isCompleted,
  onUpdate,
  onOpenSubTemplate,
}: WorkflowNodeConfigSectionProps) {
  const nodeKey = `${scope}:${node.id}`;
  const [prevNodeKey, setPrevNodeKey] = useState(nodeKey);
  const [editingSop, setEditingSop] = useState(false);
  const [sopDraft, setSopDraft] = useState('');

  if (nodeKey !== prevNodeKey) {
    setPrevNodeKey(nodeKey);
    setEditingSop(false);
  }

  const models = useWorkbenchStore((s) => s.models);
  const lastSelectedModel = useWorkbenchStore((s) => s.lastSelectedModel);
  const draftComposer = useWorkbenchStore((s) => s.draftComposer);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);

  const templateChoices = workflowOrder
    .map((id) => workflowsById[id])
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  const switchNodeKind = (nextKind: 'agent' | 'subworkflow') => {
    if (nextKind === node.kind || isCompleted) return;
    if (nextKind === 'agent') {
      const m = resolveDraftModel(models, lastSelectedModel ?? draftComposer);
      onUpdate(scope, node.id, {
        kind: 'agent',
        mode: 'auto',
        provider: m.provider,
        modelId: m.modelId,
        thinkingLevel: m.thinkingLevel,
        sop: '',
      });
      return;
    }
    const candidate = templateChoices.find(
      (t) =>
        !currentTemplateId ||
        isSubworkflowCandidateInvalid(workflowsById, currentTemplateId, t.id) === null,
    );
    if (!candidate) return;
    onUpdate(scope, node.id, { kind: 'subworkflow', subTemplateId: candidate.id });
  };

  if (isSubworkflowNode(node)) {
    return (
      <WorkflowSubworkflowConfigSection
        scope={scope}
        node={node}
        graph={graph}
        currentTemplateId={currentTemplateId}
        workflowsById={workflowsById}
        templateChoices={templateChoices}
        isCompleted={isCompleted}
        onUpdate={onUpdate}
        onSwitchKind={switchNodeKind}
        onOpenSubTemplate={onOpenSubTemplate}
      />
    );
  }

  if (!isAgentWorkflowNode(node)) return null;
  const currentModelKey = `${node.provider}::${node.modelId}`;
  const modelChoices = models.map((m) => ({
    value: `${m.provider}::${m.id}`,
    label: m.label,
    provider: m.provider,
    modelId: m.id,
    thinkingLevel: m.defaultThinking,
  }));
  if (!modelChoices.some((m) => m.value === currentModelKey)) {
    modelChoices.unshift({
      value: currentModelKey,
      label: node.modelId,
      provider: node.provider,
      modelId: node.modelId,
      thinkingLevel: node.thinkingLevel,
    });
  }

  const commitSop = () => {
    if (!isCompleted && sopDraft !== node.sop) {
      onUpdate(scope, node.id, { sop: sopDraft });
    }
    setEditingSop(false);
  };

  return (
    <div data-inspector-node-config className="flex flex-col">
      <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 border-b border-border px-4 py-3 text-[12px]">
        {scope === 'template' ? (
          <>
            <span className="text-muted-foreground">节点类型</span>
            <RadioGroup
              value="agent"
              disabled={isCompleted}
              onValueChange={(v) => {
                if (v === 'agent' || v === 'subworkflow') switchNodeKind(v);
              }}
              aria-label="节点类型"
              className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5"
            >
              {(
                [
                  { value: 'agent', label: 'Agent' },
                  { value: 'subworkflow', label: '子工作流' },
                ] as const
              ).map((opt) => {
                const id = `wf-node-kind-${scope}-${node.id}-${opt.value}`;
                return (
                  <label
                    key={opt.value}
                    htmlFor={id}
                    className="inline-flex cursor-pointer items-center gap-1.5 py-0.5 text-[12px] text-foreground select-none"
                  >
                    <RadioGroupItem value={opt.value} id={id} />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </RadioGroup>
          </>
        ) : null}

        <span className="text-muted-foreground">推进模式</span>
        <RadioGroup
          value={node.mode}
          disabled={isCompleted}
          onValueChange={(v) => {
            if (v === 'manual' || v === 'auto') onUpdate(scope, node.id, { mode: v });
          }}
          aria-label="推进模式"
          className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5"
        >
          {(
            [
              { value: 'manual', label: '人工' },
              { value: 'auto', label: '自动' },
            ] as const
          ).map((opt) => {
            const id = `wf-node-mode-${scope}-${node.id}-${opt.value}`;
            return (
              <label
                key={opt.value}
                htmlFor={id}
                className={cn(
                  'inline-flex items-center gap-1.5 py-0.5 text-[12px] text-foreground select-none',
                  isCompleted ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                )}
              >
                <RadioGroupItem value={opt.value} id={id} />
                <span>{opt.label}</span>
              </label>
            );
          })}
        </RadioGroup>

        <span className="text-muted-foreground">重入策略</span>
        <RadioGroup
          value={node.reentry}
          disabled={isCompleted}
          onValueChange={(v) => {
            if (v === 'reuse' || v === 'new') onUpdate(scope, node.id, { reentry: v });
          }}
          aria-label="重入策略"
          className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5"
        >
          {(
            [
              { value: 'reuse', label: '复用会话' },
              { value: 'new', label: '新建会话' },
            ] as const
          ).map((opt) => {
            const id = `wf-node-reentry-${scope}-${node.id}-${opt.value}`;
            return (
              <label
                key={opt.value}
                htmlFor={id}
                className={cn(
                  'inline-flex items-center gap-1.5 py-0.5 text-[12px] text-foreground select-none',
                  isCompleted ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                )}
              >
                <RadioGroupItem value={opt.value} id={id} />
                <span>{opt.label}</span>
              </label>
            );
          })}
        </RadioGroup>

        <span className="text-muted-foreground">预设模型</span>
        <Select
          disabled={isCompleted}
          value={currentModelKey}
          onValueChange={(val) => {
            const matched = modelChoices.find((m) => m.value === val);
            if (!matched) return;
            onUpdate(scope, node.id, {
              provider: matched.provider,
              modelId: matched.modelId,
              thinkingLevel: matched.thinkingLevel,
            });
          }}
        >
          <SelectTrigger size="sm" className="w-fit min-w-[148px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {modelChoices.map((m) => (
              <SelectItem key={m.value} value={m.value} className="text-xs">
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <section className="flex flex-col gap-1.5 px-4 py-3">
        <span className="text-[11.5px] font-medium text-muted-foreground">节点指令</span>
        {editingSop && !isCompleted ? (
          <Textarea
            autoFocus
            aria-label="节点指令"
            value={sopDraft}
            onChange={(e) => setSopDraft(e.target.value)}
            onBlur={commitSop}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                commitSop();
              } else if (e.key === 'Escape') {
                setEditingSop(false);
              }
            }}
            className="min-h-[88px] text-[12.5px] leading-relaxed"
          />
        ) : (
          <div
            role={isCompleted ? undefined : 'button'}
            tabIndex={isCompleted ? undefined : 0}
            onClick={() => {
              if (isCompleted) return;
              setSopDraft(node.sop);
              setEditingSop(true);
            }}
            onKeyDown={(e) => {
              if (isCompleted) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSopDraft(node.sop);
                setEditingSop(true);
              }
            }}
            className={cn(
              'min-h-[36px] rounded-lg px-1.5 py-1 text-[12.5px] leading-relaxed text-foreground transition-colors outline-none',
              !isCompleted &&
                'cursor-text hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
            )}
          >
            {node.sop.trim() ? (
              <span className="whitespace-pre-wrap">{node.sop}</span>
            ) : (
              <span className="text-[12px] text-muted-foreground">添加节点指令...</span>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
