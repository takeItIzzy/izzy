import { createQuadProgram, readThemeAuraSurfacePalette, type RgbTuple } from './auraGl';
import {
  AURA_SURFACE_FRAGMENT_SHADER,
  AURA_SURFACE_PROFILES,
  AURA_SURFACE_VERTEX_SHADER,
  type AuraSurfaceTone,
} from './auraSurfaceShader';

interface UniformLocations {
  readonly uTime: WebGLUniformLocation | null;
  readonly uAspect: WebGLUniformLocation | null;
  readonly uCardSize: WebGLUniformLocation | null;
  readonly uSeed: WebGLUniformLocation | null;
  readonly uIsDark: WebGLUniformLocation | null;
  readonly uAnimated: WebGLUniformLocation | null;
  readonly uColor1: WebGLUniformLocation | null;
  readonly uColor2: WebGLUniformLocation | null;
  readonly uColor3: WebGLUniformLocation | null;
  readonly uViscosity: WebGLUniformLocation | null;
  readonly uIntensity: WebGLUniformLocation | null;
  readonly uTopGlow: WebGLUniformLocation | null;
  readonly uGrain: WebGLUniformLocation | null;
  readonly uSoftWash: WebGLUniformLocation | null;
}

export interface AuraSurfaceOptions {
  readonly tone: AuraSurfaceTone;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
}

export interface AuraSurfaceHandle {
  update(opts: AuraSurfaceOptions): void;
  setActive(active: boolean): void;
  dispose(): void;
}

interface CardAuraEntry {
  readonly canvas: HTMLCanvasElement;
  readonly ctx2d: CanvasRenderingContext2D;
  tone: AuraSurfaceTone;
  seed: number;
  width: number;
  height: number;
  hostActive: boolean;
  inViewport: boolean;
  dirty: boolean;
}

type PaletteTriple = readonly [RgbTuple, RgbTuple, RgbTuple];

const BASE_SHADER_TIME = 4.2;

/**
 * Shared single-context offscreen WebGL renderer for diffused surface auras.
 * Uses a grow-only WebGL canvas with scissor-clipped sub-rect blits and visibility gating.
 */
class AuraSurfaceManager {
  private readonly glCanvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private uniforms: UniformLocations | null = null;
  private readonly entries = new Set<CardAuraEntry>();
  private readonly elementToEntry = new WeakMap<Element, CardAuraEntry>();
  private readonly availabilityListeners = new Set<(available: boolean) => void>();
  private readonly palettes = new Map<
    AuraSurfaceTone,
    { isDark: boolean; colors: PaletteTriple }
  >();
  private intersectionObserver: IntersectionObserver | null = null;
  private rafId: number | null = null;
  private lastTs = 0;
  private elapsed = 0;
  private prefersReducedMotion = false;
  private readonly themeObserver: MutationObserver;
  private readonly motionQuery: MediaQueryList;
  private disposed = false;

  private readonly handleMotionChange = (e: MediaQueryListEvent) => {
    this.prefersReducedMotion = e.matches;
    this.renderAllVisible();
  };

