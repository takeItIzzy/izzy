import { cn } from '@/lib/utils';
import { PORT_BORDER_CLASS } from './workflowCardStyles';

export type WorkflowPortTone = 'idle' | 'active' | 'warning' | 'muted';

export interface WorkflowPortDot {
  readonly offsetPx: number;
  readonly tone: WorkflowPortTone;
}

export interface WorkflowNodePorts {
  readonly left?: WorkflowPortTone;
  readonly right?: WorkflowPortTone;
  readonly top?: WorkflowPortTone;
  readonly bottom?: WorkflowPortTone;
  readonly rightDots?: readonly WorkflowPortDot[];
  readonly topDots?: readonly WorkflowPortDot[];
  readonly bottomDots?: readonly WorkflowPortDot[];
}

export interface WorkflowNodePortDotsProps {
  readonly ports: WorkflowNodePorts;
}

export function WorkflowNodePortDots({ ports }: WorkflowNodePortDotsProps) {
  return (
    <>
      {ports.left ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-1/2 -left-[2.5px] z-20 size-[5px] -translate-y-1/2 rounded-full border bg-card',
            PORT_BORDER_CLASS[ports.left],
          )}
        />
      ) : null}

      {ports.rightDots && ports.rightDots.length > 0 ? (
        ports.rightDots.map((dot, idx) => (
          <span
            key={`r-${idx}-${dot.offsetPx}`}
            aria-hidden="true"
            style={{ top: `${dot.offsetPx}px` }}
            className={cn(
              'pointer-events-none absolute -right-[2.5px] z-20 size-[5px] -translate-y-1/2 rounded-full border bg-card',
              PORT_BORDER_CLASS[dot.tone],
            )}
          />
        ))
      ) : ports.right ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-1/2 -right-[2.5px] z-20 size-[5px] -translate-y-1/2 rounded-full border bg-card',
            PORT_BORDER_CLASS[ports.right],
          )}
        />
      ) : null}

      {ports.topDots && ports.topDots.length > 0 ? (
        ports.topDots.map((dot, idx) => (
          <span
            key={`t-${idx}-${dot.offsetPx}`}
            aria-hidden="true"
            style={{ left: `${dot.offsetPx}px` }}
            className={cn(
              'pointer-events-none absolute -top-[2.5px] z-20 size-[5px] -translate-x-1/2 rounded-full border bg-card',
              PORT_BORDER_CLASS[dot.tone],
            )}
          />
        ))
      ) : ports.top ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -top-[2.5px] left-1/2 z-20 size-[5px] -translate-x-1/2 rounded-full border bg-card',
            PORT_BORDER_CLASS[ports.top],
          )}
        />
      ) : null}

      {ports.bottomDots && ports.bottomDots.length > 0 ? (
        ports.bottomDots.map((dot, idx) => (
          <span
            key={`b-${idx}-${dot.offsetPx}`}
            aria-hidden="true"
            style={{ left: `${dot.offsetPx}px` }}
            className={cn(
              'pointer-events-none absolute -bottom-[2.5px] z-20 size-[5px] -translate-x-1/2 rounded-full border bg-card',
              PORT_BORDER_CLASS[dot.tone],
            )}
          />
        ))
      ) : ports.bottom ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -bottom-[2.5px] left-1/2 z-20 size-[5px] -translate-x-1/2 rounded-full border bg-card',
            PORT_BORDER_CLASS[ports.bottom],
          )}
        />
      ) : null}
    </>
  );
}
