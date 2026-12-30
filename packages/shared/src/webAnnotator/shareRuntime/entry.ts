import type { PublicShareComment, PublicShareMeta } from '../../domain/share';
import type { WebElementAnchor, WebElementRect } from '../../domain/webAnnotation';
import type { AnnotatorPageEvent, PagePinDescriptor } from '../protocol';
import { createPageAnnotatorController } from '../runtime/pageRuntime';
import { createActionTrailRecorder } from './actionTrailRecorder';
import { ShareApiClient } from './shareApiClient';
import { createShareDockView } from './shareDockView';

interface SnapshotHelperFn {
  (
    rect: WebElementRect,
    viewport: { readonly width: number; readonly height: number },
    accentColor: string,
  ): Promise<{ readonly blob: Blob; readonly width: number; readonly height: number } | null>;
}

interface ShareRuntimeGlobal {
  __izzyShareRuntimeInstalled?: boolean;
  __izzyCaptureElementSnapshot?: SnapshotHelperFn;
}

const POLL_INTERVAL_MS = 8_000;

function currentRoute(): string {
  try {
    return `${window.location.pathname}${window.location.search}${window.location.hash}` || '/';
  } catch {
    return '/';
  }
}

function loadSnapshotHelper(): Promise<SnapshotHelperFn | null> {
  const g = globalThis as unknown as ShareRuntimeGlobal;
  if (typeof g.__izzyCaptureElementSnapshot === 'function') {
    return Promise.resolve(g.__izzyCaptureElementSnapshot);
  }
  return new Promise((resolve) => {
    const existing = document.querySelector('script[data-izzy-snapshot-helper]');
    if (existing) {
      existing.addEventListener('load', () => resolve(g.__izzyCaptureElementSnapshot ?? null), {
        once: true,
      });
      existing.addEventListener('error', () => resolve(null), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = '/__izzy_share__/snapshot-helper.js';
    script.async = true;
    script.setAttribute('data-izzy-snapshot-helper', 'true');
    script.onload = () => resolve(g.__izzyCaptureElementSnapshot ?? null);
    script.onerror = () => resolve(null);
    (document.head ?? document.documentElement).appendChild(script);
  });
}

function installShareRuntime(): void {
  const g = globalThis as unknown as ShareRuntimeGlobal;
  if (g.__izzyShareRuntimeInstalled) return;
  g.__izzyShareRuntimeInstalled = true;

  const api = new ShareApiClient();
  const palette = api.visitorPalette;
  let meta: PublicShareMeta | null = null;
  let comments: PublicShareComment[] = [];
  let matchedElementKeys = new Set<string>();
  let hasMatchSnapshot = false;
  let annotateMode = false;
  let pendingAnchor: WebElementAnchor | null = null;
  let pendingSnapshot: { blob: Blob; width: number; height: number } | null = null;
  let pendingSnapshotUrl: string | undefined;
  let draftSeq = 0;

  const revokeDraftUrl = () => {
    if (pendingSnapshotUrl) {
      URL.revokeObjectURL(pendingSnapshotUrl);
      pendingSnapshotUrl = undefined;
    }
  };

  let dock!: ReturnType<typeof createShareDockView>;
  const recorder = createActionTrailRecorder({
    doc: document,
    win: window,
    getOwnHosts: () => (dock ? [dock.host] : []),
  });

  const renderDockComments = () => {
    dock.setComments(comments, currentRoute(), {
      matchedElementKeys: hasMatchSnapshot ? matchedElementKeys : undefined,
      currentArtifactVersionId: meta?.artifactVersionId,
      targetKind: meta?.targetKind,
    });
  };

  const syncPins = () => {
    const route = currentRoute();
    const visible = comments.filter((c) => !c.routePath || c.routePath === route);
    const byKey = new Map<string, PublicShareComment[]>();
    for (const c of visible) {
      const bucket = byKey.get(c.anchor.elementKey) ?? [];
      bucket.push(c);
      byKey.set(c.anchor.elementKey, bucket);
    }
    const pins: PagePinDescriptor[] = [...byKey.entries()].map(([elementKey, list]) => {
      const first = list[0]!;
      return {
        elementKey,
        selector: first.anchor.selector,
        count: list.length,
        pinAnchorRatio: first.anchor.pinAnchorRatio,
        variant: 'external',
        label: list.length > 1 ? String(list.length) : first.authorName.slice(0, 1).toUpperCase(),
        color: first.authorColor ?? palette.accent,
        expectedTagName: first.anchor.tagName,
        expectedTextExcerpt: first.anchor.textExcerpt,
      };
    });
    annotator.handleCommand({ type: 'sync_pins', pins });
    renderDockComments();
  };

  const handleAnnotatorEvent = (ev: AnnotatorPageEvent) => {
    if (ev.type === 'escape_pressed') {
      if (pendingAnchor) {
        pendingAnchor = null;
        pendingSnapshot = null;
        revokeDraftUrl();
        dock.showDraftPopover(null);
        annotator.handleCommand({ type: 'set_locked', elementKey: null });
        return;
      }
      if (annotateMode) {
        setMode(false);
      }
      return;
    }
    if (ev.type === 'element_picked') {
      const seq = ++draftSeq;
      pendingAnchor = ev.anchor;
      pendingSnapshot = null;
      revokeDraftUrl();
      dock.showDraftPopover({
        anchor: ev.anchor,
        routePath: currentRoute(),
        pageTitle: document.title,
      });
      void loadSnapshotHelper().then((captureFn) => {
        if (!captureFn || draftSeq !== seq || !pendingAnchor) return;
        void captureFn(ev.anchor.rect, ev.anchor.viewport, palette.accent).then((captured) => {
          if (!captured || draftSeq !== seq || !pendingAnchor) return;
          pendingSnapshot = captured;
          pendingSnapshotUrl = URL.createObjectURL(captured.blob);
          dock.setDraftSnapshot(pendingSnapshotUrl);
        });
      });
      return;
    }
    if (ev.type === 'pin_hover_enter' || ev.type === 'pin_clicked') {
      const matched = comments.filter((c) => c.anchor.elementKey === ev.elementKey);
      dock.showPinHover(matched, ev.pinRect);
      return;
    }
    if (ev.type === 'pins_match_state') {
      matchedElementKeys = new Set(ev.matchedElementKeys);
      hasMatchSnapshot = true;
      renderDockComments();
      return;
    }
    if (ev.type === 'pin_hover_leave' || ev.type === 'scroll_or_resize') {
      dock.showPinHover([], null);
    }
  };

  const annotator = createPageAnnotatorController({
    doc: document,
    win: window,
    emit: handleAnnotatorEvent,
    getIgnoredHosts: () => (dock ? [dock.host] : []),
  });
  annotator.handleCommand({
    type: 'set_theme',
    colors: {
      accent: palette.accent,
      accentForeground: '#ffffff',
      accentSoft: palette.accentSoft,
    },
  });

  const setMode = (enabled: boolean) => {
    annotateMode = enabled;
    dock.setAnnotateMode(enabled);
    annotator.handleCommand({ type: 'set_mode', enabled });
    if (enabled) {
      void loadSnapshotHelper();
    } else {
      pendingAnchor = null;
      pendingSnapshot = null;
      revokeDraftUrl();
      dock.showDraftPopover(null);
      annotator.handleCommand({ type: 'set_locked', elementKey: null });
    }
  };

  dock = createShareDockView(document, window, {
    palette,
    onSetMode: setMode,
    getAuthorName: () => api.getAuthorName(),
    setAuthorName: (name) => api.setAuthorName(name),
    onCancelDraft: () => {
      draftSeq += 1;
      pendingAnchor = null;
      pendingSnapshot = null;
      revokeDraftUrl();
      dock.showDraftPopover(null);
      annotator.handleCommand({ type: 'set_locked', elementKey: null });
    },
    onSubmitDraft: async (text, authorName) => {
      if (!pendingAnchor) return;
      const created = await api.submitComment({
        authorName,
        authorColor: palette.accent,
        text,
        routePath: currentRoute(),
        pageTitle: document.title,
        artifactVersionId: meta?.artifactVersionId,
        anchor: pendingAnchor,
        actionTrail: recorder.getSteps(),
        snapshot: pendingSnapshot,
      });
      comments = [...comments, created];
      pendingAnchor = null;
      pendingSnapshot = null;
      revokeDraftUrl();
      dock.showDraftPopover(null);
      annotator.handleCommand({ type: 'set_locked', elementKey: null });
      syncPins();
    },
    onSelectComment: (comment) => {
      const route = currentRoute();
      if (comment.routePath && comment.routePath !== route && meta?.targetKind === 'local_server') {
        window.location.href = comment.routePath;
        return;
      }
      if (!hasMatchSnapshot || matchedElementKeys.has(comment.anchor.elementKey)) {
        annotator.handleCommand({
          type: 'focus_pin',
          elementKey: comment.anchor.elementKey,
          selector: comment.anchor.selector,
          expectedTagName: comment.anchor.tagName,
          expectedTextExcerpt: comment.anchor.textExcerpt,
        });
        return;
      }
      if (comment.snapshotUrl) {
        dock.showSnapshotPreview(comment);
        return;
      }
      const isStaleVersion = Boolean(
        meta?.targetKind === 'artifact_html' &&
          meta.artifactVersionId &&
          comment.artifactVersionId &&
          comment.artifactVersionId !== meta.artifactVersionId,
      );
      dock.showNotice(
        isStaleVersion ? '页面已更新，原标注元素在当前版本未找到' : '当前页面未找到该元素',
      );
    },
    onDeleteComment: async (commentId) => {
      await api.deleteComment(commentId);
      comments = comments.filter((c) => c.id !== commentId);
      syncPins();
    },
  });

  const refresh = async () => {
    const next = await api.fetchComments();
    if (next) {
      comments = next;
      syncPins();
    }
  };

  void api.fetchMeta().then((m) => {
    meta = m;
    if (m) {
      dock.setAllowComments(m.allowComments);
      renderDockComments();
    }
  });
  void refresh();

  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void refresh();
    }
  }, POLL_INTERVAL_MS);

  window.addEventListener('popstate', syncPins);
  window.addEventListener('hashchange', syncPins);
  window.addEventListener('beforeunload', () => {
    window.clearInterval(timer);
    revokeDraftUrl();
    recorder.destroy();
    annotator.destroy();
    dock.destroy();
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.documentElement) {
    installShareRuntime();
  } else {
    document.addEventListener('DOMContentLoaded', installShareRuntime, { once: true });
  }
}
