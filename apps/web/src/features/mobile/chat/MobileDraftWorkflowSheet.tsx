import type { WorkflowTemplate } from '@izzy/shared';
import { Workflow } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_IDS: readonly string[] = [];
const EMPTY_WORKFLOWS: Readonly<Record<string, WorkflowTemplate>> = {};

export interface MobileDraftWorkflowSheetProps {
  readonly open: boolean;
  readonly workflowOrder?: readonly string[];
  readonly workflowsById?: Readonly<Record<string, WorkflowTemplate>>;
  readonly selectedWorkflowId: string | null;
  readonly onSelect: (workflowId: string | null) => void;
  readonly onClose: () => void;
}

export function MobileDraftWorkflowSheet({
  open,
  workflowOrder,
  workflowsById,
  selectedWorkflowId,
  onSelect,
  onClose,
}: MobileDraftWorkflowSheetProps) {
  const storeWorkflowOrder = useWorkbenchStore((s) =>
    open && !workflowOrder ? s.workflowOrder : EMPTY_IDS,
  );
  const storeWorkflowsById = useWorkbenchStore((s) =>
    open && !workflowsById ? s.workflowsById : EMPTY_WORKFLOWS,
  );
  const resolvedOrder = workflowOrder ?? storeWorkflowOrder;
  const resolvedById = workflowsById ?? storeWorkflowsById;

  return (
    <MobileBottomSheet open={open} title="工作流" onClose={onClose}>
      <div className="flex flex-col gap-1.5">
        <Button
          type="button"
          variant={!selectedWorkflowId ? 'soft' : 'surface'}
          onClick={() => {
            onSelect(null);
            onClose();
          }}
          className="h-10 justify-start rounded-xl px-3 text-[13px]"
        >
          不使用工作流
        </Button>
        {resolvedOrder.map((id) => {
          const tpl = resolvedById[id];
          if (!tpl) return null;
          return (
            <Button
              key={tpl.id}
              type="button"
              variant={selectedWorkflowId === tpl.id ? 'soft' : 'surface'}
              onClick={() => {
                onSelect(tpl.id);
                onClose();
              }}
              className="h-10 justify-start gap-2 rounded-xl px-3 text-[13px]"
            >
              <Workflow className="size-3.5 shrink-0 text-workflow-text" />
              <span className="truncate">{tpl.name}</span>
            </Button>
          );
        })}
      </div>
    </MobileBottomSheet>
  );
}
