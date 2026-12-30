import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useButlerStore } from '@/store/butlerStore';
import { requestMainComposerFocus } from '@/features/chat/composerFocusSignal';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  attachBadgeCanvas,
  detachBadgeCanvas,
  setBotBadgeUnread,
  setBotBadgeWorking,
  triggerBadgeSpin,
  type BadgeKind,
} from './badgeRenderer';

interface ShaderBadgeItemProps {
  kind: BadgeKind;
  label: string;
  active?: boolean;
  unread?: boolean;
  onClick: () => void;
}

const BADGE_LABEL_SHADOW_CLASS: Record<BadgeKind, string> = {
  workspace:
    '[box-shadow:0_0_0_0.5px_var(--ds-badge-label-rim),0_7px_16px_-4px_var(--ds-badge-ws-shadow-far),0_2px_5px_-1px_var(--ds-badge-ws-shadow-near),inset_0_1px_0_var(--ds-badge-label-inset)]',
  tasks:
    '[box-shadow:0_0_0_0.5px_var(--ds-badge-label-rim),0_7px_16px_-4px_var(--ds-badge-tasks-shadow-far),0_2px_5px_-1px_var(--ds-badge-tasks-shadow-near),inset_0_1px_0_var(--ds-badge-label-inset)]',
  workflows:
    '[box-shadow:0_0_0_0.5px_var(--ds-badge-label-rim),0_7px_16px_-4px_var(--ds-badge-wf-shadow-far),0_2px_5px_-1px_var(--ds-badge-wf-shadow-near),inset_0_1px_0_var(--ds-badge-label-inset)]',
  bot: '[box-shadow:0_0_0_0.5px_var(--ds-badge-label-rim),0_7px_16px_-4px_var(--ds-badge-bot-shadow-far),0_2px_5px_-1px_var(--ds-badge-bot-shadow-near),inset_0_1px_0_var(--ds-badge-label-inset)]',
};

const BADGE_LABEL_DOME_CLASS: Record<BadgeKind, string> = {
  workspace:
    '[background:radial-gradient(ellipse_at_50%_100%,var(--ds-badge-ws-dome-1)_0%,var(--ds-badge-ws-dome-2)_65%,transparent_100%)]',
  tasks:
    '[background:radial-gradient(ellipse_at_50%_100%,var(--ds-badge-tasks-dome-1)_0%,var(--ds-badge-tasks-dome-2)_65%,transparent_100%)]',
  workflows:
    '[background:radial-gradient(ellipse_at_50%_100%,var(--ds-badge-wf-dome-1)_0%,var(--ds-badge-wf-dome-2)_65%,transparent_100%)]',
  bot: '[background:radial-gradient(ellipse_at_50%_100%,var(--ds-badge-bot-dome-1)_0%,var(--ds-badge-bot-dome-2)_65%,transparent_100%)]',
};

