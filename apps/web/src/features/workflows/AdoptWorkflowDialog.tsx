import { useState } from 'react';
import { isAgentWorkflowNode } from '@izzy/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export function AdoptWorkflowDialog() {
  const sessionId = useWorkbenchStore((s) => s.adoptWorkflowSessionId);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const closeAdoptWorkflowDialog = useWorkbenchStore((s) => s.closeAdoptWorkflowDialog);
  const adoptSessionIntoWorkflow = useWorkbenchStore((s) => s.adoptSessionIntoWorkflow);

  const [templateId, setTemplateId] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [action, setAction] = useState<'advance' | 'stay'>('advance');

  const resolvedTplId =
    templateId && workflowsById[templateId] ? templateId : (workflowOrder[0] ?? '');
  const resolvedTpl = resolvedTplId ? workflowsById[resolvedTplId] : undefined;
  const agentNodes = (resolvedTpl?.graph.nodes ?? []).filter(isAgentWorkflowNode);
  const resolvedNodeId = agentNodes.some((n) => n.id === nodeId)
    ? nodeId
    : (agentNodes[0]?.id ?? '');
  const session = sessionId ? sessionsById[sessionId] : undefined;

  return (
    <Dialog
      open={Boolean(sessionId && session)}
      onOpenChange={(open) => {
        if (!open) closeAdoptWorkflowDialog();
      }}
    >
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>接入工作流</DialogTitle>
          <DialogDescription>
            将普通会话「{session?.title ?? ''}」原地纳管为工作流节点，保留现有对话与产物。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3.5 py-1">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">工作流模板</span>
            <Select
              value={resolvedTplId}
              onValueChange={(val) => {
                setTemplateId(val);
                const nextAgents = (workflowsById[val]?.graph.nodes ?? []).filter(
                  isAgentWorkflowNode,
                );
                setNodeId(nextAgents[0]?.id ?? '');
              }}
            >
              <SelectTrigger className="w-full text-[12.5px]">
                <SelectValue placeholder="选择模板" />
              </SelectTrigger>
              <SelectContent>
                {workflowOrder.map((id) => {
                  const tpl = workflowsById[id];
                  if (!tpl) return null;
                  return (
                    <SelectItem key={id} value={id}>
                      {tpl.name}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-medium text-muted-foreground">绑定到节点</span>
            <Select value={resolvedNodeId} onValueChange={setNodeId}>
              <SelectTrigger className="w-full text-[12.5px]">
                <SelectValue placeholder="选择节点" />
              </SelectTrigger>
              <SelectContent>
                {agentNodes.map((n) => (
                  <SelectItem key={n.id} value={n.id}>
                    {n.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[11.5px] font-medium text-muted-foreground">接入后动作</span>
            <RadioGroup
              value={action}
              onValueChange={(v) => setAction(v === 'stay' ? 'stay' : 'advance')}
              className="flex flex-col gap-2"
            >
              <label
                className={cn(
                  'flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-[12px] transition-colors',
                  action === 'advance'
                    ? 'border-border-strong bg-accent/50'
                    : 'border-border bg-card',
                )}
              >
                <RadioGroupItem value="advance" className="mt-0.5" />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-semibold text-foreground">
                    标记此节点已完成，立即推进下一步
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    自动携带本会话生成的产物交接
                  </span>
                </div>
              </label>

              <label
                className={cn(
                  'flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-[12px] transition-colors',
                  action === 'stay' ? 'border-border-strong bg-accent/50' : 'border-border bg-card',
                )}
              >
                <RadioGroupItem value="stay" className="mt-0.5" />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-semibold text-foreground">停留在此节点继续聊</span>
                  <span className="text-[11px] text-muted-foreground">顶栏挂出工作流标签页</span>
                </div>
              </label>
            </RadioGroup>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={closeAdoptWorkflowDialog}>
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            data-adopt-confirm-btn
            disabled={!sessionId || !resolvedTplId || !resolvedNodeId}
            onClick={() => {
              if (!sessionId || !resolvedTplId || !resolvedNodeId) return;
              void adoptSessionIntoWorkflow({
                sessionId,
                templateId: resolvedTplId,
                nodeId: resolvedNodeId,
                advanceAfterAdopt: action === 'advance',
              });
            }}
          >
            确认接入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
