import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useRenderActive } from '@/components/patterns/RenderActiveContext';
import { getAuraSurfaceManager, type AuraSurfaceHandle } from './auraSurfaceManager';
import type { AuraSurfaceTone } from './auraSurfaceShader';

const NOOP_SUBSCRIBE = () => () => {};
const getServerSurfaceSnapshot = () => false;
const subscribeSurfaceAvailability = (listener: () => void) =>
  getAuraSurfaceManager()?.subscribeAvailability(() => listener()) ?? (() => {});
const getSurfaceWebglSnapshot = () => getAuraSurfaceManager()?.hasWebgl() ?? false;

export interface AuraSurfaceLayerProps {
  readonly surfaceId: string;
  readonly tone: AuraSurfaceTone;
  readonly width: number;
  readonly height: number;
}

const FALLBACK_BG_BY_TONE: Partial<Record<AuraSurfaceTone, string>> = {
  running:
    'radial-gradient(ellipse 90% 95% at 18% 22%, color-mix(in srgb, var(--ds-wf-aura-running-c1) 24%, transparent) 0%, transparent 74%), radial-gradient(ellipse 85% 90% at 84% 38%, color-mix(in srgb, var(--ds-wf-aura-running-c2) 22%, transparent) 0%, transparent 74%), radial-gradient(ellipse 90% 85% at 45% 90%, color-mix(in srgb, var(--ds-wf-aura-running-c3) 20%, transparent) 0%, transparent 76%)',
  waiting:
    'radial-gradient(ellipse 90% 95% at 18% 22%, color-mix(in srgb, var(--ds-wf-aura-waiting-c1) 20%, transparent) 0%, transparent 74%), radial-gradient(ellipse 85% 90% at 84% 38%, color-mix(in srgb, var(--ds-wf-aura-waiting-c2) 18%, transparent) 0%, transparent 74%), radial-gradient(ellipse 90% 85% at 45% 90%, color-mix(in srgb, var(--ds-wf-aura-waiting-c3) 18%, transparent) 0%, transparent 76%)',
  done: 'radial-gradient(ellipse 78% 88% at 94% 106%, color-mix(in srgb, var(--ds-wf-aura-success-c1) 22%, transparent) 0%, color-mix(in srgb, var(--ds-wf-aura-success-c2) 10%, transparent) 44%, transparent 74%)',
  error:
    'radial-gradient(ellipse 78% 88% at 94% 106%, color-mix(in srgb, var(--ds-wf-aura-error-c1) 22%, transparent) 0%, color-mix(in srgb, var(--ds-wf-aura-error-c2) 10%, transparent) 44%, transparent 74%)',
};

function computeSurfaceSeed(surfaceId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < surfaceId.length; i++) {
    hash ^= surfaceId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 1000) / 1000;
}

export function AuraSurfaceLayer({ surfaceId, tone, width, height }: AuraSurfaceLayerProps) {
  const isGlassOnly = tone === 'idle' || tone === 'paused';
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<AuraSurfaceHandle | null>(null);
  const renderActive = useRenderActive();
  const webglReady = useSyncExternalStore(
    isGlassOnly ? NOOP_SUBSCRIBE : subscribeSurfaceAvailability,
    isGlassOnly ? getServerSurfaceSnapshot : getSurfaceWebglSnapshot,
    getServerSurfaceSnapshot,
  );
  const seed = useMemo(() => computeSurfaceSeed(surfaceId), [surfaceId]);

  useEffect(() => {
    if (isGlassOnly || !webglReady) return;
    const canvas = canvasRef.current;
    const manager = getAuraSurfaceManager();
    if (!canvas || !manager) return;
    const handle = manager.register(canvas, { tone, seed, width, height, active: renderActive });
    if (!handle) return;
    handleRef.current = handle;
    return () => {
      handleRef.current = null;
      handle.dispose();
    };
    // Dynamic props are synced via dedicated effects below without re-registering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGlassOnly, webglReady]);

  useEffect(() => {
    handleRef.current?.update({ tone, seed, width, height });
  }, [tone, seed, width, height]);

  useEffect(() => {
    handleRef.current?.setActive(renderActive);
  }, [renderActive]);

  if (isGlassOnly) return null;

  return (
    <div
      aria-hidden="true"
      data-aura-surface={tone}
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      {webglReady ? (
        <canvas ref={canvasRef} className="block h-full w-full" />
      ) : (
        <div className="h-full w-full" style={{ backgroundImage: FALLBACK_BG_BY_TONE[tone] }} />
      )}
    </div>
  );
}
