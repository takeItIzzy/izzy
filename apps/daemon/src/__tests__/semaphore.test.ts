import { describe, expect, it } from 'vitest';
import { AsyncSemaphore } from '../media/semaphore';

describe('AsyncSemaphore', () => {
  it('enforces maxConcurrency with direct permit handoff and prevents microtask queue jumping', async () => {
    const semaphore = new AsyncSemaphore(1);
    let inFlight = 0;
    let maxObserved = 0;
    const order: string[] = [];
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    let releaseThird!: () => void;

    const p1 = semaphore.run(async () => {
      inFlight += 1;
      maxObserved = Math.max(maxObserved, inFlight);
      order.push('start-1');
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      order.push('end-1');
      inFlight -= 1;
      return 1;
    });

    const p2 = semaphore.run(async () => {
      inFlight += 1;
      maxObserved = Math.max(maxObserved, inFlight);
      order.push('start-2');
      await new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });
      order.push('end-2');
      inFlight -= 1;
      return 2;
    });

    // Wait for p1 to acquire and p2 to enter waiters queue
    await Promise.resolve();
    releaseFirst();
    // Synchronously enqueue p3 before microtasks resume p2 (exact queue-jumping window)
    const p3 = semaphore.run(async () => {
      inFlight += 1;
      maxObserved = Math.max(maxObserved, inFlight);
      order.push('start-3');
      await new Promise<void>((resolve) => {
        releaseThird = resolve;
      });
      order.push('end-3');
      inFlight -= 1;
      return 3;
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(maxObserved).toBe(1);
    expect(order).toEqual(['start-1', 'end-1', 'start-2']);

    releaseSecond();
    await new Promise((r) => setTimeout(r, 10));
    expect(maxObserved).toBe(1);
    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2', 'start-3']);

    releaseThird();
    expect(await Promise.all([p1, p2, p3])).toEqual([1, 2, 3]);
    expect(maxObserved).toBe(1);
  });

  it('releases permit on rejection so queued waiters still proceed', async () => {
    const semaphore = new AsyncSemaphore(2);
    const results = await Promise.allSettled([
      semaphore.run(async () => {
        throw new Error('boom');
      }),
      semaphore.run(async () => 'ok-1'),
      semaphore.run(async () => 'ok-2'),
    ]);

    expect(results[0]?.status).toBe('rejected');
    expect(results[1]).toEqual({ status: 'fulfilled', value: 'ok-1' });
    expect(results[2]).toEqual({ status: 'fulfilled', value: 'ok-2' });
  });
});
