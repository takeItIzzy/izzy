import { useMemo, useState } from 'react';
import { GitBranch } from 'lucide-react';
import { ShellCapsuleButton } from '@/components/patterns/ShellCapsuleButton';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export function WorktreeQuotaPopover() {
  const [open, setOpen] = useState(false);
  const workspaceOrder = useWorkbenchStore((s) => s.workspaceOrder);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const maxWorktrees = useWorkbenchStore((s) => s.maxWorktrees);
  const selectWorkspace = useWorkbenchStore((s) => s.selectWorkspace);

  const activeWorktrees = useMemo(
    () =>
      workspaceOrder
        .map((id) => workspacesById[id])
        .filter((w): w is NonNullable<typeof w> =>
          Boolean(w && w.status === 'active' && w.worktreeState === 'active'),
        )
        .sort((a, b) => a.lastUsedAt - b.lastUsedAt),
    [workspaceOrder, workspacesById],
  );

  const count = activeWorktrees.length;
  const nearFull = count >= maxWorktrees - 2;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ShellCapsuleButton
          shape="pill"
          className={cn(
            'gap-1 font-mono text-[11px]',
            nearFull && 'text-warning hover:text-warning aria-expanded:text-warning',
          )}
        >
          <GitBranch className="size-3" />
          <span>
            {count}/{maxWorktrees}
          </span>
        </ShellCapsuleButton>
      </PopoverTrigger>

      <PopoverContent side="top" align="start" sideOffset={6} className="w-60 p-3 text-[12px]">
        <div className="flex items-center justify-between px-1 pb-1.5 text-[11px] font-medium text-muted-foreground">
          <span>Worktrees</span>
          <span className="font-mono">
            {count}/{maxWorktrees}
          </span>
        </div>

        <div className="flex max-h-44 flex-col gap-0.5 overflow-y-auto border-t border-border pt-1">
          {activeWorktrees.map((w) => (
            <Button
              key={w.id}
              variant="ghost"
              size="xs"
              onClick={() => {
                void selectWorkspace(w.id);
                setOpen(false);
              }}
              className="h-auto w-full justify-between gap-2 px-2 py-1.5 text-left text-[11.5px] font-normal text-foreground"
            >
              <span className="truncate">{w.title}</span>
              {w.dirtyFilesCount > 0 ? (
                <span className="size-1.5 shrink-0 rounded-full bg-warning" />
              ) : null}
            </Button>
          ))}
          {activeWorktrees.length === 0 ? (
            <div className="px-2 py-2 text-[11px] text-muted-foreground">无活跃 Worktree</div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
