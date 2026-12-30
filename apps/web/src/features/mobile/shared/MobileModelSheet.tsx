import type { ProviderId, ThinkingLevel } from '@izzy/shared';
import { Check, Lock, RefreshCw } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { getThinkingLabel, PROVIDER_META, resolveModelDisplay } from '@/lib/providers';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface MobileModelSheetProps {
  readonly open: boolean;
  readonly selection: {
    readonly provider: ProviderId;
    readonly modelId: string;
    readonly thinkingLevel: ThinkingLevel;
  };
  readonly providerLocked: boolean;
  readonly onSelect: (provider: ProviderId, modelId: string, thinkingLevel: ThinkingLevel) => void;
  readonly onClose: () => void;
}

export function MobileModelSheet({
  open,
  selection,
  providerLocked,
  onSelect,
  onClose,
}: MobileModelSheetProps) {
  const models = useWorkbenchStore((s) => s.models);
  const providers = useWorkbenchStore((s) => s.providers);
  const refreshModels = useWorkbenchStore((s) => s.refreshModels);

  const { thinkingOptions } = resolveModelDisplay(models, selection);
  const groups = (['codex', 'antigravity'] as const)
    .filter((id) => !providerLocked || id === selection.provider)
    .map((id) => ({
      id,
      title: PROVIDER_META[id].name,
      items: models.filter((m) => m.provider === id),
      available: providers.find((p) => p.provider === id)?.available ?? true,
    }));

  return (
    <MobileBottomSheet open={open} title="模型与思考强度" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            {providerLocked ? (
              <>
                <Lock className="size-3" />
                <span>首轮已锁定 {PROVIDER_META[selection.provider].name}</span>
              </>
            ) : (
              <span>选择模型</span>
            )}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void refreshModels()}
            className="h-7 gap-1 text-[11.5px]"
          >
            <RefreshCw className="size-3" />
            <span>刷新</span>
          </Button>
        </div>

        {groups.map((group) => (
          <div key={group.id} className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              <span>{group.title}</span>
              {!group.available ? (
                <span className="font-normal normal-case text-warning">未就绪</span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              {group.items.map((m) => {
                const selected = m.provider === selection.provider && m.id === selection.modelId;
                return (
                  <Button
                    key={`${m.provider}:${m.id}`}
                    type="button"
                    variant={selected ? 'soft' : 'surface'}
                    onClick={() => {
                      onSelect(m.provider, m.id, m.defaultThinking);
                      if (m.thinkingOptions.length === 0) onClose();
                    }}
                    className="h-11 w-full justify-between rounded-xl px-3 text-[13.5px] font-medium"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          'size-2 shrink-0 rounded-full',
                          PROVIDER_META[m.provider].dotClass,
                        )}
                      />
                      <span className="truncate">{m.label}</span>
                    </span>
                    {selected ? <Check className="size-4 shrink-0 text-primary-text" /> : null}
                  </Button>
                );
              })}
            </div>
          </div>
        ))}

        {thinkingOptions.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              思考强度
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {thinkingOptions.map((opt) => {
                const active = opt.id === selection.thinkingLevel;
                return (
                  <Button
                    key={opt.id}
                    type="button"
                    variant={active ? 'default' : 'surface'}
                    onClick={() => {
                      onSelect(selection.provider, selection.modelId, opt.id);
                      onClose();
                    }}
                    className="h-10 rounded-xl text-[12.5px] font-medium"
                  >
                    {opt.label || getThinkingLabel(opt.id)}
                  </Button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </MobileBottomSheet>
  );
}
