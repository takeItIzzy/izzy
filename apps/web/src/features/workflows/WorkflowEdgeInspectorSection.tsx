import type { WorkflowExitDef } from '@izzy/shared';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { WorkflowEdgeDef, WorkflowGraphScope } from '@/store/workflowStoreTypes';

const NO_EXIT_SENTINEL = '__default__';

export interface WorkflowEdgeInspectorSectionProps {
  readonly scope: WorkflowGraphScope;
  readonly edge: WorkflowEdgeDef;
  readonly sourceSubExits?: readonly WorkflowExitDef[];
  readonly onUpdate: (
    scope: WorkflowGraphScope,
    edgeId: string,
    patch: Partial<Omit<WorkflowEdgeDef, 'id'>>,
  ) => void;
}

export function WorkflowEdgeInspectorSection({
  scope,
  edge,
  sourceSubExits = [],
  onUpdate,
}: WorkflowEdgeInspectorSectionProps) {
  return (
    <div className="flex flex-col gap-3 px-3 py-2.5 text-[12px]">
      {sourceSubExits.length > 0 ? (
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">子流出口</span>
          <Select
            value={edge.sourceExitId ?? NO_EXIT_SENTINEL}
            onValueChange={(v) =>
              onUpdate(scope, edge.id, {
                sourceExitId: v === NO_EXIT_SENTINEL ? undefined : v,
              })
            }
          >
            <SelectTrigger size="sm" className="w-[140px] text-[12px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_EXIT_SENTINEL}>默认出口</SelectItem>
              {sourceSubExits.map((ex) => (
                <SelectItem key={ex.id} value={ex.id}>
                  {ex.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground">最大触发次数</span>
        <Input
          data-inspector-edge-max
          type="number"
          size="sm"
          min={1}
          max={20}
          value={edge.maxTraversals ?? ''}
          placeholder="不限"
          onChange={(e) => {
            const raw = e.target.value.trim();
            onUpdate(scope, edge.id, {
              maxTraversals: raw ? Math.max(1, parseInt(raw, 10) || 1) : null,
            });
          }}
          className="w-[88px] font-mono"
        />
      </div>

      {edge.maxTraversals ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-muted-foreground">达上限后行为</span>
          <RadioGroup
            value={edge.onLimitReached === 'auto_branch' ? 'auto_branch' : 'pause'}
            onValueChange={(v) => {
              if (v === 'pause' || v === 'auto_branch') {
                onUpdate(scope, edge.id, { onLimitReached: v });
              }
            }}
            aria-label="达上限后行为"
            className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5"
          >
            {(
              [
                { value: 'pause', label: '暂停交给人' },
                { value: 'auto_branch', label: '自动走其余出边' },
              ] as const
            ).map((opt) => {
              const id = `wf-edge-limit-${scope}-${edge.id}-${opt.value}`;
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
        </div>
      ) : null}
    </div>
  );
}
