import { useState } from 'react';
import { isAgentWorkflowNode, type WorkflowRun } from '@izzy/shared';
import { Workflow } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface MobileAdoptWorkflowSheetProps {
  readonly open: boolean;
  readonly sessionId: string | null;
  readonly onClose: () => void;
  readonly onAdopted?: (run: WorkflowRun) => void;
}

export function MobileAdoptWorkflowSheet({
  open,
  sessionId,
  onClose,
  onAdopted,
}: MobileAdoptWorkflowSheetProps) {
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const adoptSessionIntoWorkflow = useWorkbenchStore((s) => s.adoptSessionIntoWorkflow);

  const [templateId, setTemplateId] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [action, setAction] = useState<'advance' | 'stay'>('advance');
  const [submitting, setSubmitting] = useState(false);

  const resolvedTplId =
    templateId && workflowsById[templateId] ? templateId : (workflowOrder[0] ?? '');
  const resolvedTpl = resolvedTplId ? workflowsById[resolvedTplId] : undefined;
  const agentNodes = (resolvedTpl?.graph.nodes ?? []).filter(isAgentWorkflowNode);
  const resolvedNodeId = agentNodes.some((n) => n.id === nodeId)
    ? nodeId
    : (agentNodes[0]?.id ?? '');
  const session = sessionId ? sessionsById[sessionId] : undefined;

  const handleConfirm = async () => {
    if (!sessionId || !resolvedTplId || !resolvedNodeId || submitting) return;
    setSubmitting(true);
    try {
      const created = await adoptSessionIntoWorkflow({
        sessionId,
        templateId: resolvedTplId,
        nodeId: resolvedNodeId,
        advanceAfterAdopt: action === 'advance',
      });
      if (created) {
        onClose();
        onAdopted?.(created);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MobileBottomSheet open={open && Boolean(session)} title="接入工作流" onClose={onClose}>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5">
          <span className="text-[11.5px] font-medium text-muted-foreground">工作流模板</span>
          <div className="flex flex-col gap-1.5">
            {workflowOrder.map((id) => {
              const tpl = workflowsById[id];
              if (!tpl) return null;
              return (
                <Button
                  key={tpl.id}
                  type="button"
                  variant={resolvedTplId === tpl.id ? 'soft' : 'surface'}
                  onClick={() => {
                    setTemplateId(tpl.id);
                    const nextAgents = tpl.graph.nodes.filter(isAgentWorkflowNode);
                    setNodeId(nextAgents[0]?.id ?? '');
                  }}
                  className="h-10 justify-start gap-2 rounded-xl px-3 text-[13px]"
                >
                  <Workflow className="size-3.5 shrink-0 text-workflow-text" />
                  <span className="truncate">{tpl.name}</span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[11.5px] font-medium text-muted-foreground">绑定到节点</span>
          <div className="flex flex-wrap gap-1.5">
            {agentNodes.map((n) => (
              <Button
                key={n.id}
                type="button"
                variant={resolvedNodeId === n.id ? 'soft' : 'surface'}
                size="sm"
                onClick={() => setNodeId(n.id)}
                className="h-9 rounded-xl px-3 text-[12.5px]"
              >
                {n.title}
              </Button>
            ))}
          </div>
        </div>

        <RadioGroup
          value={action}
          onValueChange={(v) => setAction(v === 'stay' ? 'stay' : 'advance')}
          className="flex flex-col gap-2"
        >
          <label
            className={cn(
              'flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-[13px] transition-colors',
              action === 'advance' ? 'border-border-strong bg-accent/50' : 'border-border bg-card',
            )}
          >
            <RadioGroupItem value="advance" />
            <span className="font-medium text-foreground">接入后立即推进下一节点</span>
          </label>
          <label
            className={cn(
              'flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-[13px] transition-colors',
              action === 'stay' ? 'border-border-strong bg-accent/50' : 'border-border bg-card',
            )}
          >
            <RadioGroupItem value="stay" />
            <span className="font-medium text-foreground">停留在当前节点</span>
          </label>
        </RadioGroup>

        <Button
          type="button"
          data-mobile-adopt-confirm
          disabled={!sessionId || !resolvedTplId || !resolvedNodeId || submitting}
          onClick={() => void handleConfirm()}
          className="h-11 w-full rounded-xl text-[13.5px] font-medium"
        >
          确认接入
        </Button>
      </div>
    </MobileBottomSheet>
  );
}
