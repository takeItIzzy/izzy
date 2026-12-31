import path from 'node:path';
import type { DaemonConfig } from '../config';
import { createImageProcessor, type ImageProcessor } from './imageProcessor';
import { createMediaCache, type MediaCache } from './mediaCache';
import {
  createMediaToolchainProvider,
  type HostMediaToolchain,
  type MediaCapabilityProbeDeps,
  type MediaToolchainProvider,
} from './mediaCapabilities';
import { createVideoProcessor, type VideoProcessor } from './videoProcessor';

export interface MediaModule {
  readonly cache: MediaCache;
  readonly toolchain: MediaToolchainProvider;
  readonly imageProcessor: ImageProcessor;
  readonly videoProcessor: VideoProcessor;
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

  const imageProcessor = createImageProcessor({
    mediaCache: cache,
    getToolchain: () => toolchain.ensureReady(),
  });
  const videoProcessor = createVideoProcessor({
    mediaCache: cache,
    getToolchain: () => toolchain.ensureReady(),
    imageProcessor,
  });

  return {
    cache,
    toolchain,
    imageProcessor,
    videoProcessor,
    dispose() {
      cache.dispose();
    },
  };
}
