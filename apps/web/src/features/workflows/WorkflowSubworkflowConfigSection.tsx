import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
import type {
  SubworkflowNodeDef,
  WorkflowGraph,
  WorkflowGraphScope,
  WorkflowNodePatch,
  WorkflowTemplate,
} from '@/store/workflowStoreTypes';
import { isSubworkflowCandidateInvalid } from './workflowTemplateHierarchy';

export interface WorkflowSubworkflowConfigSectionProps {
  readonly scope: WorkflowGraphScope;
  readonly node: SubworkflowNodeDef;
  readonly graph?: WorkflowGraph;
  readonly currentTemplateId: string | null;
  readonly workflowsById: Readonly<Record<string, WorkflowTemplate>>;
  readonly templateChoices: readonly WorkflowTemplate[];
  readonly isCompleted: boolean;
  readonly onUpdate: (scope: WorkflowGraphScope, nodeId: string, patch: WorkflowNodePatch) => void;
  readonly onSwitchKind: (nextKind: 'agent' | 'subworkflow') => void;
  readonly onOpenSubTemplate?: (templateId: string) => void;
}

export function WorkflowSubworkflowConfigSection({
  scope,
  node,
  graph,
  currentTemplateId,
  workflowsById,
  templateChoices,
  isCompleted,
  onUpdate,
  onSwitchKind,
  onOpenSubTemplate,
}: WorkflowSubworkflowConfigSectionProps) {
  const subTemplate = workflowsById[node.subTemplateId];
  const subExits = subTemplate?.graph.exits ?? [];
  const outgoingEdges = (graph?.edges ?? []).filter((e) => e.from === node.id);
  const [goalDraft, setGoalDraft] = useState(node.goalOverride ?? '');
  const [prevGoalSource, setPrevGoalSource] = useState(`${node.id}:${node.goalOverride ?? ''}`);
  const goalSourceKey = `${node.id}:${node.goalOverride ?? ''}`;
  if (goalSourceKey !== prevGoalSource) {
    setPrevGoalSource(goalSourceKey);
    setGoalDraft(node.goalOverride ?? '');
  }

  return (
    <div data-inspector-node-config className="flex flex-col">
      <div className="grid grid-cols-[60px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 border-b border-border px-4 py-3 text-[12px]">
        {scope === 'template' ? (
          <>
            <span className="text-muted-foreground">节点类型</span>
            <RadioGroup
              value="subworkflow"
              disabled={isCompleted}
              onValueChange={(v) => {
                if (v === 'agent' || v === 'subworkflow') onSwitchKind(v);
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

        <span className="text-muted-foreground">引用模板</span>
        <div className="flex min-w-0 items-center gap-1.5">
          <Select
            disabled={isCompleted}
            value={node.subTemplateId}
            onValueChange={(val) => {
              const tpl = workflowsById[val];
              onUpdate(scope, node.id, {
                subTemplateId: val,
                ...(tpl && (!node.title || node.title === subTemplate?.name)
                  ? { title: tpl.name }
                  : {}),
              });
            }}
          >
            <SelectTrigger size="sm" className="min-w-0 flex-1 text-[12px]">
              <SelectValue placeholder="选择模板" />
            </SelectTrigger>
            <SelectContent>
              {templateChoices.map((tpl) => {
                const invalid = currentTemplateId
                  ? isSubworkflowCandidateInvalid(workflowsById, currentTemplateId, tpl.id)
                  : null;
                return (
                  <SelectItem
                    key={tpl.id}
                    value={tpl.id}
                    disabled={invalid !== null}
                    className="text-xs"
                  >
                    {tpl.name}
                    {invalid === 'self_or_cycle'
                      ? '（循环引用）'
                      : invalid === 'max_depth'
                        ? '（超过 3 层）'
                        : ''}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          {subTemplate && onOpenSubTemplate ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-inspector-edit-subtemplate
              aria-label="编辑子模板"
              title="编辑子模板"
              onClick={() => onOpenSubTemplate(subTemplate.id)}
              className="size-7 shrink-0 rounded-lg text-workflow-text hover:bg-workflow-soft hover:text-workflow-text"
            >
              <ArrowUpRight className="size-3.5" />
            </Button>
          ) : null}
        </div>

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
              { value: 'reuse', label: '复用子流' },
              { value: 'new', label: '新建子流' },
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
      </div>

      <section className="flex flex-col gap-1.5 border-b border-border px-4 py-3">
        <span className="text-[11.5px] font-medium text-muted-foreground">子流目标覆盖</span>
        <Textarea
          disabled={isCompleted}
          aria-label="子流目标覆盖"
          value={goalDraft}
          placeholder="留空则继承父级目标..."
          onChange={(e) => setGoalDraft(e.target.value)}
          onBlur={() => {
            if (goalDraft !== (node.goalOverride ?? '')) {
              onUpdate(scope, node.id, { goalOverride: goalDraft });
            }
          }}
          className="min-h-[68px] text-[12.5px] leading-relaxed"
        />
      </section>

      <section className="flex flex-col gap-2 px-4 py-3">
        <span className="text-[11.5px] font-medium text-muted-foreground">出口映射</span>
        {subExits.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {subExits.map((exit) => {
              const bound = outgoingEdges.find((e) => e.sourceExitId === exit.id);
              const targetTitle = bound
                ? bound.targetExitId
                  ? (graph?.exits?.find((ex) => ex.id === bound.targetExitId)?.label ??
                    bound.targetExitId)
                  : (graph?.nodes.find((n) => n.id === bound.to)?.title ?? bound.to)
                : null;
              return (
                <div
                  key={exit.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-secondary/50 px-2.5 py-1.5 text-[12px]"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        bound ? 'bg-workflow' : 'bg-warning',
                      )}
                    />
                    <span className="truncate font-medium text-foreground">{exit.label}</span>
                  </span>
                  <span
                    className={cn(
                      'shrink-0 text-[11.5px]',
                      targetTitle ? 'text-secondary-foreground' : 'text-warning-text',
                    )}
                  >
                    {targetTitle ? `→ ${targetTitle}` : '未连接'}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-secondary/50 px-2.5 py-1.5 text-[12px]">
            <span className="text-foreground">默认完成出口</span>
            <span className="text-[11.5px] text-secondary-foreground">
              {outgoingEdges[0]
                ? `→ ${
                    outgoingEdges[0].targetExitId
                      ? (graph?.exits?.find((ex) => ex.id === outgoingEdges[0]!.targetExitId)
                          ?.label ?? outgoingEdges[0]!.targetExitId)
                      : (graph?.nodes.find((n) => n.id === outgoingEdges[0]!.to)?.title ??
                        outgoingEdges[0]!.to)
                  }`
                : '终态'}
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
