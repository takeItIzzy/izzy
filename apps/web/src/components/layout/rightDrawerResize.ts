export const DEFAULT_SIDEBAR_WIDTH = 248;
export const SHELL_PADDING_X = 10;
export const PANEL_GAP = 10;
export const MIN_DRAWER_WIDTH = 320;
export const MIN_MAIN_WIDTH = 380;
export const COLLAPSE_OVERSHOOT_PX = 96;
export const EXPAND_DRAG_PX = 36;
export const RECOLLAPSE_PULL_PX = 48;
export const CLOSE_OVERSHOOT_PX = 96;
export const REOPEN_DRAG_PX = 36;
export const RECLOSE_PULL_PX = 48;

export interface DrawerDragState {
  readonly pointerId: number;
  readonly effectiveRightEdge: number;
  readonly maxWidth: number;
  readonly maxWidthLeftEdge: number;
  readonly minWidthLeftEdge: number;
  readonly collapseTriggerX: number;
  readonly closeTriggerX: number;
  readonly resistanceArmed: boolean;
  readonly closeResistanceArmed: boolean;
  readonly canCloseDrawer: boolean;
  readonly collapsed: boolean;
  readonly drawerClosed: boolean;
  readonly latestWidth: number;
  readonly minCollapsedClientX: number;
  readonly maxClosedClientX: number;
}

export interface DrawerDragStepResult {
  readonly nextState: DrawerDragState;
  readonly collapsed: boolean;
  readonly collapsedChanged: boolean;
  readonly drawerClosed: boolean;
  readonly drawerClosedChanged: boolean;
  readonly width: number;
  readonly resistanceProgress: number;
  readonly closeResistanceProgress: number;
  readonly isTrackingWidth: boolean;
}

export function computeMaxSplitDrawerWidth(opts: {
  readonly shellWidth: number;
  readonly sidebarOpen: boolean;
  readonly sidebarWidth: number;
}): number {
  const innerShellWidth = opts.shellWidth - SHELL_PADDING_X * 2;
  const sidebarOccupied = opts.sidebarOpen ? opts.sidebarWidth + PANEL_GAP : 0;
  const stageWidth = innerShellWidth - sidebarOccupied;
  return Math.max(MIN_DRAWER_WIDTH, Math.floor(stageWidth - MIN_MAIN_WIDTH - PANEL_GAP));
}

export function createDrawerDragState(opts: {
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
  readonly startCollapsed: boolean;
  readonly drawerRightEdge: number;
  readonly maxWidth: number;
  readonly canCloseDrawer?: boolean;
}): DrawerDragState {
  const canCloseDrawer = opts.canCloseDrawer ?? true;
  if (opts.startCollapsed) {
    const maxWidthLeftEdge = opts.drawerRightEdge - opts.maxWidth;
    const minWidthLeftEdge = opts.drawerRightEdge - MIN_DRAWER_WIDTH;
    return {
      pointerId: opts.pointerId,
      effectiveRightEdge: opts.drawerRightEdge,
      maxWidth: opts.maxWidth,
      maxWidthLeftEdge,
      minWidthLeftEdge,
      collapseTriggerX: maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX,
      closeTriggerX: minWidthLeftEdge + CLOSE_OVERSHOOT_PX,
      resistanceArmed: false,
      closeResistanceArmed: true,
      canCloseDrawer,
      collapsed: true,
      drawerClosed: false,
      latestWidth: opts.maxWidth,
      minCollapsedClientX: opts.startX,
      maxClosedClientX: opts.startX,
    };
  }

  // Anchor to the grab point so the first move produces zero width jump.
  const effectiveRightEdge = opts.startX + opts.startWidth;
  const maxWidthLeftEdge = effectiveRightEdge - opts.maxWidth;
  const minWidthLeftEdge = effectiveRightEdge - MIN_DRAWER_WIDTH;
  return {
    pointerId: opts.pointerId,
    effectiveRightEdge,
    maxWidth: opts.maxWidth,
    maxWidthLeftEdge,
    minWidthLeftEdge,
    collapseTriggerX: maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX,
    closeTriggerX: minWidthLeftEdge + CLOSE_OVERSHOOT_PX,
    resistanceArmed: true,
    closeResistanceArmed: true,
    canCloseDrawer,
    collapsed: false,
    drawerClosed: false,
    latestWidth: Math.round(opts.startWidth),
    minCollapsedClientX: opts.startX,
    maxClosedClientX: opts.startX,
  };
}

