import { isAgentWorkflowNode } from '@izzy/shared';
import { useRef, useState } from 'react';
import { Check, ChevronDown, MessageSquare, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface DraftWorkflowPickerProps {
  readonly composerKey: string;
  readonly onAfterSelect?: () => void;
}

export function DraftWorkflowPicker({ composerKey, onAfterSelect }: DraftWorkflowPickerProps) {
  const [open, setOpen] = useState(false);
  const selectedRef = useRef(false);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const selectedId = useWorkbenchStore((s) => s.draftWorkflowIdByComposerKey[composerKey] ?? null);
  const setDraftWorkflowId = useWorkbenchStore((s) => s.setDraftWorkflowId);

  if (workflowOrder.length === 0) return null;
  const selected = selectedId ? workflowsById[selectedId] : undefined;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="surface"
          size="sm"
          data-draft-workflow-picker
          className="shrink-0 gap-1.5 rounded-md px-2.5 text-xs font-medium shadow-none active:translate-y-0"
        >
          {selected ? (
            <Workflow className="size-3.5 shrink-0 text-workflow-text" />
          ) : (
            <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="max-w-[160px] truncate">{selected ? selected.name : '普通会话'}</span>
          <ChevronDown
            className={cn(
              'size-3 shrink-0 text-muted-foreground/75 transition-transform duration-150',
              open && 'rotate-180',
            )}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={6}
        onCloseAutoFocus={(e) => {
          if (!selectedRef.current) return;
          selectedRef.current = false;
          e.preventDefault();
          onAfterSelect?.();
        }}
        className="w-[260px] gap-0.5 rounded-xl p-1.5"
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            selectedRef.current = true;
            setDraftWorkflowId(composerKey, null);
            setOpen(false);
          }}
          className={cn(
            'h-8 w-full justify-between gap-2 rounded-lg px-2.5 text-[12px] font-normal',
            !selectedId && 'bg-surface-active text-foreground',
          )}
        >
          <span className="flex items-center gap-2">
            <MessageSquare className="size-3.5 text-muted-foreground" />
            <span>普通会话</span>
          </span>
          {!selectedId ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
        </Button>
        <Separator className="my-0.5" />
        <div className="px-2.5 py-1 text-[10.5px] font-medium text-muted-foreground">
          工作流模板
        </div>
        <div className="flex flex-col gap-0.5">
          {workflowOrder.map((id) => {
            const tpl = workflowsById[id];
            if (!tpl) return null;
            return (
              <Button
                key={tpl.id}
                type="button"
                variant="ghost"
                size="sm"
                data-pick-draft-workflow={tpl.id}
                onClick={() => {
                  selectedRef.current = true;
                  setDraftWorkflowId(composerKey, tpl.id);
                  setOpen(false);
                }}
                className={cn(
                  'h-8 w-full justify-between gap-2 rounded-lg px-2.5 text-[12px] font-normal',
                  selectedId === tpl.id && 'bg-surface-active font-medium text-foreground',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Workflow className="size-3.5 shrink-0 text-workflow-text" />
                  <span className="truncate">{tpl.name}</span>
                </span>
                <span className="shrink-0 text-[10.5px] text-muted-foreground">
                  {tpl.graph.nodes[0] && isAgentWorkflowNode(tpl.graph.nodes[0])
                    ? tpl.graph.nodes[0].mode === 'auto'
                      ? '自动首节点'
                      : '人工首节点'
                    : '子流首节点'}
                </span>
              </Button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function DraftWorkflowChainPreview({ composerKey }: DraftWorkflowPickerProps) {
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const selectedId = useWorkbenchStore((s) => s.draftWorkflowIdByComposerKey[composerKey] ?? null);
  const selected = selectedId ? workflowsById[selectedId] : undefined;
  if (!selected) return null;

  return (
    <div
      data-draft-workflow-preview
      className="mb-2 flex flex-wrap items-center gap-1.5 px-1 text-[11.5px] text-muted-foreground"
    >
      {selected.graph.nodes.map((node, idx) => (
        <div key={node.id} className="inline-flex items-center gap-1.5">
          <span className={cn(idx === 0 && 'font-medium text-foreground')}>{node.title}</span>
          {idx < selected.graph.nodes.length - 1 ? <span aria-hidden="true">→</span> : null}
        </div>
      ))}
    </div>
  );
}
