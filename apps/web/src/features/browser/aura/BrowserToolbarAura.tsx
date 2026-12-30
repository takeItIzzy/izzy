import { useEffect, useRef } from 'react';
import { BrowserAuraController } from './browserAuraRenderer';

export interface BrowserToolbarAuraProps {
  readonly running: boolean;
  readonly pulseSeq: number;
  readonly visible: boolean;
}

/**
 * Persistent WebGL viscous gas aura anchored behind the built-in browser toolbar.
 */
export function BrowserToolbarAura({ running, pulseSeq, visible }: BrowserToolbarAuraProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<BrowserAuraController | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctrl = new BrowserAuraController(canvas);
    controllerRef.current = ctrl;
    return () => {
      controllerRef.current = null;
      ctrl.dispose();
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.update({ running, pulseSeq, visible });
  }, [running, pulseSeq, visible]);

  return (
    <canvas
      ref={canvasRef}
      data-browser-aura=""
      data-running={running ? 'true' : 'false'}
      aria-hidden="true"
      className="pointer-events-none absolute top-0 right-0 left-0 z-0 block h-[76px] w-full"
    />
  );
}