export function stepDrawerDrag(state: DrawerDragState, clientX: number): DrawerDragStepResult {
  if (state.collapsed) {
    const nextMinX = Math.min(state.minCollapsedClientX, clientX);
    if (clientX - nextMinX >= EXPAND_DRAG_PX) {
      const nextState: DrawerDragState = {
        ...state,
        collapsed: false,
        latestWidth: state.maxWidth,
        minCollapsedClientX: nextMinX,
        collapseTriggerX: Math.min(
          state.maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX,
          clientX - RECOLLAPSE_PULL_PX,
        ),
        resistanceArmed: false,
      };
      return {
        nextState,
        collapsed: false,
        collapsedChanged: true,
        drawerClosed: false,
        drawerClosedChanged: false,
        width: state.maxWidth,
        resistanceProgress: 0,
        closeResistanceProgress: 0,
        isTrackingWidth: false,
      };
    }

    return {
      nextState: { ...state, minCollapsedClientX: nextMinX },
      collapsed: true,
      collapsedChanged: false,
      drawerClosed: false,
      drawerClosedChanged: false,
      width: state.maxWidth,
      resistanceProgress: 0,
      closeResistanceProgress: 0,
      isTrackingWidth: false,
    };
  }

  if (state.drawerClosed) {
    const nextMaxX = Math.max(state.maxClosedClientX, clientX);
    if (nextMaxX - clientX >= REOPEN_DRAG_PX) {
      if (clientX <= state.minWidthLeftEdge) {
        const reopenedWidth = Math.max(
          MIN_DRAWER_WIDTH,
          Math.min(state.maxWidth, Math.round(state.effectiveRightEdge - clientX)),
        );
        const nextState: DrawerDragState = {
          ...state,
          drawerClosed: false,
          latestWidth: reopenedWidth,
          maxClosedClientX: nextMaxX,
          collapseTriggerX: state.maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX,
          closeTriggerX: state.minWidthLeftEdge + CLOSE_OVERSHOOT_PX,
          resistanceArmed: true,
          closeResistanceArmed: true,
        };
        return {
          nextState,
          collapsed: false,
          collapsedChanged: false,
          drawerClosed: false,
          drawerClosedChanged: true,
          width: reopenedWidth,
          resistanceProgress: 0,
          closeResistanceProgress: 0,
          isTrackingWidth: false,
        };
      }

      const nextState: DrawerDragState = {
        ...state,
        drawerClosed: false,
        latestWidth: MIN_DRAWER_WIDTH,
        maxClosedClientX: nextMaxX,
        closeTriggerX: Math.max(
          state.minWidthLeftEdge + CLOSE_OVERSHOOT_PX,
          clientX + RECLOSE_PULL_PX,
        ),
        closeResistanceArmed: false,
      };
      return {
        nextState,
        collapsed: false,
        collapsedChanged: false,
        drawerClosed: false,
        drawerClosedChanged: true,
        width: MIN_DRAWER_WIDTH,
        resistanceProgress: 0,
        closeResistanceProgress: 0,
        isTrackingWidth: false,
      };
    }

    return {
      nextState: { ...state, maxClosedClientX: nextMaxX },
      collapsed: false,
      collapsedChanged: false,
      drawerClosed: true,
      drawerClosedChanged: false,
      width: 0,
      resistanceProgress: 0,
      closeResistanceProgress: 0,
      isTrackingWidth: false,
    };
  }

  if (clientX >= state.maxWidthLeftEdge && clientX <= state.minWidthLeftEdge) {
    const rawWidth = Math.round(state.effectiveRightEdge - clientX);
    const clamped = Math.max(MIN_DRAWER_WIDTH, Math.min(state.maxWidth, rawWidth));
    const nextState: DrawerDragState = {
      ...state,
      latestWidth: clamped,
      collapseTriggerX: state.maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX,
      closeTriggerX: state.minWidthLeftEdge + CLOSE_OVERSHOOT_PX,
      resistanceArmed: true,
      closeResistanceArmed: true,
    };
    return {
      nextState,
      collapsed: false,
      collapsedChanged: false,
      drawerClosed: false,
      drawerClosedChanged: false,
      width: clamped,
      resistanceProgress: 0,
      closeResistanceProgress: 0,
      isTrackingWidth: true,
    };
  }

  if (clientX < state.maxWidthLeftEdge) {
    if (clientX <= state.collapseTriggerX) {
      const nextState: DrawerDragState = {
        ...state,
        collapsed: true,
        latestWidth: state.maxWidth,
        minCollapsedClientX: clientX,
        closeTriggerX: state.minWidthLeftEdge + CLOSE_OVERSHOOT_PX,
        resistanceArmed: false,
        closeResistanceArmed: true,
      };
      return {
        nextState,
        collapsed: true,
        collapsedChanged: true,
        drawerClosed: false,
        drawerClosedChanged: false,
        width: state.maxWidth,
        resistanceProgress: 0,
        closeResistanceProgress: 0,
        isTrackingWidth: false,
      };
    }

    const resistanceProgress = state.resistanceArmed
      ? Math.max(0, Math.min(1, (state.maxWidthLeftEdge - clientX) / COLLAPSE_OVERSHOOT_PX))
      : 0;
    return {
      nextState: {
        ...state,
        latestWidth: state.maxWidth,
        closeTriggerX: state.minWidthLeftEdge + CLOSE_OVERSHOOT_PX,
        closeResistanceArmed: true,
      },
      collapsed: false,
      collapsedChanged: false,
      drawerClosed: false,
      drawerClosedChanged: false,
      width: state.maxWidth,
      resistanceProgress,
      closeResistanceProgress: 0,
      isTrackingWidth: false,
    };
  }

  if (!state.canCloseDrawer) {
    return {
      nextState: {
        ...state,
        latestWidth: MIN_DRAWER_WIDTH,
        collapseTriggerX: state.maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX,
        resistanceArmed: true,
      },
      collapsed: false,
      collapsedChanged: false,
      drawerClosed: false,
      drawerClosedChanged: false,
      width: MIN_DRAWER_WIDTH,
      resistanceProgress: 0,
      closeResistanceProgress: 0,
      isTrackingWidth: true,
    };
  }

  if (clientX >= state.closeTriggerX) {
    const nextState: DrawerDragState = {
      ...state,
      drawerClosed: true,
      latestWidth: MIN_DRAWER_WIDTH,
      maxClosedClientX: clientX,
      collapseTriggerX: state.maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX,
      resistanceArmed: true,
      closeResistanceArmed: false,
    };
    return {
      nextState,
      collapsed: false,
      collapsedChanged: false,
      drawerClosed: true,
      drawerClosedChanged: true,
      width: 0,
      resistanceProgress: 0,
      closeResistanceProgress: 0,
      isTrackingWidth: false,
    };
  }

  const closeResistanceProgress = state.closeResistanceArmed
    ? Math.max(0, Math.min(1, (clientX - state.minWidthLeftEdge) / CLOSE_OVERSHOOT_PX))
    : 0;
  return {
    nextState: {
      ...state,
      latestWidth: MIN_DRAWER_WIDTH,
      collapseTriggerX: state.maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX,
      resistanceArmed: true,
    },
    collapsed: false,
    collapsedChanged: false,
    drawerClosed: false,
    drawerClosedChanged: false,
    width: MIN_DRAWER_WIDTH,
    resistanceProgress: 0,
    closeResistanceProgress,
    isTrackingWidth: false,
  };
}
