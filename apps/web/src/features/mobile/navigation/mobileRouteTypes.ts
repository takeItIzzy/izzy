import type { LocalFilePreviewDescriptor } from '@izzy/shared';

export type MobilePrimaryTab = 'workspaces' | 'tasks' | 'workflows';

export type MobileStackEntry =
  | { readonly kind: 'workspace'; readonly workspaceId: string | null }
  | { readonly kind: 'artifacts'; readonly workspaceId: string }
  | { readonly kind: 'artifact_preview'; readonly workspaceId: string; readonly artifactId: string }
  | {
      readonly kind: 'local_preview';
      readonly workspaceId: string;
      readonly preview: LocalFilePreviewDescriptor;
    }
  | { readonly kind: 'browser'; readonly workspaceId: string; readonly url?: string }
  | { readonly kind: 'workflow_run'; readonly workspaceId: string; readonly runId: string }
  | { readonly kind: 'butler' };

export interface MobileRouteState {
  readonly tab: MobilePrimaryTab;
  readonly stack: readonly MobileStackEntry[];
}

export interface MobileDeepLinkTarget {
  readonly workspaceId?: string;
  readonly sessionId?: string;
  readonly workflowRunId?: string;
  readonly artifactId?: string;
  readonly view?: 'butler';
  readonly taskId?: string;
  readonly shareId?: string;
  readonly shareCommentId?: string;
}

export function getMobileStackKey(entry: MobileStackEntry): string {
  switch (entry.kind) {
    case 'workspace':
      return `ws:${entry.workspaceId ?? 'draft'}`;
    case 'artifacts':
      return `artifacts:${entry.workspaceId}`;
    case 'artifact_preview':
      return `artifact:${entry.workspaceId}:${entry.artifactId}`;
    case 'local_preview':
      return `local_preview:${entry.workspaceId}:${entry.preview.rawUrl}`;
    case 'browser':
      return `browser:${entry.workspaceId}`;
    case 'workflow_run':
      return `wf:${entry.workspaceId}:${entry.runId}`;
    case 'butler':
      return 'butler';
  }
}

export function getMobileStackLayerKey(entry: MobileStackEntry, index: number): string {
  if (entry.kind === 'workspace') return `workspace-slot-${index}`;
  if (entry.kind === 'artifact_preview') return `artifact-preview-slot-${index}`;
  if (entry.kind === 'local_preview') return `local-preview-slot-${index}`;
  return getMobileStackKey(entry);
}

export function buildMobileRouteQuery(route: MobileRouteState): string {
  const params = new URLSearchParams();
  if (route.tab !== 'workspaces') {
    params.set('tab', route.tab);
  }
  const top = route.stack[route.stack.length - 1];
  if (top) {
    if (top.kind === 'workspace' && top.workspaceId) {
      params.set('ws', top.workspaceId);
    } else if (top.kind === 'artifacts') {
      params.set('ws', top.workspaceId);
      params.set('view', 'artifacts');
    } else if (top.kind === 'artifact_preview') {
      params.set('ws', top.workspaceId);
      params.set('art', top.artifactId);
    } else if (top.kind === 'local_preview') {
      params.set('ws', top.workspaceId);
    } else if (top.kind === 'browser') {
      params.set('ws', top.workspaceId);
      params.set('view', 'browser');
    } else if (top.kind === 'workflow_run') {
      params.set('ws', top.workspaceId);
      params.set('wf', top.runId);
    } else if (top.kind === 'butler') {
      params.set('view', 'butler');
    }
  }
  const encoded = params.toString();
  return encoded ? `/?${encoded}` : '/';
}

export function parseMobileDeepLink(search: string): MobileDeepLinkTarget | null {
  const params = new URLSearchParams(search);
  const view = params.get('view')?.trim();
  if (view === 'butler') {
    return { view: 'butler' };
  }
  const taskId = params.get('task')?.trim();
  if (taskId) {
    return { taskId };
  }
  const ws = params.get('ws')?.trim();
  if (!ws) return null;
  const ses = params.get('ses')?.trim() || undefined;
  const wf = params.get('wf')?.trim() || undefined;
  const art = params.get('art')?.trim() || undefined;
  const share = params.get('share')?.trim() || undefined;
  const comment = params.get('comment')?.trim() || undefined;
  return {
    workspaceId: ws,
    ...(ses ? { sessionId: ses } : {}),
    ...(wf ? { workflowRunId: wf } : {}),
    ...(art ? { artifactId: art } : {}),
    ...(share ? { shareId: share } : {}),
    ...(comment ? { shareCommentId: comment } : {}),
  };
}

export function parseInitialMobileTab(search: string): MobilePrimaryTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'tasks' || tab === 'workflows') return tab;
  return 'workspaces';
}
