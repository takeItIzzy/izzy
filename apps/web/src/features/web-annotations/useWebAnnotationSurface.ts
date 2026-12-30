import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AnnotatorPageEvent, PagePinDescriptor, WebAnnotationSource } from '@izzy/shared';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  countWorkspaceScreenshots,
  MAX_WEB_SCREENSHOTS_PER_WORKSPACE,
  revokeDraftWebScreenshot,
} from '@/store/webAnnotationStoreSlice';
import type { DraftWebAnnotationGroup } from '@/store/webAnnotationStoreTypes';
import type {
  HoveredWebAnnotationPin,
  PendingWebAnnotationPick,
  WebAnnotatorTransport,
} from './annotatorTypes';
import { normalizeAnnotatorUrl, translatePageRectToHost } from './coordinateUtils';
import { captureSurfaceElementScreenshot, readAnnotatorThemeColors } from './surfaceCaptureHelper';

const EMPTY_GROUPS: readonly DraftWebAnnotationGroup[] = [];
const HOVER_CLOSE_DELAY_MS = 180;
const LAYER_STEP_CAPTURE_DEBOUNCE_MS = 180;

export interface UseWebAnnotationSurfaceOptions {
  readonly workspaceKey: string;
  readonly source: WebAnnotationSource;
  readonly transport: WebAnnotatorTransport;
  readonly isActive: boolean;
  /** Optional readiness token (e.g. active webContentsId or browser URL) triggering re-sync. */
  readonly syncToken?: string | number | null;
  /** Optional external review pins merged with draft pins in a single sync_pins command. */
  readonly extraPins?: readonly PagePinDescriptor[];
  /** Optional mapper converting proxy page URLs back to canonical URLs for pin matching and agent prompts. */
  readonly normalizeEventUrl?: (rawUrl: string) => string;
  /** Disables automatic hover-leave dismissal (used on touch devices where pin details open in a sheet). */
  readonly disableHoverDismiss?: boolean;
}

const EMPTY_EXTRA_PINS: readonly PagePinDescriptor[] = [];

