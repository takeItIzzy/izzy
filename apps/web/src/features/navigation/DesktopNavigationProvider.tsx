import type { ReactNode } from 'react';
import {
  DEFAULT_DESKTOP_NAVIGATION,
  WorkbenchNavigationProvider,
} from './WorkbenchNavigationContext';

export function DesktopNavigationProvider({ children }: { readonly children: ReactNode }) {
  return (
    <WorkbenchNavigationProvider value={DEFAULT_DESKTOP_NAVIGATION}>
      {children}
    </WorkbenchNavigationProvider>
  );
}
