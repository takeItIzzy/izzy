import type { ProviderId, ThinkingLevel } from '@izzy/shared';
import {
  ModelSelectorPopover,
  type ModelSelectorSelection,
} from '@/components/patterns/ModelSelectorPopover';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export type ModelSelection = ModelSelectorSelection;

export interface ComposerModelControlsProps {
  selection: ModelSelection;
  providerLocked: boolean;
  isCenteredDraft: boolean;
  onChangeModel: (provider: ProviderId, modelId: string, thinkingLevel: ThinkingLevel) => void;
}

export function ComposerModelControls({
  selection,
  providerLocked,
  isCenteredDraft,
  onChangeModel,
}: ComposerModelControlsProps) {
  const models = useWorkbenchStore((s) => s.models);
  const providers = useWorkbenchStore((s) => s.providers);
  const refreshModels = useWorkbenchStore((s) => s.refreshModels);

  return (
    <ModelSelectorPopover
      selection={selection}
      models={models}
      providers={providers}
      providerLocked={providerLocked}
      side={isCenteredDraft ? 'bottom' : 'top'}
      onSelect={onChangeModel}
      onRefreshModels={() => void refreshModels()}
    />
  );
}
