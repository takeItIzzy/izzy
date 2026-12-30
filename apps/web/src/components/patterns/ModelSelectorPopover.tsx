import { useState } from 'react';
import type { ModelDescriptor, ProviderHealth, ProviderId, ThinkingLevel } from '@izzy/shared';
import { Brain, Check, ChevronDown, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PROVIDER_META, resolveModelDisplay } from '@/lib/providers';
import { cn } from '@/lib/utils';

export interface ModelSelectorSelection {
  readonly provider: ProviderId;
  readonly modelId: string;
  readonly thinkingLevel: ThinkingLevel;
}

export interface ModelSelectorPopoverProps {
  readonly selection: ModelSelectorSelection;
  readonly models: readonly ModelDescriptor[];
  readonly providers: readonly ProviderHealth[];
  readonly providerLocked: boolean;
  readonly side?: 'top' | 'bottom';
  readonly onSelect: (provider: ProviderId, modelId: string, thinkingLevel: ThinkingLevel) => void;
  readonly onRefreshModels: () => void;
}

export function ModelSelectorPopover({
  selection,
  models,
  providers,
  providerLocked,
  side = 'top',
  onSelect,
  onRefreshModels,
}: ModelSelectorPopoverProps) {
  const [modelOpen, setModelOpen] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);

  const {
    provider: activeProvider,
    label: activeLabel,
    thinkingOptions,
    showThinkingSelector,
    thinkingLabel: activeThinkingLabel,
  } = resolveModelDisplay(models, selection);

  const codexModels = models.filter((m) => m.provider === 'codex');
  const agyModels = models.filter((m) => m.provider === 'antigravity');
  const modelGroups = providerLocked
    ? selection.provider === 'codex'
      ? [{ id: 'codex' as const, title: PROVIDER_META.codex.name, items: codexModels }]
      : [{ id: 'antigravity' as const, title: PROVIDER_META.antigravity.name, items: agyModels }]
    : [
        { id: 'codex' as const, title: PROVIDER_META.codex.name, items: codexModels },
        { id: 'antigravity' as const, title: PROVIDER_META.antigravity.name, items: agyModels },
      ];

  return (
    <>
      <Popover open={modelOpen} onOpenChange={setModelOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-auto gap-1.5 rounded-xl px-2.5 py-1 text-[12px] font-medium text-foreground"
          >
            <span className={cn('size-1.5 rounded-full', PROVIDER_META[activeProvider].dotClass)} />
            <span>{activeLabel}</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </Button>
        </PopoverTrigger>

        <PopoverContent
          side={side}
          align="start"
          sideOffset={6}
          className="max-h-[min(20rem,var(--radix-popover-content-available-height))] w-60 gap-1 p-1.5"
        >
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
            {modelGroups.map((group) => {
              const health = providers.find((p) => p.provider === group.id);
              return (
                <div key={group.id} className="flex flex-col gap-0.5">
                  <div className="flex items-center justify-between px-2 py-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
                    <span>{group.title}</span>
                    {health && !health.available ? (
                      <span className="text-[10px] font-normal normal-case text-warning">
                        未就绪
                      </span>
                    ) : null}
                  </div>
                  {group.items.map((m) => {
                    const selected =
                      m.id === selection.modelId && m.provider === selection.provider;
                    return (
                      <Button
                        key={`${m.provider}:${m.id}`}
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          onSelect(m.provider, m.id, m.defaultThinking);
                          setModelOpen(false);
                        }}
                        className={cn(
                          'h-auto w-full justify-between rounded-lg px-2 py-1.5 text-left text-[12px] font-normal',
                          selected
                            ? 'bg-surface-active text-foreground'
                            : 'text-secondary-foreground',
                        )}
                      >
                        <span className="truncate font-medium text-foreground">{m.label}</span>
                        {selected ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
                      </Button>
                    );
                  })}
                  {group.items.length === 0 ? (
                    <div className="px-2 py-1 text-[11px] text-muted-foreground">暂无可用模型</div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="mt-0.5 shrink-0 border-t border-border pt-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onRefreshModels}
              className="h-auto w-full justify-start gap-1.5 rounded-lg px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className="size-3" />
              <span>刷新可用模型</span>
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      {showThinkingSelector ? (
        <Popover open={thinkingOpen} onOpenChange={setThinkingOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-auto gap-1 rounded-xl px-2.5 py-1 text-[12px] font-normal text-secondary-foreground hover:text-foreground"
            >
              <Brain className="size-3 text-muted-foreground" />
              <span>{activeThinkingLabel}</span>
              <ChevronDown className="size-3 text-muted-foreground" />
            </Button>
          </PopoverTrigger>

          <PopoverContent
            side={side}
            align="start"
            sideOffset={6}
            className="max-h-[min(16rem,var(--radix-popover-content-available-height))] w-40 gap-0.5 overflow-y-auto p-1.5"
          >
            {thinkingOptions.map((opt) => (
              <Button
                key={opt.id}
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  onSelect(selection.provider, selection.modelId, opt.id);
                  setThinkingOpen(false);
                }}
                className="h-auto w-full justify-between rounded-lg px-2 py-1.5 text-left text-[12px] font-normal text-foreground"
              >
                <span>{opt.label}</span>
                {selection.thinkingLevel === opt.id ? (
                  <Check className="size-3.5 text-primary" />
                ) : null}
              </Button>
            ))}
          </PopoverContent>
        </Popover>
      ) : null}
    </>
  );
}

export interface ModelSheetTriggerProps {
  readonly selection: ModelSelectorSelection;
  readonly models: readonly ModelDescriptor[];
  readonly onOpen: () => void;
}

export function ModelSheetTrigger({ selection, models, onOpen }: ModelSheetTriggerProps) {
  const { provider, label, showThinkingSelector, thinkingLabel } = resolveModelDisplay(
    models,
    selection,
  );

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={onOpen}
        className="h-8 min-w-0 shrink gap-1 rounded-xl px-2 text-[12px] font-medium text-foreground"
      >
        <span className={cn('size-1.5 shrink-0 rounded-full', PROVIDER_META[provider].dotClass)} />
        <span className="truncate">{label}</span>
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      </Button>
      {showThinkingSelector ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onOpen}
          className="h-8 shrink-0 gap-1 rounded-xl px-1.5 text-[11.5px] font-medium text-secondary-foreground"
        >
          <Brain className="size-3 text-muted-foreground" />
          <span>{thinkingLabel}</span>
        </Button>
      ) : null}
    </>
  );
}
