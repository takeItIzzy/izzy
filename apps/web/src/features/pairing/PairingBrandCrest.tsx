import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  attachBadgeCanvas,
  detachBadgeCanvas,
  isBadgeContextLost,
  onBadgeContextLost,
  onBadgeContextRestored,
  triggerBadgeSpin,
} from '@/features/workspaces/badges/badgeRenderer';

export interface PairingBrandCrestProps {
  readonly size?: number;
}

export function PairingBrandCrest({ size = 44 }: PairingBrandCrestProps) {
  const slotRef = useRef<HTMLSpanElement>(null);
  const [contextLost, setContextLost] = useState(() => isBadgeContextLost('workspace'));

  useEffect(() => {
    const unsubLost = onBadgeContextLost((kind) => {
      if (kind === 'workspace') setContextLost(true);
    });
    const unsubRestored = onBadgeContextRestored((kind) => {
      if (kind === 'workspace') setContextLost(false);
    });
    return () => {
      unsubLost();
      unsubRestored();
    };
  }, []);

  useEffect(() => {
    if (contextLost) return;
    const slot = slotRef.current;
    if (!slot) return;
    if (!attachBadgeCanvas('workspace', slot, { cssSize: size })) {
      setContextLost(true);
      return;
    }
    return () => {
      detachBadgeCanvas('workspace', slot);
    };
  }, [size, contextLost]);

  const buttonSize = size + 4;
  const fallbackSize = Math.max(24, size - 4);

  return (
    <Button
      type="button"
      variant="ghost"
      aria-label="Izzy"
      onClick={() => triggerBadgeSpin('workspace')}
      style={{ width: buttonSize, height: buttonSize }}
      className="rounded-2xl p-0 hover:bg-transparent active:scale-95"
    >
      {contextLost ? (
        <img
          src="./izzy-logo.svg"
          alt="Izzy"
          style={{ width: fallbackSize, height: fallbackSize }}
          className="rounded-[12px] [box-shadow:var(--ds-mobile-cta-shadow)]"
        />
      ) : (
        <span
          ref={slotRef}
          style={{ width: size, height: size }}
          className="pointer-events-none block [&_canvas]:block [&_canvas]:size-full"
        />
      )}
    </Button>
  );
}
