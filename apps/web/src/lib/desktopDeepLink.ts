import { parseMobileDeepLink } from '@/features/mobile/navigation/mobileRouteTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

function extractSearch(urlOrSearch: string): string {
  const trimmed = urlOrSearch.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('?')) return trimmed;
  try {
    return new URL(trimmed, 'http://127.0.0.1').search;
  } catch {
    const q = trimmed.indexOf('?');
    return q >= 0 ? trimmed.slice(q) : '';
  }
}

export function applyDesktopDeepLink(urlOrSearch: string): void {
  const target = parseMobileDeepLink(extractSearch(urlOrSearch));
  if (!target) return;
  const state = useWorkbenchStore.getState();

  if (target.view === 'butler') {
    state.openButler();
    return;
  }

  if (target.taskId) {
    state.openTasksBoard();
    if (state.tasksById[target.taskId]) {
      state.openTaskDrawer(target.taskId);
    }
    return;
  }

  if (!target.workspaceId || !state.workspacesById[target.workspaceId]) return;
  const workspaceId = target.workspaceId;

  if (target.workflowRunId && state.workflowRunsById[target.workflowRunId]) {
    void state.selectWorkspace(workspaceId).then(() => {
      useWorkbenchStore.getState().selectWorkflowRunTab(workspaceId, target.workflowRunId!);
    });
    return;
  }

  void state.selectWorkspace(workspaceId).then(() => {
    const s = useWorkbenchStore.getState();
    if (target.shareId) {
      const share = s.sharesById[target.shareId];
      if (share) {
        if (target.shareCommentId) {
          s.setHighlightedShareCommentId(target.shareCommentId);
        }
        if (share.target.kind === 'artifact_html') {
          s.openArtifactInDrawer(share.target.artifactId);
          s.setOpenCommentsShareForSurface(`artifact:${share.target.artifactId}`, share.id);
          return;
        }
        s.setRightDrawerMode('browser');
        s.setOpenCommentsShareForSurface(`browser:${workspaceId}`, share.id);
        void s.loadShareComments(share.id).then(() => {
          const latest = useWorkbenchStore.getState();
          const c = latest.commentsByShareId[share.id]?.find((x) => x.id === target.shareCommentId);
          if (share.target.kind === 'local_server' && c?.routePath) {
            const path = c.routePath.startsWith('/') ? c.routePath : `/${c.routePath}`;
            latest.openUrlInBrowser(`http://127.0.0.1:${share.target.port}${path}`);
          }
        });
        return;
      }
    }
    if (target.sessionId && s.sessionsById[target.sessionId]) {
      void s.selectSessionTab(workspaceId, target.sessionId);
    }
  });
}
