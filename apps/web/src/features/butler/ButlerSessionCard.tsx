import type { ButlerEntityRef } from '@izzy/shared';
import { useShallow } from 'zustand/react/shallow';
import { SessionStatusCard } from '@/components/patterns/SessionStatusCard';
import {
  resolveSessionCardViewModel,
  resolveWorkspaceCardViewModel,
  type SessionStatusCardStoreSlice,
  type SessionStatusCardViewModel,
} from '@/features/workspaces/sessionStatusCardSelector';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export type ButlerSessionCardViewModel = SessionStatusCardViewModel;
export type ButlerSessionCardStoreSlice = SessionStatusCardStoreSlice;

export function resolveButlerSessionCardModel(
  entity: ButlerEntityRef,
  state: ButlerSessionCardStoreSlice,
): ButlerSessionCardViewModel {
  if (entity.kind === 'workspace') {
    return resolveWorkspaceCardViewModel(
      entity.id,
      { title: entity.title, subtitle: entity.subtitle },
      state,
    );
  }
  return resolveSessionCardViewModel(
    entity.id,
    { title: entity.title, subtitle: entity.subtitle, workspaceId: entity.workspaceId },
    state,
  );
}

export function ButlerSessionCard({
  entity,
  mobile = false,
  onClick,
}: {
  readonly entity: ButlerEntityRef;
  readonly mobile?: boolean;
  readonly onClick: () => void;
}) {
  const vm = useWorkbenchStore(useShallow((s) => resolveButlerSessionCardModel(entity, s)));

  return (
    <SessionStatusCard
      auraId={`butler-${entity.kind}-${entity.id}`}
      status={vm.status}
      statusLabel={vm.statusLabel}
      directoryLabel={vm.directoryLabel}
      title={vm.title}
      preview={vm.preview}
      footerMeta={vm.footerMeta}
      onClick={onClick}
      className={cn('w-full', mobile ? 'max-w-full' : 'max-w-[min(92%,420px)]')}
    />
  );
}
