import { describe, expect, it } from 'vitest';
import {
  CLOSE_OVERSHOOT_PX,
  COLLAPSE_OVERSHOOT_PX,
  computeMaxSplitDrawerWidth,
  createDrawerDragState,
  EXPAND_DRAG_PX,
  MIN_DRAWER_WIDTH,
  MIN_MAIN_WIDTH,
  PANEL_GAP,
  RECLOSE_PULL_PX,
  REOPEN_DRAG_PX,
  SHELL_PADDING_X,
  stepDrawerDrag,
} from '../rightDrawerResize';

describe('rightDrawerResize', () => {
  it('computes max split drawer width with sidebar open, closed, and narrow viewports', () => {
    // 1440 - 20 (shell padding) - (248 + 10) (sidebar + gap) - 380 (min main) - 10 (drawer gap) = 772
    expect(
      computeMaxSplitDrawerWidth({ shellWidth: 1440, sidebarOpen: true, sidebarWidth: 248 }),
    ).toBe(1440 - SHELL_PADDING_X * 2 - (248 + PANEL_GAP) - MIN_MAIN_WIDTH - PANEL_GAP);

    // Without sidebar: 1440 - 20 - 380 - 10 = 1030
    expect(
      computeMaxSplitDrawerWidth({ shellWidth: 1440, sidebarOpen: false, sidebarWidth: 248 }),
    ).toBe(1440 - SHELL_PADDING_X * 2 - MIN_MAIN_WIDTH - PANEL_GAP);

    // Narrow viewport clamps to MIN_DRAWER_WIDTH
    expect(
      computeMaxSplitDrawerWidth({ shellWidth: 600, sidebarOpen: true, sidebarWidth: 248 }),
    ).toBe(MIN_DRAWER_WIDTH);
  });

  it('tracks width smoothly inside split range with zero grab-offset jump', () => {
    const state = createDrawerDragState({
      pointerId: 1,
      startX: 980,
      startWidth: 440,
      startCollapsed: false,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });

    const atStart = stepDrawerDrag(state, 980);
    expect(atStart.collapsed).toBe(false);
    expect(atStart.collapsedChanged).toBe(false);
    expect(atStart.isTrackingWidth).toBe(true);
    expect(atStart.width).toBe(440);
    expect(atStart.resistanceProgress).toBe(0);

    const narrower = stepDrawerDrag(atStart.nextState, state.minWidthLeftEdge);
    expect(narrower.width).toBe(MIN_DRAWER_WIDTH);
    expect(narrower.isTrackingWidth).toBe(true);
    expect(narrower.drawerClosed).toBe(false);
    expect(narrower.closeResistanceProgress).toBe(0);

    const atMax = stepDrawerDrag(narrower.nextState, state.maxWidthLeftEdge);
    expect(atMax.width).toBe(772);
    expect(atMax.collapsed).toBe(false);
    expect(atMax.resistanceProgress).toBe(0);
    expect(atMax.closeResistanceProgress).toBe(0);
  });

  it('pauses with resistance progress in overshoot zone and collapses past threshold', () => {
    const state = createDrawerDragState({
      pointerId: 1,
      startX: 980,
      startWidth: 440,
      startCollapsed: false,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });
    const maxLeft = state.maxWidthLeftEdge;

    const midPause = stepDrawerDrag(state, maxLeft - COLLAPSE_OVERSHOOT_PX / 2);
    expect(midPause.collapsed).toBe(false);
    expect(midPause.collapsedChanged).toBe(false);
    expect(midPause.isTrackingWidth).toBe(false);
    expect(midPause.width).toBe(772);
    expect(midPause.resistanceProgress).toBeCloseTo(0.5);

    const justBefore = stepDrawerDrag(midPause.nextState, maxLeft - COLLAPSE_OVERSHOOT_PX + 1);
    expect(justBefore.collapsed).toBe(false);
    expect(justBefore.resistanceProgress).toBeGreaterThan(0.95);

    const triggered = stepDrawerDrag(justBefore.nextState, maxLeft - COLLAPSE_OVERSHOOT_PX);
    expect(triggered.collapsed).toBe(true);
    expect(triggered.collapsedChanged).toBe(true);
    expect(triggered.width).toBe(772);
    expect(triggered.resistanceProgress).toBe(0);
  });

  it('supports jitter-safe re-expand and hysteresis when reversing before release', () => {
    const initial = createDrawerDragState({
      pointerId: 1,
      startX: 980,
      startWidth: 440,
      startCollapsed: false,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });
    const collapseX = initial.maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX;
    const collapsed = stepDrawerDrag(initial, collapseX);
    expect(collapsed.collapsed).toBe(true);

    // Small rightward jitter stays collapsed
    const jitter = stepDrawerDrag(collapsed.nextState, collapseX + EXPAND_DRAG_PX - 1);
    expect(jitter.collapsed).toBe(true);
    expect(jitter.collapsedChanged).toBe(false);

    // Moving further left updates anchor so a subsequent short pull still needs EXPAND_DRAG_PX
    const deeper = stepDrawerDrag(jitter.nextState, collapseX - 20);
    expect(deeper.collapsed).toBe(true);
    const shortBack = stepDrawerDrag(deeper.nextState, collapseX - 20 + EXPAND_DRAG_PX - 1);
    expect(shortBack.collapsed).toBe(true);

    // Pulling >= EXPAND_DRAG_PX un-collapses back to maxWidth without arming resistance immediately
    const expanded = stepDrawerDrag(deeper.nextState, collapseX - 20 + EXPAND_DRAG_PX);
    expect(expanded.collapsed).toBe(false);
    expect(expanded.collapsedChanged).toBe(true);
    expect(expanded.width).toBe(772);

    // Slight reversal left stays expanded due to RECOLLAPSE_PULL_PX hysteresis
    const slightLeft = stepDrawerDrag(expanded.nextState, collapseX - 20 + EXPAND_DRAG_PX - 10);
    expect(slightLeft.collapsed).toBe(false);
    expect(slightLeft.resistanceProgress).toBe(0);

    // Continuing right into split zone resumes 1:1 tracking and re-arms resistance
    const tracking = stepDrawerDrag(slightLeft.nextState, initial.maxWidthLeftEdge + 50);
    expect(tracking.collapsed).toBe(false);
    expect(tracking.isTrackingWidth).toBe(true);
    expect(tracking.width).toBe(722);
    expect(tracking.nextState.resistanceArmed).toBe(true);
  });

  it('expands from an already-collapsed state and transitions into split resizing', () => {
    const start = createDrawerDragState({
      pointerId: 2,
      startX: 258,
      startWidth: 772,
      startCollapsed: true,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });
    expect(start.collapsed).toBe(true);
    expect(start.maxWidthLeftEdge).toBe(658);

    const stayCollapsed = stepDrawerDrag(start, 258 + EXPAND_DRAG_PX - 1);
    expect(stayCollapsed.collapsed).toBe(true);

    const expanded = stepDrawerDrag(stayCollapsed.nextState, 258 + EXPAND_DRAG_PX);
    expect(expanded.collapsed).toBe(false);
    expect(expanded.collapsedChanged).toBe(true);
    expect(expanded.width).toBe(772);

    const resized = stepDrawerDrag(expanded.nextState, 730);
    expect(resized.collapsed).toBe(false);
    expect(resized.isTrackingWidth).toBe(true);
    expect(resized.width).toBe(700);
  });

  it('snaps at MIN_DRAWER_WIDTH with resistance progress and closes past CLOSE_OVERSHOOT_PX', () => {
    const state = createDrawerDragState({
      pointerId: 3,
      startX: 980,
      startWidth: 440,
      startCollapsed: false,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });
    const minLeft = state.minWidthLeftEdge;

    const midClose = stepDrawerDrag(state, minLeft + CLOSE_OVERSHOOT_PX / 2);
    expect(midClose.drawerClosed).toBe(false);
    expect(midClose.drawerClosedChanged).toBe(false);
    expect(midClose.isTrackingWidth).toBe(false);
    expect(midClose.width).toBe(MIN_DRAWER_WIDTH);
    expect(midClose.closeResistanceProgress).toBeCloseTo(0.5);

    const justBefore = stepDrawerDrag(midClose.nextState, minLeft + CLOSE_OVERSHOOT_PX - 1);
    expect(justBefore.drawerClosed).toBe(false);
    expect(justBefore.width).toBe(MIN_DRAWER_WIDTH);
    expect(justBefore.closeResistanceProgress).toBeGreaterThan(0.95);

    const triggered = stepDrawerDrag(justBefore.nextState, minLeft + CLOSE_OVERSHOOT_PX);
    expect(triggered.drawerClosed).toBe(true);
    expect(triggered.drawerClosedChanged).toBe(true);
    expect(triggered.width).toBe(0);
    expect(triggered.nextState.latestWidth).toBe(MIN_DRAWER_WIDTH);
    expect(triggered.closeResistanceProgress).toBe(0);
  });

  it('supports jitter-safe reopen and hysteresis when reversing left before release', () => {
    const initial = createDrawerDragState({
      pointerId: 4,
      startX: 980,
      startWidth: 440,
      startCollapsed: false,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });
    const closeX = initial.minWidthLeftEdge + CLOSE_OVERSHOOT_PX;
    const closed = stepDrawerDrag(initial, closeX);
    expect(closed.drawerClosed).toBe(true);

    // Small leftward jitter stays closed
    const jitter = stepDrawerDrag(closed.nextState, closeX - REOPEN_DRAG_PX + 1);
    expect(jitter.drawerClosed).toBe(true);
    expect(jitter.drawerClosedChanged).toBe(false);

    // Moving further right updates anchor so a subsequent short pull still needs REOPEN_DRAG_PX
    const deeper = stepDrawerDrag(jitter.nextState, closeX + 20);
    expect(deeper.drawerClosed).toBe(true);
    const shortBack = stepDrawerDrag(deeper.nextState, closeX + 20 - REOPEN_DRAG_PX + 1);
    expect(shortBack.drawerClosed).toBe(true);

    // Pulling >= REOPEN_DRAG_PX snaps back open to MIN_DRAWER_WIDTH without arming resistance
    const reopened = stepDrawerDrag(deeper.nextState, closeX + 20 - REOPEN_DRAG_PX);
    expect(reopened.drawerClosed).toBe(false);
    expect(reopened.drawerClosedChanged).toBe(true);
    expect(reopened.width).toBe(MIN_DRAWER_WIDTH);
    expect(reopened.nextState.closeResistanceArmed).toBe(false);

    // Slight reversal right stays open due to RECLOSE_PULL_PX hysteresis
    const slightRight = stepDrawerDrag(reopened.nextState, closeX + 20 - REOPEN_DRAG_PX + 10);
    expect(slightRight.drawerClosed).toBe(false);
    expect(slightRight.closeResistanceProgress).toBe(0);

    // Pulling past RECLOSE_PULL_PX closes again cleanly
    const reclosed = stepDrawerDrag(
      slightRight.nextState,
      closeX + 20 - REOPEN_DRAG_PX + RECLOSE_PULL_PX,
    );
    expect(reclosed.drawerClosed).toBe(true);
    expect(reclosed.drawerClosedChanged).toBe(true);

    // Reopen again and continue left into split zone to resume 1:1 tracking and re-arm resistance
    const reopenedAgain = stepDrawerDrag(
      reclosed.nextState,
      reclosed.nextState.maxClosedClientX - REOPEN_DRAG_PX,
    );
    expect(reopenedAgain.drawerClosed).toBe(false);
    const tracking = stepDrawerDrag(reopenedAgain.nextState, initial.minWidthLeftEdge - 50);
    expect(tracking.drawerClosed).toBe(false);
    expect(tracking.isTrackingWidth).toBe(true);
    expect(tracking.width).toBe(MIN_DRAWER_WIDTH + 50);
    expect(tracking.nextState.closeResistanceArmed).toBe(true);
  });

  it('reopens directly to tracked split width on a fast flick left past minWidthLeftEdge', () => {
    const initial = createDrawerDragState({
      pointerId: 5,
      startX: 980,
      startWidth: 440,
      startCollapsed: false,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });
    const closed = stepDrawerDrag(initial, initial.minWidthLeftEdge + CLOSE_OVERSHOOT_PX);
    expect(closed.drawerClosed).toBe(true);

    const fastLeft = stepDrawerDrag(closed.nextState, initial.minWidthLeftEdge - 80);
    expect(fastLeft.drawerClosed).toBe(false);
    expect(fastLeft.drawerClosedChanged).toBe(true);
    expect(fastLeft.width).toBe(MIN_DRAWER_WIDTH + 80);
    expect(fastLeft.nextState.closeResistanceArmed).toBe(true);
  });

  it('enters right overshoot resistance immediately when starting at MIN_DRAWER_WIDTH', () => {
    const state = createDrawerDragState({
      pointerId: 6,
      startX: 1100,
      startWidth: MIN_DRAWER_WIDTH,
      startCollapsed: false,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });
    const slightRight = stepDrawerDrag(state, state.minWidthLeftEdge + 24);
    expect(slightRight.drawerClosed).toBe(false);
    expect(slightRight.width).toBe(MIN_DRAWER_WIDTH);
    expect(slightRight.closeResistanceProgress).toBeCloseTo(24 / CLOSE_OVERSHOOT_PX);

    const closed = stepDrawerDrag(
      slightRight.nextState,
      state.minWidthLeftEdge + CLOSE_OVERSHOOT_PX,
    );
    expect(closed.drawerClosed).toBe(true);
    expect(closed.drawerClosedChanged).toBe(true);
  });

  it('supports expanding from mainCollapsed, narrowing to MIN_DRAWER_WIDTH, and closing in one drag', () => {
    const start = createDrawerDragState({
      pointerId: 7,
      startX: 258,
      startWidth: 772,
      startCollapsed: true,
      drawerRightEdge: 1430,
      maxWidth: 772,
    });
    const expanded = stepDrawerDrag(start, 258 + EXPAND_DRAG_PX);
    expect(expanded.collapsed).toBe(false);
    expect(expanded.collapsedChanged).toBe(true);

    const narrowed = stepDrawerDrag(expanded.nextState, start.minWidthLeftEdge);
    expect(narrowed.drawerClosed).toBe(false);
    expect(narrowed.width).toBe(MIN_DRAWER_WIDTH);
    expect(narrowed.isTrackingWidth).toBe(true);

    const closed = stepDrawerDrag(narrowed.nextState, start.minWidthLeftEdge + CLOSE_OVERSHOOT_PX);
    expect(closed.drawerClosed).toBe(true);
    expect(closed.drawerClosedChanged).toBe(true);
  });

  it('supports both left collapse and right close when maxWidth equals MIN_DRAWER_WIDTH', () => {
    const narrow = createDrawerDragState({
      pointerId: 8,
      startX: 1000,
      startWidth: MIN_DRAWER_WIDTH,
      startCollapsed: false,
      drawerRightEdge: 1320,
      maxWidth: MIN_DRAWER_WIDTH,
    });
    expect(narrow.maxWidthLeftEdge).toBe(narrow.minWidthLeftEdge);

    const collapseMain = stepDrawerDrag(narrow, narrow.maxWidthLeftEdge - COLLAPSE_OVERSHOOT_PX);
    expect(collapseMain.collapsed).toBe(true);
    expect(collapseMain.drawerClosed).toBe(false);

    const closeDrawer = stepDrawerDrag(narrow, narrow.minWidthLeftEdge + CLOSE_OVERSHOOT_PX);
    expect(closeDrawer.drawerClosed).toBe(true);
    expect(closeDrawer.collapsed).toBe(false);
  });

  it('clamps at MIN_DRAWER_WIDTH without closing when canCloseDrawer is false', () => {
    const locked = createDrawerDragState({
      pointerId: 9,
      startX: 980,
      startWidth: 440,
      startCollapsed: false,
      drawerRightEdge: 1430,
      maxWidth: 772,
      canCloseDrawer: false,
    });
    const pastThreshold = stepDrawerDrag(locked, locked.minWidthLeftEdge + CLOSE_OVERSHOOT_PX + 50);
    expect(pastThreshold.drawerClosed).toBe(false);
    expect(pastThreshold.drawerClosedChanged).toBe(false);
    expect(pastThreshold.width).toBe(MIN_DRAWER_WIDTH);
    expect(pastThreshold.closeResistanceProgress).toBe(0);
    expect(pastThreshold.isTrackingWidth).toBe(true);
  });
});
