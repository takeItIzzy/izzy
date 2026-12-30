import type { ReactNode } from 'react';
import type { MentionKind } from '@izzy/shared';

export interface MentionCandidateItem {
  readonly kind: MentionKind;
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly statusDotClass: string;
  readonly muted?: boolean;
  readonly badgeLabel?: string;
  readonly badgeClassName?: string;
  readonly metaLabel?: string;
  readonly groupLabel?: string;
}

export interface MentionSource {
  readonly kind: MentionKind;
  readonly label: string;
  readonly getCandidates: (query: string) => readonly MentionCandidateItem[];
}

export interface MentionEditorHandle {
  focus: () => void;
  insertTriggerAtCaret: () => void;
}

export interface MentionEditorProps {
  readonly value: string;
  readonly onChange: (nextSerialized: string) => void;
  readonly sources: readonly MentionSource[];
  readonly renderPill: (
    ref: { readonly kind: MentionKind; readonly id: string },
    opts: { readonly removable: boolean; readonly onRemove: () => void },
  ) => ReactNode;
  readonly placeholder: string;
  readonly disabled?: boolean;
  readonly onSubmit: (meta: { readonly metaOrCtrl: boolean }) => void;
  readonly onPasteFiles: (files: File[]) => void;
  readonly className?: string;
}