  private readonly handleVisibilityChange = () => {
    if (document.hidden) {
      this.stopLoop();
    } else {
      this.renderAllVisible(true);
      if (this.hasAnimatedEntries()) {
        this.ensureLoop();
      }
    }
  };

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault();
    this.gl = null;
    this.uniforms = null;
    this.stopLoop();
    this.notifyAvailability(false);
  };

  private readonly handleContextRestored = () => {
    if (this.disposed) return;
    this.initWebgl();
    const available = this.hasWebgl();
    this.notifyAvailability(available);
    if (available) {
      this.renderAllVisible();
      if (this.hasAnimatedEntries()) {
        this.ensureLoop();
      }
    }
  };

  constructor() {
    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = 1;
    this.glCanvas.height = 1;
    this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.prefersReducedMotion = this.motionQuery.matches;
    this.initWebgl();
    this.refreshPalettes();

    this.glCanvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.glCanvas.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.themeObserver = new MutationObserver(() => {
      this.refreshPalettes();
      this.renderAllVisible();
      for (const entry of this.entries) {
        if (!this.isEntryVisible(entry)) {
          entry.dirty = true;
        }
      }
    });
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    this.motionQuery.addEventListener('change', this.handleMotionChange);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    if (typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver(
        (records) => {
          for (const rec of records) {
            const entry = this.elementToEntry.get(rec.target);
            if (!entry) continue;
            const visible = rec.isIntersecting;
            if (entry.inViewport === visible) continue;
            entry.inViewport = visible;
            if (visible && entry.hostActive && !document.hidden) {
              if (entry.dirty || AURA_SURFACE_PROFILES[entry.tone].speed > 0) {
                this.renderEntry(entry);
              }
              if (this.hasAnimatedEntries()) {
                this.ensureLoop();
              }
            } else if (!this.hasAnimatedEntries()) {
              this.stopLoop();
            }
          }
        },
        { rootMargin: '80px' },
      );
    }
  }

  hasWebgl(): boolean {
    return this.gl !== null && this.uniforms !== null;
  }

  subscribeAvailability(listener: (available: boolean) => void): () => void {
    this.availabilityListeners.add(listener);
    return () => {
      this.availabilityListeners.delete(listener);
    };
  }

  register(
    canvas: HTMLCanvasElement,
    opts: AuraSurfaceOptions & { readonly active?: boolean },
  ): AuraSurfaceHandle | null {
    if (!this.hasWebgl()) return null;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;

    const entry: CardAuraEntry = {
      canvas,
      ctx2d,
      tone: opts.tone,
      seed: opts.seed,
      width: opts.width,
      height: opts.height,
      hostActive: opts.active ?? true,
      inViewport: true,
      dirty: true,
    };
    this.entries.add(entry);
    this.elementToEntry.set(canvas, entry);
    this.intersectionObserver?.observe(canvas);

    if (this.isEntryVisible(entry) && !document.hidden) {
      this.renderEntry(entry);
    }
    if (this.hasAnimatedEntries()) {
      this.ensureLoop();
    }

    return {
      update: (next) => {
        if (
          entry.tone === next.tone &&
          entry.seed === next.seed &&
          entry.width === next.width &&
          entry.height === next.height
        ) {
          return;
        }
        entry.tone = next.tone;
        entry.seed = next.seed;
        entry.width = next.width;
        entry.height = next.height;
        if (this.isEntryVisible(entry) && !document.hidden) {
          this.renderEntry(entry);
        } else {
          entry.dirty = true;
        }
        if (this.hasAnimatedEntries()) {
          this.ensureLoop();
        } else {
          this.stopLoop();
        }
      },
      setActive: (active) => {
        if (entry.hostActive === active) return;
        entry.hostActive = active;
        if (active && entry.inViewport && !document.hidden) {
          if (entry.dirty || AURA_SURFACE_PROFILES[entry.tone].speed > 0) {
            this.renderEntry(entry);
          }
          if (this.hasAnimatedEntries()) {
            this.ensureLoop();
          }
        } else if (!this.hasAnimatedEntries()) {
          this.stopLoop();
        }
      },
      dispose: () => {
        this.intersectionObserver?.unobserve(canvas);
        this.elementToEntry.delete(canvas);
        this.entries.delete(entry);
        if (this.entries.size === 0) {
          this.stopLoop();
          this.glCanvas.width = 1;
          this.glCanvas.height = 1;
        } else if (!this.hasAnimatedEntries()) {
          this.stopLoop();
        }
      },
    };
  }

  dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.intersectionObserver?.disconnect();
    this.themeObserver.disconnect();
    this.motionQuery.removeEventListener('change', this.handleMotionChange);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.glCanvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.glCanvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.entries.clear();
    this.availabilityListeners.clear();
    try {
      this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore context release errors during teardown.
    }
    this.gl = null;
    this.uniforms = null;
  }

  private notifyAvailability(available: boolean): void {
    for (const listener of this.availabilityListeners) {
      listener(available);
    }
  }

  private initWebgl(): void {
    let gl: WebGLRenderingContext | null = null;
    try {
      gl = this.glCanvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
      });
    } catch {
      gl = null;
    }
    if (!gl || gl.isContextLost()) return;

    const prog = createQuadProgram(gl, AURA_SURFACE_VERTEX_SHADER, AURA_SURFACE_FRAGMENT_SHADER);
    if (!prog) return;

    this.gl = gl;
    this.uniforms = {
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uAspect: gl.getUniformLocation(prog, 'uAspect'),
      uCardSize: gl.getUniformLocation(prog, 'uCardSize'),
      uSeed: gl.getUniformLocation(prog, 'uSeed'),
      uIsDark: gl.getUniformLocation(prog, 'uIsDark'),
      uAnimated: gl.getUniformLocation(prog, 'uAnimated'),
      uColor1: gl.getUniformLocation(prog, 'uColor1'),
      uColor2: gl.getUniformLocation(prog, 'uColor2'),
      uColor3: gl.getUniformLocation(prog, 'uColor3'),
      uViscosity: gl.getUniformLocation(prog, 'uViscosity'),
      uIntensity: gl.getUniformLocation(prog, 'uIntensity'),
      uTopGlow: gl.getUniformLocation(prog, 'uTopGlow'),
      uGrain: gl.getUniformLocation(prog, 'uGrain'),
      uSoftWash: gl.getUniformLocation(prog, 'uSoftWash'),
    };
  }

  private refreshPalettes(): void {
    const tones: readonly AuraSurfaceTone[] = ['running', 'waiting', 'done', 'error'];
    for (const tone of tones) {
      this.palettes.set(tone, readThemeAuraSurfacePalette(tone));
    }
  }

  private isEntryVisible(entry: CardAuraEntry): boolean {
    return entry.hostActive && entry.inViewport;
  }

  private hasAnimatedEntries(): boolean {
    if (!this.hasWebgl() || document.hidden) return false;
    for (const entry of this.entries) {
      if (this.isEntryVisible(entry) && AURA_SURFACE_PROFILES[entry.tone].speed > 0) {
        return true;
      }
    }
    return false;
  }

  private ensureLoop(): void {
    if (this.rafId !== null || !this.hasAnimatedEntries()) return;
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly tick = (ts: number): void => {
    this.rafId = null;
    if (document.hidden || !this.hasAnimatedEntries()) return;

    const dt = Math.min(Math.max(0, (ts - this.lastTs) / 1000), 0.05);
    this.lastTs = ts;
    const motionScale = this.prefersReducedMotion ? 0.12 : 1.0;
    this.elapsed += dt * motionScale;

    for (const entry of this.entries) {
      if (this.isEntryVisible(entry) && AURA_SURFACE_PROFILES[entry.tone].speed > 0) {
        this.renderEntry(entry);
      }
    }

    if (this.hasAnimatedEntries()) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  private renderAllVisible(onlyDirty = false): void {
    if (!this.hasWebgl() || document.hidden) return;
    for (const entry of this.entries) {
      if (!this.isEntryVisible(entry)) continue;
      if (onlyDirty && !entry.dirty) continue;
      this.renderEntry(entry);
    }
  }

  private renderEntry(entry: CardAuraEntry): void {
    const gl = this.gl;
    const u = this.uniforms;
    if (!gl || !u || gl.isContextLost()) return;

    entry.dirty = false;
    const profile = AURA_SURFACE_PROFILES[entry.tone];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(entry.width));
    const h = Math.max(1, Math.round(entry.height));
    const pxW = Math.round(w * dpr);
    const pxH = Math.round(h * dpr);

    if (entry.canvas.width !== pxW || entry.canvas.height !== pxH) {
      entry.canvas.width = pxW;
      entry.canvas.height = pxH;
    }

    const palette = this.palettes.get(entry.tone) ?? readThemeAuraSurfacePalette(entry.tone);
    const intensity = palette.isDark ? profile.intensityDark : profile.intensityLight;
    if (intensity <= 0.002) {
      entry.ctx2d.clearRect(0, 0, pxW, pxH);
      return;
    }

    if (this.glCanvas.width < pxW || this.glCanvas.height < pxH) {
      this.glCanvas.width = Math.max(this.glCanvas.width, pxW);
      this.glCanvas.height = Math.max(this.glCanvas.height, pxH);
    }

    const [c1, c2, c3] = palette.colors;
    const animated = profile.speed > 0;
    const time = animated
      ? BASE_SHADER_TIME + this.elapsed * profile.speed
      : BASE_SHADER_TIME + entry.seed * 1.7;

    const yOffset = this.glCanvas.height - pxH;
    gl.enable(gl.SCISSOR_TEST);
    gl.viewport(0, yOffset, pxW, pxH);
    gl.scissor(0, yOffset, pxW, pxH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.uniform1f(u.uTime, time);
    gl.uniform1f(u.uAspect, w / h);
    gl.uniform2f(u.uCardSize, w, h);
    gl.uniform1f(u.uSeed, entry.seed);
    gl.uniform1f(u.uIsDark, palette.isDark ? 1 : 0);
    gl.uniform1f(u.uAnimated, animated ? 1 : 0);

    gl.uniform3f(u.uColor1, c1[0], c1[1], c1[2]);
    gl.uniform3f(u.uColor2, c2[0], c2[1], c2[2]);
    gl.uniform3f(u.uColor3, c3[0], c3[1], c3[2]);

    gl.uniform1f(u.uViscosity, profile.viscosity);
    gl.uniform1f(u.uIntensity, intensity);
    gl.uniform1f(u.uTopGlow, profile.topGlow);
    gl.uniform1f(u.uGrain, profile.grain);
    gl.uniform1f(u.uSoftWash, profile.softWash);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    entry.ctx2d.clearRect(0, 0, pxW, pxH);
    entry.ctx2d.drawImage(this.glCanvas, 0, 0, pxW, pxH, 0, 0, pxW, pxH);
  }
}

let singletonManager: AuraSurfaceManager | null = null;

export function getAuraSurfaceManager(): AuraSurfaceManager | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (!singletonManager) {
    singletonManager = new AuraSurfaceManager();
  }
  return singletonManager;
}

export function resetAuraSurfaceManagerForTests(): void {
  singletonManager?.dispose();
  singletonManager = null;
}
