import { createContext, useContext } from 'react';
import { PanelLeftOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface RightDrawerShellContextValue {
  readonly mainCollapsed: boolean;
  readonly needsTrafficLightInset: boolean;
  readonly isDesktop: boolean;
  readonly isResizing: boolean;
  readonly expandMainLabel: string;
  readonly onExpandMain: (() => void) | null;
}

const DEFAULT_CONTEXT_VALUE: RightDrawerShellContextValue = {
  mainCollapsed: false,
  needsTrafficLightInset: false,
  isDesktop: false,
  isResizing: false,
  expandMainLabel: '展开对话区域',
  onExpandMain: null,
};

export const RightDrawerShellContext =
  createContext<RightDrawerShellContextValue>(DEFAULT_CONTEXT_VALUE);

export function useRightDrawerShell(): RightDrawerShellContextValue {
  return useContext(RightDrawerShellContext);
}

export interface RightDrawerExpandButtonProps {
  readonly variant?: 'header' | 'floating';
  readonly size?: 'icon-sm' | 'icon-xs';
  readonly className?: string;
}

export function RightDrawerExpandButton({
  variant = 'header',
  size = 'icon-sm',
  className,
}: RightDrawerExpandButtonProps) {
  const { mainCollapsed, needsTrafficLightInset, expandMainLabel, onExpandMain } =
    useRightDrawerShell();

  if (!mainCollapsed || !onExpandMain) return null;

  if (variant === 'floating') {
    return (
      <Button
        type="button"
        variant="surface"
        size="icon-sm"
        title={expandMainLabel}
        aria-label={expandMainLabel}
        data-expand-main-button=""
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onExpandMain();
        }}
        className={cn(
          'desktop-no-drag absolute top-2.5 z-20 text-secondary-foreground hover:text-foreground motion-safe:transition-[left,opacity] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
          needsTrafficLightInset ? 'left-[74px]' : 'left-2.5',
          className,
        )}
      >
        <PanelLeftOpen className="size-4" />
      </Button>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size={size}
      title={expandMainLabel}
      aria-label={expandMainLabel}
      data-expand-main-button=""
      onClick={onExpandMain}
      className={cn(
        'desktop-no-drag shrink-0 text-secondary-foreground hover:text-foreground motion-safe:transition-opacity motion-safe:duration-[var(--ds-duration-fast)]',
        className,
      )}
    >
      <PanelLeftOpen className={size === 'icon-xs' ? 'size-3.5' : 'size-4'} />
    </Button>
  );
}
