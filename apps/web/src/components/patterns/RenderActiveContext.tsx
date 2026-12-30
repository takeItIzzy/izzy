import { createContext, useContext, type ReactNode } from 'react';

const RenderActiveContext = createContext(true);

export interface RenderActiveProviderProps {
  readonly active: boolean;
  readonly children: ReactNode;
}

/**
 * Hierarchically signals whether descendants are visually active (e.g., active tab or
 * uncovered stack layer) so heavy canvas/WebGL animations pause without unmounting.
 */
export function RenderActiveProvider({ active, children }: RenderActiveProviderProps) {
  const parentActive = useContext(RenderActiveContext);
  const value = parentActive && active;
  return <RenderActiveContext.Provider value={value}>{children}</RenderActiveContext.Provider>;
}

export function useRenderActive(): boolean {
  return useContext(RenderActiveContext);
}
