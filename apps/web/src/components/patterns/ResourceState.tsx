import type { ReactNode } from 'react';

export interface ResourceStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}

/**
 * Centered empty/loading/error placeholder panel for drawers and sub-views.
 */
export function ResourceState({ icon, title, description, action }: ResourceStateProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-6 text-center text-muted-foreground">
      <div className="text-muted-foreground/60">{icon}</div>
      <div className="flex flex-col gap-1">
        <span className="text-[13px] font-medium text-secondary-foreground">{title}</span>
        {description ? (
          <span className="text-[12px] text-muted-foreground">{description}</span>
        ) : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
