import type { ButlerModelConfig, ModelDescriptor, ProviderHealth } from '@izzy/shared';
import { Check, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getThinkingLabel, PROVIDER_META, resolveModelDisplay } from '@/lib/providers';
import { cn } from '@/lib/utils';

export interface ButlerDispatchModelPickerProps {
  readonly dispatchModel: ButlerModelConfig | null;
  readonly models: readonly ModelDescriptor[];
  readonly providers: readonly ProviderHealth[];
  readonly mobile?: boolean;
  readonly onSelect: (next: ButlerModelConfig | null) => void;
  readonly onRefreshModels: () => void;
}

export function ButlerDispatchModelPicker({
  dispatchModel,
  models,
  providers,
  mobile = false,
  onSelect,
  onRefreshModels,
}: ButlerDispatchModelPickerProps) {
  const groups = (['codex', 'antigravity'] as const).map((id) => ({
    id,
    title: PROVIDER_META[id].name,
    items: models.filter((m) => m.provider === id),
    health: providers.find((p) => p.provider === id),
  }));

  const thinkingDisplay = dispatchModel ? resolveModelDisplay(models, dispatchModel) : null;
  const isAuto = dispatchModel === null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-center justify-between gap-2 px-0.5">
        <span className={cn('font-semibold text-foreground', mobile ? 'text-[13px]' : 'text-xs')}>
          派发会话模型
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onRefreshModels}
          className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
        >
          <RefreshCw className="size-3" />
          <span>刷新</span>
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
        <Button
          type="button"
          variant={mobile ? (isAuto ? 'soft' : 'surface') : 'ghost'}
          size={mobile ? 'default' : 'xs'}
          onClick={() => onSelect(null)}
          className={cn(
            'w-full justify-between text-left',
            mobile
              ? 'h-11 rounded-xl px-3 text-[13.5px] font-medium'
              : cn(
                  'h-auto rounded-lg px-2 py-1.5 text-[12px] font-medium',
                  isAuto ? 'bg-surface-active text-foreground' : 'text-secondary-foreground',
                ),
          )}
        >
          <span className="truncate">跟随工作区</span>
          {isAuto ? (
            <Check
              className={cn(
                'shrink-0',
                mobile ? 'size-4 text-primary-text' : 'size-3.5 text-primary',
              )}
            />
          ) : null}
        </Button>

        {groups.map((group) => (
          <div key={group.id} className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
              <span>{group.title}</span>
              {group.health && !group.health.available ? (
                <span className="text-[10px] font-normal normal-case text-warning">未就绪</span>
              ) : null}
            </div>
            <div className="flex flex-col gap-0.5">
              {group.items.map((m) => {
                const selected =
                  dispatchModel?.provider === m.provider && dispatchModel?.modelId === m.id;
                return (
                  <Button
                    key={`${m.provider}:${m.id}`}
                    type="button"
                    variant={mobile ? (selected ? 'soft' : 'surface') : 'ghost'}
                    size={mobile ? 'default' : 'xs'}
                    onClick={() =>
                      onSelect({
                        provider: m.provider,
                        modelId: m.id,
                        thinkingLevel: selected ? dispatchModel.thinkingLevel : m.defaultThinking,
                      })
                    }
                    className={cn(
                      'w-full justify-between text-left',
                      mobile
                        ? 'h-11 rounded-xl px-3 text-[13.5px] font-medium'
                        : cn(
                            'h-auto rounded-lg px-2 py-1.5 text-[12px] font-normal',
                            selected
                              ? 'bg-surface-active text-foreground'
                              : 'text-secondary-foreground',
                          ),
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          'shrink-0 rounded-full',
                          mobile ? 'size-2' : 'size-1.5',
                          PROVIDER_META[m.provider].dotClass,
                        )}
                      />
                      <span className={cn('truncate', !mobile && 'font-medium text-foreground')}>
                        {m.label}
                      </span>
                    </span>
                    {selected ? (
                      <Check
                        className={cn(
                          'shrink-0',
                          mobile ? 'size-4 text-primary-text' : 'size-3.5 text-primary',
                        )}
                      />
                    ) : null}
                  </Button>
                );
              })}
              {group.items.length === 0 ? (
                <div className="px-2 py-1 text-[11px] text-muted-foreground">暂无可用模型</div>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {dispatchModel && thinkingDisplay?.showThinkingSelector ? (
        <div className="flex shrink-0 flex-col gap-1.5 border-t border-border pt-2">
          <span className="px-0.5 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
            思考强度
          </span>
          <div className={mobile ? 'grid grid-cols-3 gap-1.5' : 'flex flex-wrap gap-1'}>
            {thinkingDisplay.thinkingOptions.map((opt) => {
              const active = opt.id === dispatchModel.thinkingLevel;
              return (
                <Button
                  key={opt.id}
                  type="button"
                  variant={mobile ? (active ? 'default' : 'surface') : active ? 'soft' : 'ghost'}
                  size={mobile ? 'default' : 'xs'}
                  onClick={() => onSelect({ ...dispatchModel, thinkingLevel: opt.id })}
                  className={
                    mobile
                      ? 'h-10 rounded-xl text-[12.5px] font-medium'
                      : cn(
                          'h-7 rounded-lg px-2.5 text-[11.5px] font-medium',
                          active
                            ? 'bg-primary-soft text-primary-text'
                            : 'text-secondary-foreground',
                        )
                  }
                >
                  {opt.label || getThinkingLabel(opt.id)}
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
