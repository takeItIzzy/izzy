import { useEffect } from 'react';
import { X } from 'lucide-react';
import { getDesktopBridge } from '@/api/desktopBridge';
import {
  RightDrawerExpandButton,
  useRightDrawerShell,
} from '@/components/layout/RightDrawerShellContext';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ButlerMemoryPanel } from './ButlerMemoryPanel';

export function ButlerMemoryDrawer() {
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const setRightDrawerMode = useWorkbenchStore((s) => s.setRightDrawerMode);
  const memories = useButlerStore((s) => s.memories);
  const hydrated = useButlerStore((s) => s.hydrated);
  const hydrate = useButlerStore((s) => s.hydrate);
  const addMemory = useButlerStore((s) => s.addMemory);
  const updateMemory = useButlerStore((s) => s.updateMemory);
  const removeMemory = useButlerStore((s) => s.removeMemory);

  useEffect(() => {
    if (rightDrawerMode === 'butler' && !hydrated) {
      void hydrate();
    }
  }, [hydrate, hydrated, rightDrawerMode]);

  const isDesktop = getDesktopBridge() !== null;
  const { needsTrafficLightInset } = useRightDrawerShell();

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div
        className={cn(
          'flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-4',
          isDesktop &&
            'motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
          isDesktop && rightDrawerMode === 'butler' && 'desktop-drag',
          needsTrafficLightInset && 'pl-[74px]',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <RightDrawerExpandButton />
          <h2 className="truncate text-[13.5px] font-semibold text-foreground">长期记忆</h2>
          <span className="font-mono text-[11px] font-normal text-muted-foreground tabular-nums">
            {memories.length}
          </span>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="关闭记忆抽屉"
          onClick={() => setRightDrawerMode('closed')}
          className="desktop-no-drag shrink-0 text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        <ButlerMemoryPanel
          memories={memories}
          onAddMemory={(content) => void addMemory(content)}
          onUpdateMemory={(id, content) => void updateMemory(id, content)}
          onRemoveMemory={(id) => void removeMemory(id)}
        />
      </div>
    </div>
  );
}
