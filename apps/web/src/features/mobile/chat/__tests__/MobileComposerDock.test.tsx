import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMobileQueueHoldController,
  type MobileQueueEnqueueOutcome,
} from '../MobileComposerDock';

describe('createMobileQueueHoldController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('cancels pending hold when session stops running before 350ms and lets subsequent click send directly', () => {
    const controller = createMobileQueueHoldController();
    const onHoldChange = vi.fn();
    const onSendDirect = vi.fn();
    const onEnqueue = vi.fn<() => Promise<MobileQueueEnqueueOutcome>>(async () => 'queued');
    const onQueued = vi.fn();

    controller.start({
      canHold: true,
      isStillRunning: () => true,
      onHoldChange,
      onSendDirect,
      onEnqueue,
      onQueued,
    });

    vi.advanceTimersByTime(150);
    expect(onHoldChange).toHaveBeenCalledWith(true);

    // Session finishes before 350ms -> effect cancels hold controller
    controller.cancel();
    expect(onHoldChange).toHaveBeenCalledWith(false);

    vi.advanceTimersByTime(300);
    expect(onEnqueue).not.toHaveBeenCalled();
    expect(onSendDirect).not.toHaveBeenCalled();
    expect(onQueued).not.toHaveBeenCalled();
    expect(controller.consumeClickSkip()).toBe(false);
  });

  it('sends directly instead of enqueueing if session becomes idle right before 350ms fires', () => {
    const controller = createMobileQueueHoldController();
    let running = true;
    const onHoldChange = vi.fn();
    const onSendDirect = vi.fn();
    const onEnqueue = vi.fn<() => Promise<MobileQueueEnqueueOutcome>>(async () => 'queued');
    const onQueued = vi.fn();

    controller.start({
      canHold: true,
      isStillRunning: () => running,
      onHoldChange,
      onSendDirect,
      onEnqueue,
      onQueued,
    });

    vi.advanceTimersByTime(200);
    running = false;
    vi.advanceTimersByTime(150);

    expect(onSendDirect).toHaveBeenCalledTimes(1);
    expect(onEnqueue).not.toHaveBeenCalled();
    expect(onQueued).not.toHaveBeenCalled();
    // Subsequent synthetic click after pointerup must be suppressed
    expect(controller.consumeClickSkip()).toBe(true);
    expect(controller.consumeClickSkip()).toBe(false);
  });

  it.each<{ outcome: MobileQueueEnqueueOutcome; expectQueued: boolean }>([
    { outcome: 'queued', expectQueued: true },
    { outcome: 'dispatched', expectQueued: false },
    { outcome: 'failed', expectQueued: false },
  ])(
    'invokes onQueued only when outcome is "queued" (got $outcome)',
    async ({ outcome, expectQueued }) => {
      const controller = createMobileQueueHoldController();
      const onEnqueue = vi.fn<() => Promise<MobileQueueEnqueueOutcome>>(async () => outcome);
      const onQueued = vi.fn();

      controller.start({
        canHold: true,
        isStillRunning: () => true,
        onHoldChange: vi.fn(),
        onSendDirect: vi.fn(),
        onEnqueue,
        onQueued,
      });

      vi.advanceTimersByTime(350);
      await Promise.resolve();
      await Promise.resolve();

      expect(onEnqueue).toHaveBeenCalledTimes(1);
      expect(onQueued).toHaveBeenCalledTimes(expectQueued ? 1 : 0);
      expect(controller.consumeClickSkip()).toBe(true);
    },
  );

  it('resets stale click-skip state on a new non-holdable press', () => {
    const controller = createMobileQueueHoldController();
    controller.start({
      canHold: true,
      isStillRunning: () => false,
      onHoldChange: vi.fn(),
      onSendDirect: vi.fn(),
      onEnqueue: async () => 'queued',
      onQueued: vi.fn(),
    });
    vi.advanceTimersByTime(350);

    // Next press when idle (no click fired for previous gesture)
    controller.start({
      canHold: false,
      isStillRunning: () => false,
      onHoldChange: vi.fn(),
      onSendDirect: vi.fn(),
      onEnqueue: async () => 'queued',
      onQueued: vi.fn(),
    });
    expect(controller.consumeClickSkip()).toBe(false);
  });
});
