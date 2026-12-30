import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getWorkspaceBrowserPartition } from '@izzy/shared';
import { BrowserRegistry } from '../browserRegistry';
import { RingBuffer } from '../ringBuffer';

describe('RingBuffer', () => {
  it('retains only the newest N entries in oldest-first order', () => {
    const buf = new RingBuffer<number>(3);
    buf.push(1);
    buf.push(2);
    buf.push(3);
    buf.push(4);
    assert.equal(buf.size, 3);
    assert.deepEqual(buf.toArray(), [2, 3, 4]);
    buf.clear();
    assert.equal(buf.size, 0);
    assert.deepEqual(buf.toArray(), []);
  });
});

describe('BrowserRegistry', () => {
  it('validates attached guests, wakes waitForMount waiters on register, and clears isolated partitions', async () => {
    const attached = new Set<number>([10, 20]);
    const clearedPartitions: string[] = [];
    const registeredWcIds: number[] = [];
    const disposedWcIds: number[] = [];

    const registry = new BrowserRegistry({
      isAttachedGuest: (id) => attached.has(id),
      clearPartitionData: async (partition) => {
        clearedPartitions.push(partition);
      },
      onRegistered: (id) => registeredWcIds.push(id),
      onUnregistered: (id) => disposedWcIds.push(id),
    });

    // Rejects unknown/unattached webContentsId
    assert.equal(registry.register('ws_1', 999), false);
    assert.equal(registry.getWebContentsId('ws_1'), null);
    assert.deepEqual(registeredWcIds, []);

    // Event-driven waitForMount resolves immediately when register fires
    const waitPromise = registry.waitForMount('ws_1', 1_000);
    setTimeout(() => {
      assert.equal(registry.register('ws_1', 10), true);
    }, 15);
    assert.equal(await waitPromise, 10);
    assert.deepEqual(registeredWcIds, [10]);

    // Replacing a workspace mapping disposes the previous webContentsId
    assert.equal(registry.register('ws_1', 20), true);
    assert.deepEqual(registeredWcIds, [10, 20]);
    assert.deepEqual(disposedWcIds, [10]);
    assert.equal(registry.getWebContentsId('ws_1'), 20);

    // Clearing partition unregisters active mapping and clears exact workspace partition
    await registry.clearWorkspacePartition('ws_1');
    assert.equal(registry.getWebContentsId('ws_1'), null);
    assert.deepEqual(clearedPartitions, [getWorkspaceBrowserPartition('ws_1')]);
    assert.deepEqual(disposedWcIds, [10, 20]);

    registry.dispose();
  });

  it('auto-evicts stale registration when guest is no longer attached', async () => {
    const attached = new Set<number>([42]);
    const disposed: number[] = [];
    const registry = new BrowserRegistry({
      isAttachedGuest: (id) => attached.has(id),
      clearPartitionData: async () => {},
      onUnregistered: (id) => disposed.push(id),
    });

    assert.equal(registry.register('ws_x', 42), true);
    attached.delete(42);
    assert.equal(registry.getWebContentsId('ws_x'), null);
    assert.deepEqual(disposed, [42]);
    assert.equal(await registry.waitForMount('ws_x', 20), null);
    registry.dispose();
  });
});