export function useWebAnnotationSurface(opts: UseWebAnnotationSurfaceOptions) {
  const {
    workspaceKey,
    source,
    transport,
    isActive,
    syncToken,
    extraPins = EMPTY_EXTRA_PINS,
    normalizeEventUrl,
    disableHoverDismiss = false,
  } = opts;
  const theme = useWorkbenchStore((s) => s.theme);
  const workspaceGroups =
    useWorkbenchStore((s) => s.webAnnotationsByWorkspace[workspaceKey]) ?? EMPTY_GROUPS;
  const addWebAnnotationComment = useWorkbenchStore((s) => s.addWebAnnotationComment);
  const deleteWebAnnotationComment = useWorkbenchStore((s) => s.deleteWebAnnotationComment);
  const clearSourceWebAnnotations = useWorkbenchStore((s) => s.clearSourceWebAnnotations);

  const [annotateMode, setAnnotateMode] = useState(false);
  const [pendingPick, setPendingPick] = useState<PendingWebAnnotationPick | null>(null);
  const [hoveredPin, setHoveredPin] = useState<HoveredWebAnnotationPin | null>(null);
  const [readySeq, setReadySeq] = useState(0);

  const pickSeqRef = useRef(0);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const layerCaptureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captureWaitersRef = useRef<Map<string, () => void>>(new Map());
  const pendingPickRef = useRef<PendingWebAnnotationPick | null>(null);
  const annotateModeRef = useRef(annotateMode);
  const sourceRef = useRef(source);
  const workspaceGroupsRef = useRef(workspaceGroups);
  const normalizeEventUrlRef = useRef(normalizeEventUrl);
  const disableHoverDismissRef = useRef(disableHoverDismiss);

  useEffect(() => {
    pendingPickRef.current = pendingPick;
    annotateModeRef.current = annotateMode;
    sourceRef.current = source;
    workspaceGroupsRef.current = workspaceGroups;
    normalizeEventUrlRef.current = normalizeEventUrl;
    disableHoverDismissRef.current = disableHoverDismiss;
  });

  const sourceGroups = useMemo(
    () => workspaceGroups.filter((g) => g.source.sourceKey === source.sourceKey),
    [workspaceGroups, source.sourceKey],
  );

  const visiblePins = useMemo<PagePinDescriptor[]>(() => {
    const activeBrowserUrl = source.kind === 'browser' ? normalizeAnnotatorUrl(source.url) : null;
    const filtered =
      activeBrowserUrl !== null
        ? sourceGroups.filter(
            (g) =>
              g.source.kind === 'browser' &&
              normalizeAnnotatorUrl(g.source.url) === activeBrowserUrl,
          )
        : sourceGroups;
    const draftPins = filtered.map((g) => ({
      elementKey: g.anchor.elementKey,
      selector: g.anchor.selector,
      count: g.comments.length,
      pinAnchorRatio: g.anchor.pinAnchorRatio,
    }));
    return extraPins.length === 0 ? draftPins : [...draftPins, ...extraPins];
  }, [extraPins, source, sourceGroups]);

  const sourceCommentCount = useMemo(
    () => sourceGroups.reduce((sum, g) => sum + g.comments.length, 0),
    [sourceGroups],
  );

  const clearHoverTimer = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      globalThis.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const clearLayerCaptureTimer = useCallback(() => {
    if (layerCaptureTimerRef.current !== null) {
      globalThis.clearTimeout(layerCaptureTimerRef.current);
      layerCaptureTimerRef.current = null;
    }
  }, []);

  const discardPendingPick = useCallback(
    (unlock = true) => {
      pickSeqRef.current += 1;
      clearLayerCaptureTimer();
      const cur = pendingPickRef.current;
      if (cur && !cur.reusedExistingScreenshot) {
        revokeDraftWebScreenshot(cur.screenshot);
      }
      pendingPickRef.current = null;
      setPendingPick(null);
      if (unlock) {
        transport.sendCommand({ type: 'set_locked', elementKey: null });
      }
    },
    [clearLayerCaptureTimer, transport],
  );

  const exitAnnotateMode = useCallback(() => {
    discardPendingPick(true);
    setHoveredPin(null);
    setAnnotateMode(false);
    transport.sendCommand({ type: 'set_mode', enabled: false });
  }, [discardPendingPick, transport]);

  const toggleAnnotateMode = useCallback(() => {
    if (!transport.supported) return;
    if (annotateModeRef.current) {
      exitAnnotateMode();
      return;
    }
    setHoveredPin(null);
    setAnnotateMode(true);
  }, [exitAnnotateMode, transport.supported]);

  const handleClearSource = useCallback(() => {
    discardPendingPick(true);
    clearHoverTimer();
    setHoveredPin(null);
    clearSourceWebAnnotations(workspaceKey, source.sourceKey);
  }, [
    clearHoverTimer,
    clearSourceWebAnnotations,
    discardPendingPick,
    source.sourceKey,
    workspaceKey,
  ]);

  const handleEscapeAction = useCallback(() => {
    if (pendingPickRef.current) {
      discardPendingPick(true);
      return;
    }
    if (annotateModeRef.current) {
      exitAnnotateMode();
    }
  }, [discardPendingPick, exitAnnotateMode]);

  // Reset transient annotation UI when surface deactivates or switches source.
  const prevActiveKeyRef = useRef(`${workspaceKey}:${source.sourceKey}`);
  useEffect(() => {
    const nextKey = `${workspaceKey}:${source.sourceKey}`;
    const sourceChanged = prevActiveKeyRef.current !== nextKey;
    prevActiveKeyRef.current = nextKey;
    if (!isActive || sourceChanged) {
      clearHoverTimer();
      setHoveredPin(null);
      discardPendingPick(true);
      if (annotateModeRef.current) {
        setAnnotateMode(false);
        transport.sendCommand({ type: 'set_mode', enabled: false });
      }
    }
  }, [clearHoverTimer, discardPendingPick, isActive, source.sourceKey, transport, workspaceKey]);

  // Clean up lingering object URLs and hover timers on unmount.
  useEffect(
    () => () => {
      clearHoverTimer();
      clearLayerCaptureTimer();
      const cur = pendingPickRef.current;
      if (cur && !cur.reusedExistingScreenshot) {
        revokeDraftWebScreenshot(cur.screenshot);
      }
    },
    [clearHoverTimer, clearLayerCaptureTimer],
  );

  // Sync theme, mode, and pins whenever state or page readiness changes.
  useEffect(() => {
    if (!transport.supported) return;
    transport.sendCommand({ type: 'set_theme', colors: readAnnotatorThemeColors() });
  }, [readySeq, syncToken, theme, transport]);

  useEffect(() => {
    if (!transport.supported) return;
    transport.sendCommand({ type: 'sync_pins', pins: visiblePins });
  }, [readySeq, syncToken, transport, visiblePins]);

  useEffect(() => {
    if (!transport.supported) return;
    transport.sendCommand({ type: 'set_mode', enabled: isActive && annotateMode });
  }, [annotateMode, isActive, readySeq, syncToken, transport]);

  // Listen to page events from Transport.
  useEffect(() => {
    if (!transport.supported) return;
    return transport.subscribe((event: AnnotatorPageEvent) => {
      if (event.type === 'ready') {
        setReadySeq((seq) => seq + 1);
        return;
      }
      if (event.type === 'capture_ready') {
        const waiter = captureWaitersRef.current.get(event.elementKey);
        if (waiter) {
          captureWaitersRef.current.delete(event.elementKey);
          waiter();
        }
        return;
      }
      if (event.type === 'escape_pressed') {
        handleEscapeAction();
        return;
      }
      if (event.type === 'scroll_or_resize') {
        clearHoverTimer();
        setHoveredPin(null);
        return;
      }
      if (event.type === 'pin_hover_enter') {
        clearHoverTimer();
        const el = transport.getViewportElement();
        if (!el) return;
        setHoveredPin({
          elementKey: event.elementKey,
          hostRect: translatePageRectToHost(el.getBoundingClientRect(), event.pinRect),
        });
        return;
      }
      if (event.type === 'pin_hover_leave') {
        if (disableHoverDismissRef.current) return;
        clearHoverTimer();
        hoverCloseTimerRef.current = globalThis.setTimeout(() => {
          hoverCloseTimerRef.current = null;
          setHoveredPin((cur) => (cur?.elementKey === event.elementKey ? null : cur));
        }, HOVER_CLOSE_DELAY_MS);
        return;
      }
      if (event.type === 'pin_clicked') {
        clearHoverTimer();
        const el = transport.getViewportElement();
        if (!el) return;
        setHoveredPin({
          elementKey: event.elementKey,
          hostRect: translatePageRectToHost(el.getBoundingClientRect(), event.pinRect),
        });
        return;
      }
      if (event.type === 'element_picked') {
        clearHoverTimer();
        clearLayerCaptureTimer();
        setHoveredPin(null);
        const curPending = pendingPickRef.current;
        if (curPending && !curPending.reusedExistingScreenshot) {
          revokeDraftWebScreenshot(curPending.screenshot);
        }
        const pickId = ++pickSeqRef.current;
        const viewportEl = transport.getViewportElement();
        const hostRect = viewportEl
          ? translatePageRectToHost(viewportEl.getBoundingClientRect(), event.anchor.rect)
          : event.anchor.rect;
        const curSource = sourceRef.current;
        const rawUrl = event.url || (curSource.kind === 'browser' ? curSource.url : '');
        const mappedUrl =
          normalizeEventUrlRef.current && rawUrl ? normalizeEventUrlRef.current(rawUrl) : rawUrl;
        const effectiveSource: WebAnnotationSource =
          curSource.kind === 'browser'
            ? { ...curSource, url: mappedUrl, title: event.title || curSource.title }
            : curSource;
        const allGroups = workspaceGroupsRef.current;
        const existingGroup = allGroups.find(
          (g) =>
            g.source.sourceKey === effectiveSource.sourceKey &&
            g.anchor.elementKey === event.anchor.elementKey,
        );
        const existingShot = existingGroup?.screenshot;
        const hasAnyCapture = Boolean(transport.captureRegion || transport.captureElementSnapshot);
        const canCapture =
          !existingShot &&
          hasAnyCapture &&
          countWorkspaceScreenshots(allGroups) < MAX_WEB_SCREENSHOTS_PER_WORKSPACE;

        const openDraft = (screenshot: PendingWebAnnotationPick['screenshot'], reused: boolean) => {
          if (pickSeqRef.current !== pickId) {
            if (!reused) revokeDraftWebScreenshot(screenshot);
            return;
          }
          const nextPick: PendingWebAnnotationPick = {
            pickId,
            source: effectiveSource,
            anchor: event.anchor,
            hostRect,
            ...(event.pickStack ? { pickStack: event.pickStack } : {}),
            ...(screenshot ? { screenshot } : {}),
            reusedExistingScreenshot: reused,
          };
          pendingPickRef.current = nextPick;
          setPendingPick(nextPick);
        };

        const attachShot = (captured: PendingWebAnnotationPick['screenshot']) => {
          if (!captured || pickSeqRef.current !== pickId || !pendingPickRef.current) {
            revokeDraftWebScreenshot(captured);
            return;
          }
          const updated = {
            ...pendingPickRef.current,
            screenshot: captured,
            reusedExistingScreenshot: false,
          };
          pendingPickRef.current = updated;
          setPendingPick(updated);
        };

        const runCapture = () =>
          captureSurfaceElementScreenshot({
            transport,
            anchor: event.anchor,
            captureWaiters: captureWaitersRef.current,
          });

        if (!canCapture) {
          openDraft(existingShot, Boolean(existingShot));
          return;
        }
        if (event.isLayerStep || !transport.captureRegion) {
          openDraft(undefined, false);
          const delay = event.isLayerStep ? LAYER_STEP_CAPTURE_DEBOUNCE_MS : 0;
          if (delay > 0) {
            layerCaptureTimerRef.current = globalThis.setTimeout(() => {
              layerCaptureTimerRef.current = null;
              if (pickSeqRef.current === pickId) void runCapture().then(attachShot);
            }, delay);
          } else {
            void runCapture().then(attachShot);
          }
          return;
        }
        void runCapture().then((captured) => openDraft(captured, false));
      }
    });
  }, [clearHoverTimer, clearLayerCaptureTimer, handleEscapeAction, transport]);

  // Host-side Escape handling when focus is inside Izzy host UI (outside iframe/webview).
  useEffect(() => {
    if (!isActive || (!annotateMode && !pendingPick)) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        handleEscapeAction();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [annotateMode, handleEscapeAction, isActive, pendingPick]);

  const handleSaveComment = useCallback(
    (commentText: string) => {
      const cur = pendingPickRef.current;
      const trimmed = commentText.trim();
      if (!cur || !trimmed) return;
      addWebAnnotationComment({
        workspaceKey,
        source: cur.source,
        anchor: cur.anchor,
        commentText: trimmed,
        screenshot: cur.reusedExistingScreenshot ? undefined : cur.screenshot,
      });
      pendingPickRef.current = null;
      setPendingPick(null);
      transport.sendCommand({ type: 'set_locked', elementKey: null });
    },
    [addWebAnnotationComment, transport, workspaceKey],
  );

  const hoveredGroup = useMemo(() => {
    if (!hoveredPin) return null;
    return sourceGroups.find((g) => g.anchor.elementKey === hoveredPin.elementKey) ?? null;
  }, [hoveredPin, sourceGroups]);

  const handleDeleteHoveredComment = useCallback(
    (groupId: string, commentId: string) => {
      deleteWebAnnotationComment(workspaceKey, groupId, commentId);
    },
    [deleteWebAnnotationComment, workspaceKey],
  );

  const stepPickLayer = useCallback(
    (delta: 1 | -1) => transport.sendCommand({ type: 'step_pick_layer', delta }),
    [transport],
  );
  const selectPickLayer = useCallback(
    (index: number) => transport.sendCommand({ type: 'select_pick_layer', index }),
    [transport],
  );
  const dismissHoveredPin = useCallback(() => {
    clearHoverTimer();
    setHoveredPin(null);
  }, [clearHoverTimer]);

  return {
    supported: transport.supported,
    annotateMode,
    sourceCommentCount,
    pendingPick,
    hoveredPin,
    hoveredGroup,
    toggleAnnotateMode,
    clearSourceAnnotations: handleClearSource,
    savePendingComment: handleSaveComment,
    cancelPendingPick: () => discardPendingPick(true),
    stepPickLayer,
    selectPickLayer,
    dismissHoveredPin,
    deleteHoveredComment: handleDeleteHoveredComment,
    keepHoverPopoverOpen: clearHoverTimer,
    scheduleCloseHoverPopover: () => {
      if (disableHoverDismissRef.current) return;
      clearHoverTimer();
      hoverCloseTimerRef.current = globalThis.setTimeout(() => {
        hoverCloseTimerRef.current = null;
        setHoveredPin(null);
      }, HOVER_CLOSE_DELAY_MS);
    },
  };
}
