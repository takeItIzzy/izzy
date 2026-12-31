import path from 'node:path';
import type { DaemonConfig } from '../config';
import { createMediaCache, type MediaCache } from './mediaCache';
import {
  createMediaToolchainProvider,
  type HostMediaToolchain,
  type MediaCapabilityProbeDeps,
  type MediaToolchainProvider,
} from './mediaCapabilities';

export interface MediaModule {
  readonly cache: MediaCache;
  readonly toolchain: MediaToolchainProvider;
  dispose(): void;
}

export function createMediaModule(
  config: Pick<DaemonConfig, 'izzyHome'>,
  opts?: {
    readonly probeDeps?: MediaCapabilityProbeDeps;
    readonly toolchain?: HostMediaToolchain;
  },
): MediaModule {
  const cache = createMediaCache({
    rootDir: path.join(config.izzyHome, 'cache', 'media'),
  });
  const toolchain = createMediaToolchainProvider(opts?.toolchain ?? opts?.probeDeps);
  void toolchain.ensureReady().catch(() => {});

  return {
    cache,
    toolchain,
    dispose() {
      cache.dispose();
    },
  };
}
