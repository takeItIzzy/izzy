import type { DirectoryKind } from '@izzy/shared';
import { getDesktopBridge } from '@/api/desktopBridge';

export interface PickedDirectory {
  name: string;
  path: string;
  kind: DirectoryKind;
}

export async function pickLocalDirectory(): Promise<PickedDirectory | null> {
  if (typeof window === 'undefined') return null;

  const desktop = getDesktopBridge();
  if (!desktop) return null;

  const chosen = await desktop.pickDirectory();
  if (!chosen) return null;
  return {
    name: chosen.name,
    path: chosen.path,
    kind: 'dir',
  };
}
