import { describe, expect, it } from 'vitest';
import { resolveViewportMode } from '../viewportMode';

describe('resolveViewportMode', () => {
  it('always keeps Electron host in desktop mode regardless of width', () => {
    expect(resolveViewportMode(390, true)).toBe('desktop');
    expect(resolveViewportMode(768, true)).toBe('desktop');
    expect(resolveViewportMode(1280, true)).toBe('desktop');
  });

  it('splits non-Electron viewports at 768px and 1024px', () => {
    expect(resolveViewportMode(390, false)).toBe('mobile');
    expect(resolveViewportMode(767, false)).toBe('mobile');
    expect(resolveViewportMode(768, false)).toBe('compact-desktop');
    expect(resolveViewportMode(1024, false)).toBe('compact-desktop');
    expect(resolveViewportMode(1025, false)).toBe('desktop');
  });
});
