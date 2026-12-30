import type { AuraSurfaceTone } from '@/components/patterns/aura/auraSurfaceShader';
import type { WorkflowPortTone } from './WorkflowNodeCard';

export type WorkflowNodeVisualTone =
  | 'template'
  | 'pending'
  | 'running'
  | 'waiting_input'
  | 'done'
  | 'error';

export const AURA_TONE_BY_NODE_TONE: Record<WorkflowNodeVisualTone, AuraSurfaceTone> = {
  template: 'idle',
  pending: 'idle',
  running: 'running',
  waiting_input: 'waiting',
  done: 'done',
  error: 'error',
};

export const PORT_BORDER_CLASS: Record<WorkflowPortTone, string> = {
  idle: 'border-border-strong',
  active: 'border-primary/65',
  warning: 'border-warning/55',
  muted: 'border-border',
};

export const CARD_BG_CLASS: Record<WorkflowNodeVisualTone, string> = {
  running: '[background:var(--ds-wf-node-bg-active)]',
  waiting_input: '[background:var(--ds-wf-node-bg-active)]',
  error: '[background:var(--ds-wf-node-bg-done)]',
  done: '[background:var(--ds-wf-node-bg-done)]',
  pending: '[background:var(--ds-wf-node-bg-pending)]',
  template: '[background:var(--ds-wf-node-bg)]',
};

export const CARD_SELECTED_SHADOW_CLASS: Record<WorkflowNodeVisualTone, string> = {
  running: '[box-shadow:var(--ds-wf-node-shadow-sel-running)]',
  waiting_input: '[box-shadow:var(--ds-wf-node-shadow-sel-waiting)]',
  done: '[box-shadow:var(--ds-wf-node-shadow-sel-done)]',
  error: '[box-shadow:var(--ds-wf-node-shadow-sel-error)]',
  pending: '[box-shadow:var(--ds-wf-node-shadow-sel-neutral)]',
  template: '[box-shadow:var(--ds-wf-node-shadow-sel-neutral)]',
};

export const CARD_SHADOW_CLASS: Record<WorkflowNodeVisualTone, string> = {
  running: '[box-shadow:var(--ds-wf-node-shadow-running)] hover:-translate-y-0.5',
  waiting_input: '[box-shadow:var(--ds-wf-node-shadow-waiting)] hover:-translate-y-0.5',
  done: '[box-shadow:var(--ds-wf-node-shadow-done)] hover:-translate-y-0.5',
  error: '[box-shadow:var(--ds-wf-node-shadow-error)] hover:-translate-y-0.5',
  pending:
    '[box-shadow:var(--ds-wf-node-shadow)] hover:-translate-y-0.5 hover:[box-shadow:var(--ds-wf-node-shadow-hover)]',
  template:
    '[box-shadow:var(--ds-wf-node-shadow)] hover:-translate-y-0.5 hover:[box-shadow:var(--ds-wf-node-shadow-hover)]',
};

export const GLASS_VEIL_BG =
  'linear-gradient(155deg, var(--ds-wf-glass-veil-1) 0%, var(--ds-wf-glass-veil-2) 48%, var(--ds-wf-glass-veil-3) 100%)';

export const GLASS_SHEEN_BG =
  'linear-gradient(135deg, var(--ds-wf-glass-sheen-1) 0%, var(--ds-wf-glass-sheen-2) 18%, transparent 36%)';
