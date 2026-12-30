import { useState } from 'react';
import { Brain, PanelLeftOpen, Settings } from 'lucide-react';
import { getDesktopBridge } from '@/api/desktopBridge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PROVIDER_META } from '@/lib/providers';
import { cn } from '@/lib/utils';
import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ButlerAvatarCanvas } from './ButlerAvatarCanvas';
import { ButlerDispatchModelPicker } from './ButlerDispatchModelPicker';

export function ButlerHeader() {
  const [settingsOpen, setSettingsOpen] = useState(false);

  const sidebarOpen = useWorkbenchStore((s) => s.sidebarOpen);
  const toggleSidebar = useWorkbenchStore((s) => s.toggleSidebar);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const setRightDrawerMode = useWorkbenchStore((s) => s.setRightDrawerMode);
  const models = useWorkbenchStore((s) => s.models);
  const providers = useWorkbenchStore((s) => s.providers);
  const refreshModels = useWorkbenchStore((s) => s.refreshModels);

  const isRunning = useButlerStore((s) => s.isRunning);
  const memoryCount = useButlerStore((s) => s.memoryCount);
  const dispatchModel = useButlerStore((s) => s.dispatchModel);
  const updateDispatchModel = useButlerStore((s) => s.updateDispatchModel);

  const memoryOpen = rightDrawerMode === 'butler';
  const isDesktop = getDesktopBridge() !== null;

  return (
    <header
      className={cn(
        'flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4',
        isDesktop &&
          'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
        isDesktop && !sidebarOpen && 'pl-[74px]',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {!sidebarOpen ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title="展开侧边栏"
            aria-label="展开侧边栏"
            onClick={toggleSidebar}
            className="desktop-no-drag shrink-0 text-secondary-foreground hover:text-foreground"
          >
            <PanelLeftOpen className="size-4" />
          </Button>
        ) : null}

        <ButlerAvatarCanvas size={32} mode={isRunning ? 'working' : 'idle'} interactive />
        <h1 className="shrink-0 text-[13.5px] font-semibold text-foreground">管家</h1>
      </div>

      <div className="desktop-no-drag flex shrink-0 items-center gap-2">
        <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="设置"
              title="设置"
              className={cn(
                'gap-1.5 text-xs',
                settingsOpen
                  ? 'font-semibold text-foreground [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] hover:[background:var(--ds-segmented-thumb-bg)] hover:text-foreground'
                  : 'text-secondary-foreground hover:text-foreground',
              )}
            >
              <Settings className="size-3.5" />
              <span>设置</span>
              {dispatchModel ? (
                <span
                  data-dispatch-model-dot=""
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    PROVIDER_META[dispatchModel.provider].dotClass,
                  )}
                />
              ) : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side="bottom"
            align="end"
            sideOffset={6}
            className="max-h-[min(26rem,var(--radix-popover-content-available-height))] w-72 p-2.5"
          >
            <ButlerDispatchModelPicker
              dispatchModel={dispatchModel}
              models={models}
              providers={providers}
              onSelect={(next) => void updateDispatchModel(next)}
              onRefreshModels={() => void refreshModels()}
            />
          </PopoverContent>
        </Popover>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={memoryOpen}
          title={memoryOpen ? '收起长期记忆' : `长期记忆 (${memoryCount})`}
          aria-label={`长期记忆 ${memoryCount}`}
          onClick={() => setRightDrawerMode(memoryOpen ? 'closed' : 'butler')}
          className={cn(
            'gap-1.5 text-xs',
            memoryOpen
              ? 'font-semibold text-foreground [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] hover:[background:var(--ds-segmented-thumb-bg)] hover:text-foreground'
              : 'text-secondary-foreground hover:text-foreground',
          )}
        >
          <Brain className="size-3.5" />
          <span>记忆</span>
          <span className="font-mono text-[10.5px] font-normal text-muted-foreground tabular-nums">
            {memoryCount}
          </span>
        </Button>
      </div>
    </header>
  );
}
