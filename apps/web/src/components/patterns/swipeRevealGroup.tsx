import { createContext, useEffect, useState, type ReactNode } from 'react';

export interface SwipeRevealRowHandle {
  readonly close: () => void;
}

export interface InternalRowHandle extends SwipeRevealRowHandle {
  readonly isOpen: () => boolean;
  readonly containsNode: (node: Node | null) => boolean;
}

export interface SwipeRevealGroupController {
  readonly register: (id: string, handle: InternalRowHandle) => () => void;
  readonly notifyOpening: (id: string) => void;
  readonly notifyClosed: (id: string) => void;
  readonly closeAll: () => void;
}

interface PendingDismiss {
  pointerId: number;
  startX: number;
  startY: number;
  timer: number | null;
}

interface GroupInternals {
  readonly handles: Map<string, InternalRowHandle>;
  openId: string | null;
  pendingDismiss: PendingDismiss | null;
  clearPendingDismiss: () => void;
  findActiveOpenHandle: () => InternalRowHandle | null;
}

const groupInternalsMap = new WeakMap<SwipeRevealGroupController, GroupInternals>();

export const SwipeRevealGroupContext = createContext<SwipeRevealGroupController | null>(null);

export function getSwipeRevealGroupInternals(
  controller: SwipeRevealGroupController,
): GroupInternals | undefined {
  return groupInternalsMap.get(controller);
}

function createSwipeRevealGroupController(): SwipeRevealGroupController {
  const internals: GroupInternals = {
    handles: new Map(),
    openId: null,
    pendingDismiss: null,
    clearPendingDismiss() {
      if (internals.pendingDismiss?.timer != null)
        window.clearTimeout(internals.pendingDismiss.timer);
      internals.pendingDismiss = null;
    },
    findActiveOpenHandle() {
      if (internals.openId) {
        const current = internals.handles.get(internals.openId);
        if (current?.isOpen()) return current;
        internals.openId = null;
      }
      for (const [id, handle] of internals.handles) {
        if (handle.isOpen()) {
          internals.openId = id;
          return handle;
        }
      }
      return null;
    },
  };

  const controller: SwipeRevealGroupController = {
    register(id, handle) {
      internals.handles.set(id, handle);
      return () => {
        if (internals.handles.get(id) === handle) internals.handles.delete(id);
        if (internals.openId === id) internals.openId = null;
      };
    },
    notifyOpening(id) {
      if (internals.openId && internals.openId !== id)
        internals.handles.get(internals.openId)?.close();
      internals.openId = id;
    },
    notifyClosed(id) {
      if (internals.openId === id) internals.openId = null;
    },
    closeAll() {
      if (internals.openId) {
        internals.handles.get(internals.openId)?.close();
        internals.openId = null;
      }
      for (const handle of internals.handles.values()) {
        if (handle.isOpen()) handle.close();
      }
    },
  };

  groupInternalsMap.set(controller, internals);
  return controller;
}

export function useSwipeRevealGroupController(): SwipeRevealGroupController {
  const [controller] = useState(createSwipeRevealGroupController);
  return controller;
}

export interface SwipeRevealGroupProps {
  readonly controller?: SwipeRevealGroupController;
  readonly children: ReactNode;
}

export function SwipeRevealGroup({ controller, children }: SwipeRevealGroupProps) {
  const [fallbackController] = useState(createSwipeRevealGroupController);
  const activeController = controller ?? fallbackController;

  useEffect(() => {
    const internals = groupInternalsMap.get(activeController);
    if (!internals) return;

    const onPointerDown = (e: PointerEvent) => {
      const active = internals.findActiveOpenHandle();
      if (!active) return;
      const target = e.target instanceof Node ? e.target : null;
      if (active.containsNode(target)) return;

      active.close();
      internals.openId = null;
      internals.clearPendingDismiss();
      internals.pendingDismiss = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        timer: null,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      const pending = internals.pendingDismiss;
      if (!pending || pending.pointerId !== e.pointerId) return;
      const dx = e.clientX - pending.startX;
      const dy = e.clientY - pending.startY;
      if (Math.hypot(dx, dy) > 8) {
        internals.clearPendingDismiss();
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (internals.pendingDismiss?.pointerId === e.pointerId) {
        internals.clearPendingDismiss();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const pending = internals.pendingDismiss;
      if (!pending || pending.pointerId !== e.pointerId) return;
      if (pending.timer !== null) window.clearTimeout(pending.timer);
      pending.timer = window.setTimeout(() => {
        if (internals.pendingDismiss === pending) {
          internals.clearPendingDismiss();
        }
      }, 400);
    };

    const onClickCapture = (e: globalThis.MouseEvent) => {
      if (internals.pendingDismiss !== null) {
        internals.clearPendingDismiss();
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const active = internals.findActiveOpenHandle();
      if (!active) return;
      const target = e.target instanceof Node ? e.target : null;
      if (active.containsNode(target)) return;

      active.close();
      internals.openId = null;
      e.preventDefault();
      e.stopPropagation();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const active = internals.findActiveOpenHandle();
      if (!active) return;
      active.close();
      internals.openId = null;
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    document.addEventListener('pointercancel', onPointerCancel, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      internals.clearPendingDismiss();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('pointercancel', onPointerCancel, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('click', onClickCapture, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [activeController]);

  return (
    <SwipeRevealGroupContext.Provider value={activeController}>
      {children}
    </SwipeRevealGroupContext.Provider>
  );
}
