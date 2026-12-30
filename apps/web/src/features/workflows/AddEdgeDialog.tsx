import { isSubworkflowNode } from '@izzy/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { resolveDisplayedWorkflowRunId } from '@/store/workflowEntitiesReducer';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const NO_EXIT_SENTINEL = '__default__';

export function AddEdgeDialog() {
  const scope = useWorkbenchStore((s) => s.addEdgeDialogScope);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const activeTemplateId = useWorkbenchStore((s) => s.activeWorkflowTemplateId);
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const activeWorkflowRunId = useWorkbenchStore((s) =>
    resolveDisplayedWorkflowRunId(s, s.activeWorkspaceId),
  );
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const closeAddEdgeDialog = useWorkbenchStore((s) => s.closeAddEdgeDialog);
  const addWorkflowEdge = useWorkbenchStore((s) => s.addWorkflowEdge);

  const [fromId, setFromId] = useState('');
  const [sourceExitId, setSourceExitId] = useState(NO_EXIT_SENTINEL);
  const [targetValue, setTargetValue] = useState('');
  const [label, setLabel] = useState('继续');
  const [maxRaw, setMaxRaw] = useState('');

  const graph =
    scope === 'template' && activeTemplateId
      ? workflowsById[activeTemplateId]?.graph
      : scope === 'instance' && activeWorkspaceId && activeWorkflowRunId
        ? workflowRunsById[activeWorkflowRunId]?.graph
        : undefined;
  const nodes = graph?.nodes ?? [];
  const exits = graph?.exits ?? [];
  const resolvedFrom = nodes.some((n) => n.id === fromId) ? fromId : (nodes[0]?.id ?? '');
  const fromNode = nodes.find((n) => n.id === resolvedFrom);
  const sourceExits =
    fromNode && isSubworkflowNode(fromNode)
      ? (workflowsById[fromNode.subTemplateId]?.graph.exits ?? [])
      : [];
  const resolvedSourceExit = sourceExits.some((ex) => ex.id === sourceExitId)
    ? sourceExitId
    : NO_EXIT_SENTINEL;

  const targetChoices = [
    ...nodes
      .filter((n) => n.id !== resolvedFrom)
      .map((n) => ({ value: `node:${n.id}`, label: n.title })),
    ...exits.map((ex) => ({ value: `exit:${ex.id}`, label: `出口：${ex.label}` })),
  ];
  const defaultTarget = targetChoices[0]?.value ?? '';
  const resolvedTarget = targetChoices.some((c) => c.value === targetValue)
    ? targetValue
    : defaultTarget;

  return (
    <Dialog
      open={Boolean(scope && graph)}
      onOpenChange={(open) => {
        if (!open) closeAddEdgeDialog();
      }}
    >
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle>添加连线</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-3 py-1">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">起点节点</span>
            <Select
              value={resolvedFrom}
              onValueChange={(v) => {
                setFromId(v);
                setSourceExitId(NO_EXIT_SENTINEL);
              }}
            >
              <SelectTrigger className="w-full text-[12.5px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {nodes.map((n) => (
                  <SelectItem key={n.id} value={n.id}>
                    {n.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {sourceExits.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-medium text-muted-foreground">子流出口</span>
              <Select value={resolvedSourceExit} onValueChange={setSourceExitId}>
                <SelectTrigger className="w-full text-[12.5px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_EXIT_SENTINEL}>默认出口（未绑定）</SelectItem>
                  {sourceExits.map((ex) => (
                    <SelectItem key={ex.id} value={ex.id}>
                      {ex.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">目标</span>
            <Select value={resolvedTarget} onValueChange={setTargetValue}>
              <SelectTrigger className="w-full text-[12.5px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {targetChoices.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">条件说明</span>
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="text-[12.5px]"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">
              最大触发次数（留空表示不限）
            </span>
            <Input
              type="number"
              min={1}
              max={20}
              value={maxRaw}
              placeholder="无限制"
              onChange={(e) => setMaxRaw(e.target.value)}
              className="text-[12.5px]"
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={closeAddEdgeDialog}>
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!scope || !resolvedFrom || !resolvedTarget}
            onClick={() => {
              if (!scope || !resolvedFrom || !resolvedTarget) return;
              const isExitTarget = resolvedTarget.startsWith('exit:');
              const targetId = resolvedTarget.slice(5);
              const trimmed = maxRaw.trim();
              addWorkflowEdge(scope, {
                from: resolvedFrom,
                ...(resolvedSourceExit !== NO_EXIT_SENTINEL
                  ? { sourceExitId: resolvedSourceExit }
                  : {}),
                to: isExitTarget ? null : targetId,
                ...(isExitTarget ? { targetExitId: targetId } : {}),
                label: label.trim() || '继续',
                maxTraversals: trimmed ? Math.max(1, parseInt(trimmed, 10) || 1) : null,
                onLimitReached: 'pause',
              });
              setLabel('继续');
              setMaxRaw('');
              setSourceExitId(NO_EXIT_SENTINEL);
            }}
          >
            添加
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