function ShaderBadgeItem({
  kind,
  label,
  active = false,
  unread = false,
  onClick,
}: ShaderBadgeItemProps) {
  const slotRef = useRef<HTMLSpanElement>(null);
  const [labelDismissed, setLabelDismissed] = useState(false);

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;
    attachBadgeCanvas(kind, slot);
    return () => {
      detachBadgeCanvas(kind, slot);
    };
  }, [kind]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const btn = slotRef.current?.closest('.sidebar-badge-btn');
      if (btn && (btn.matches(':hover') || btn.matches(':focus-visible'))) {
        setLabelDismissed(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={unread ? `${label}（有新消息）` : label}
      aria-pressed={active}
      data-badge-kind={kind}
      data-bot-unread={kind === 'bot' && unread ? 'true' : undefined}
      data-label-dismissed={labelDismissed ? 'true' : undefined}
      onClick={onClick}
      onPointerEnter={() => {
        setLabelDismissed(false);
        triggerBadgeSpin(kind);
      }}
      onPointerLeave={() => setLabelDismissed(false)}
      onFocus={() => {
        setLabelDismissed(false);
        triggerBadgeSpin(kind);
      }}
      onBlur={() => setLabelDismissed(false)}
      className={cn(
        'sidebar-badge-btn group/badge relative h-[74px] w-[74px] shrink-0 overflow-visible rounded-[18px] border-0 bg-transparent p-0 shadow-none hover:z-30 hover:bg-transparent focus-visible:z-30 active:not-aria-[haspopup]:translate-y-0',
        active && 'is-active',
        labelDismissed && 'is-label-dismissed',
      )}
    >
      {active ? (
        <span
          aria-hidden="true"
          data-badge-active-glow={kind}
          className={cn(
            'pointer-events-none absolute bottom-[3px] left-1/2 h-[9px] w-[38px] -translate-x-1/2 rounded-full opacity-75 blur-[5px]',
            BADGE_LABEL_DOME_CLASS[kind],
          )}
        />
      ) : null}
      <span
        ref={slotRef}
        data-badge-slot={kind}
        className={cn(
          'pointer-events-none relative block h-[74px] w-[74px] shrink-0 motion-safe:transition-transform motion-safe:duration-[180ms] motion-safe:ease-out motion-safe:group-active/badge:scale-95 [&_canvas]:block [&_canvas]:h-[74px] [&_canvas]:w-[74px]',
          active && 'motion-safe:-translate-y-[2px]',
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          'sidebar-badge-label pointer-events-none absolute -bottom-[22px] left-1/2 z-20 inline-flex h-[22px] min-w-[54px] origin-top [transform:translate(-50%,0)] items-center justify-center overflow-hidden rounded-full border-0 [background:var(--ds-badge-label-bg)] px-2.5 text-[11px] leading-none font-normal tracking-[0.04em] whitespace-nowrap [color:var(--ds-badge-label-text)] opacity-0 backdrop-blur-[14px] backdrop-saturate-150 [transition:opacity_130ms_ease-out] motion-safe:[transform:translate(-50%,-5px)_scale(0.9)] motion-safe:[transition:opacity_120ms_ease-in,transform_130ms_ease-in] [@media(hover:none)]:opacity-100 motion-safe:[@media(hover:none)]:[transform:translate(-50%,0)_scale(1)]',
          BADGE_LABEL_SHADOW_CLASS[kind],
          !labelDismissed &&
            'group-hover/badge:pointer-events-auto group-hover/badge:opacity-100 group-focus-visible/badge:pointer-events-auto group-focus-visible/badge:opacity-100 motion-safe:group-hover/badge:[transform:translate(-50%,0)_scale(1)] motion-safe:group-hover/badge:[transition:opacity_150ms_ease-out,transform_300ms_linear(0,0.45_15%,1.06_40%,0.985_65%,1.005_85%,1)] motion-safe:group-focus-visible/badge:[transform:translate(-50%,0)_scale(1)] motion-safe:group-focus-visible/badge:[transition:opacity_150ms_ease-out,transform_300ms_linear(0,0.45_15%,1.06_40%,0.985_65%,1.005_85%,1)]',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -bottom-[5px] left-1/2 h-[10px] w-[88%] -translate-x-1/2 rounded-full blur-[3.5px]',
            BADGE_LABEL_DOME_CLASS[kind],
          )}
        />
        <span className="relative z-[1]">{label}</span>
      </span>
    </Button>
  );
}

export function SidebarShaderBadges() {
  const daemonStatus = useWorkbenchStore((s) => s.daemonStatus);
  const mainView = useWorkbenchStore((s) => s.mainView);
  const hasActiveWorkspace = useWorkbenchStore((s) =>
    Boolean(s.activeWorkspaceId && s.workspacesById[s.activeWorkspaceId]),
  );
  const isProvisioningDraft = useWorkbenchStore((s) =>
    Boolean(s.workspaceCreationJob && s.workspaceCreationJob.workspaceId === null),
  );
  const openDraftComposer = useWorkbenchStore((s) => s.openDraftComposer);
  const openTasksBoard = useWorkbenchStore((s) => s.openTasksBoard);
  const openWorkflowTemplates = useWorkbenchStore((s) => s.openWorkflowTemplates);
  const openButler = useWorkbenchStore((s) => s.openButler);
  const isButlerRunning = useButlerStore((s) => s.isRunning);
  const hasButlerUnread = useButlerStore((s) => s.hasUnread);

  useEffect(() => {
    setBotBadgeWorking(isButlerRunning);
    return () => {
      setBotBadgeWorking(false);
    };
  }, [isButlerRunning]);

  useEffect(() => {
    setBotBadgeUnread(hasButlerUnread);
    return () => {
      setBotBadgeUnread(false);
    };
  }, [hasButlerUnread]);

  const isWorkspaceActive =
    daemonStatus === 'ready' &&
    mainView === 'workspace' &&
    !hasActiveWorkspace &&
    !isProvisioningDraft;
  const isButlerActive = daemonStatus === 'ready' && mainView === 'butler';

  return (
    <div className="relative z-[2] flex shrink-0 items-center justify-center px-2 pt-8 pb-10">
      <div className="grid grid-cols-2 gap-9">
        <ShaderBadgeItem
          kind="workspace"
          label="工作区"
          active={isWorkspaceActive}
          onClick={() => {
            openDraftComposer();
            requestMainComposerFocus();
          }}
        />
        <ShaderBadgeItem
          kind="bot"
          label="管家"
          active={isButlerActive}
          unread={hasButlerUnread}
          onClick={openButler}
        />
        <ShaderBadgeItem
          kind="tasks"
          label="任务"
          active={mainView === 'tasks'}
          onClick={openTasksBoard}
        />
        <ShaderBadgeItem
          kind="workflows"
          label="工作流"
          active={mainView === 'workflows'}
          onClick={openWorkflowTemplates}
        />
      </div>
    </div>
  );
}
