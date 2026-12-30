import {
  createQuadProgram,
  readThemeAuraOrbPalette,
  type AuraOrbTone,
  type RgbTuple,
} from './auraGl';
import { AURA_ORB_CONFIG, AURA_ORB_FRAGMENT_SHADER, AURA_VERTEX_SHADER } from './auraShaders';

interface OrbUniforms {
  readonly uTime: WebGLUniformLocation | null;
  readonly uAppear: WebGLUniformLocation | null;
  readonly uPulse: WebGLUniformLocation | null;
  readonly uIsDark: WebGLUniformLocation | null;
  readonly uColor1: WebGLUniformLocation | null;
  readonly uColor2: WebGLUniformLocation | null;
  readonly uColor3: WebGLUniformLocation | null;
  readonly uViscosity: WebGLUniformLocation | null;
  readonly uFresnel: WebGLUniformLocation | null;
}

interface OrbEntry {
  readonly canvas: HTMLCanvasElement;
  readonly ctx2d: CanvasRenderingContext2D;
  tone: AuraOrbTone;
  fresnel: boolean;
  width: number;
  height: number;
  shaderTime: number;
  appear: number;
  pulse: number;
  lastPulseSeq: number;
  palette: ReturnType<typeof readThemeAuraOrbPalette>;
  currentColors: [[number, number, number], [number, number, number], [number, number, number]];
  hostActive: boolean;
  inViewport: boolean;
}

export interface AuraOrbHandle {
  setPulseSeq(pulseSeq: number): void;
  setTone(tone: AuraOrbTone): void;
  setFresnel(fresnel: boolean): void;
  setSize(width: number, height: number): void;
  setActive(active: boolean): void;
  dispose(): void;
}

function cloneColors(
  colors: readonly [RgbTuple, RgbTuple, RgbTuple],
): [[number, number, number], [number, number, number], [number, number, number]] {
  return [
    [colors[0][0], colors[0][1], colors[0][2]],
    [colors[1][0], colors[1][1], colors[1][2]],
    [colors[2][0], colors[2][1], colors[2][2]],
  ];
}

export function clampOrbFrameDeltaSeconds(ts: number, lastTs: number): number {
  return Math.max(0, Math.min((ts - lastTs) / 1000, 0.05));
}

/**
 * Shared single-context offscreen WebGL manager for all >12px AuraOrbLoader instances.
 * Blits each visible orb from a grow-only WebGL canvas onto its lightweight 2D canvas.
 */
class AuraOrbManager {
  private readonly glCanvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private uniforms: OrbUniforms | null = null;
  private readonly entries = new Set<OrbEntry>();
  private readonly elementToEntry = new WeakMap<Element, OrbEntry>();
  private readonly availabilityListeners = new Set<(available: boolean) => void>();
  private intersectionObserver: IntersectionObserver | null = null;
  private rafId: number | null = null;
  private lastTs: number | null = null;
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
    } else if (this.hasVisibleEntries()) {
      this.lastTs = null;
      this.renderAllVisible();
      this.ensureLoop();
    }
  };

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault();
    this.gl = null;
    this.program = null;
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
      this.ensureLoop();
    }
  };

  constructor() {
    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = 1;
    this.glCanvas.height = 1;
    this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.prefersReducedMotion = this.motionQuery.matches;
    this.initWebgl();

    this.glCanvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.glCanvas.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.themeObserver = new MutationObserver(() => {
      for (const entry of this.entries) {
        entry.palette = readThemeAuraOrbPalette(entry.tone);
        entry.currentColors = cloneColors(entry.palette.colors);
      }
      this.renderAllVisible();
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
              this.renderEntry(entry);
              this.ensureLoop();
            } else if (!this.hasVisibleEntries()) {
              this.stopLoop();
            }
          }
        },
        { rootMargin: '80px' },
      );
    }
  }

  hasWebgl(): boolean {
    return this.gl !== null && this.uniforms !== null && this.program !== null;
  }

  subscribeAvailability(listener: (available: boolean) => void): () => void {
    this.availabilityListeners.add(listener);
    return () => {
      this.availabilityListeners.delete(listener);
    };
  }

  register(
    canvas: HTMLCanvasElement,
    opts: {
      readonly tone: AuraOrbTone;
      readonly fresnel: boolean;
      readonly pulseSeq: number;
      readonly width: number;
      readonly height: number;
      readonly active: boolean;
    },
  ): AuraOrbHandle | null {
    if (!this.hasWebgl()) return null;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;

    const palette = readThemeAuraOrbPalette(opts.tone);
    const entry: OrbEntry = {
      canvas,
      ctx2d,
      tone: opts.tone,
      fresnel: opts.fresnel,
      width: Math.max(1, Math.round(opts.width || 20)),
      height: Math.max(1, Math.round(opts.height || 20)),
      shaderTime: 2.4,
      appear: 0,
      pulse: opts.pulseSeq > 0 ? 1.0 : 0,
      lastPulseSeq: opts.pulseSeq,
      palette,
      currentColors: cloneColors(palette.colors),
      hostActive: opts.active,
      inViewport: true,
    };

    this.entries.add(entry);
    this.elementToEntry.set(canvas, entry);
    this.intersectionObserver?.observe(canvas);

    if (this.isEntryVisible(entry) && !document.hidden) {
      this.renderEntry(entry);
      this.ensureLoop();
    }

    return {
      setPulseSeq: (pulseSeq) => {
        if (pulseSeq > entry.lastPulseSeq) {
          entry.lastPulseSeq = pulseSeq;
          entry.pulse = 1.0;
          if (this.isEntryVisible(entry) && !document.hidden) {
            this.ensureLoop();
          }
        }
      },
      setTone: (tone) => {
        if (entry.tone === tone) return;
        entry.tone = tone;
        entry.palette = readThemeAuraOrbPalette(tone);
        if (this.isEntryVisible(entry) && !document.hidden) {
          this.ensureLoop();
        }
      },
      setFresnel: (fresnel) => {
        if (entry.fresnel === fresnel) return;
        entry.fresnel = fresnel;
        if (this.isEntryVisible(entry) && !document.hidden) {
          this.renderEntry(entry);
        }
      },
      setSize: (width, height) => {
        const w = Math.max(1, Math.round(width || 20));
        const h = Math.max(1, Math.round(height || 20));
        if (entry.width === w && entry.height === h) return;
        entry.width = w;
        entry.height = h;
        if (this.isEntryVisible(entry) && !document.hidden) {
          this.renderEntry(entry);
        }
      },
      setActive: (active) => {
        if (entry.hostActive === active) return;
        entry.hostActive = active;
        if (active && entry.inViewport && !document.hidden) {
          this.renderEntry(entry);
          this.ensureLoop();
        } else if (!this.hasVisibleEntries()) {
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
        } else if (!this.hasVisibleEntries()) {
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
    this.program = null;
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
        antialias: true,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
      });
    } catch {
      gl = null;
    }
    if (!gl || gl.isContextLost()) return;

    const prog = createQuadProgram(gl, AURA_VERTEX_SHADER, AURA_ORB_FRAGMENT_SHADER);
    if (!prog) return;

    this.gl = gl;
    this.program = prog;
    this.uniforms = {
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uAppear: gl.getUniformLocation(prog, 'uAppear'),
      uPulse: gl.getUniformLocation(prog, 'uPulse'),
      uIsDark: gl.getUniformLocation(prog, 'uIsDark'),
      uColor1: gl.getUniformLocation(prog, 'uColor1'),
      uColor2: gl.getUniformLocation(prog, 'uColor2'),
      uColor3: gl.getUniformLocation(prog, 'uColor3'),
      uViscosity: gl.getUniformLocation(prog, 'uViscosity'),
      uFresnel: gl.getUniformLocation(prog, 'uFresnel'),
    };
  }

  private isEntryVisible(entry: OrbEntry): boolean {
    return entry.hostActive && entry.inViewport;
  }

  private hasVisibleEntries(): boolean {
    if (!this.hasWebgl() || document.hidden) return false;
    for (const entry of this.entries) {
      if (this.isEntryVisible(entry)) return true;
    }
    return false;
  }

  private ensureLoop(): void {
    if (this.rafId !== null || !this.hasVisibleEntries()) return;
    this.lastTs = null;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastTs = null;
  }

  private readonly tick = (ts: number): void => {
    this.rafId = null;
    if (!this.hasVisibleEntries()) return;

    const dt = this.lastTs === null ? 1 / 60 : clampOrbFrameDeltaSeconds(ts, this.lastTs);
    this.lastTs = ts;
    const motionScale = this.prefersReducedMotion ? 0.12 : 1.0;
    const blend = Math.min(1, dt * 6.5);

    for (const entry of this.entries) {
      if (!this.isEntryVisible(entry)) continue;
      entry.appear = Math.min(1, entry.appear + dt * 4.0);
      entry.shaderTime += dt * AURA_ORB_CONFIG.speed * motionScale;
      entry.pulse = entry.pulse > 0.002 ? Math.max(0, entry.pulse - dt * 1.35) : 0;

      for (let i = 0; i < 3; i += 1) {
        const curr = entry.currentColors[i]!;
        const target = entry.palette.colors[i]!;
        curr[0] += (target[0] - curr[0]) * blend;
        curr[1] += (target[1] - curr[1]) * blend;
        curr[2] += (target[2] - curr[2]) * blend;
      }

      this.renderEntry(entry);
    }

    if (this.hasVisibleEntries()) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  private renderAllVisible(): void {
    if (!this.hasWebgl() || document.hidden) return;
    for (const entry of this.entries) {
      if (this.isEntryVisible(entry)) {
        this.renderEntry(entry);
      }
    }
  }

  private renderEntry(entry: OrbEntry): void {
    const gl = this.gl;
    const u = this.uniforms;
    if (!gl || !u || gl.isContextLost()) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxW = Math.max(1, Math.round(entry.width * dpr));
    const pxH = Math.max(1, Math.round(entry.height * dpr));

    if (entry.canvas.width !== pxW || entry.canvas.height !== pxH) {
      entry.canvas.width = pxW;
      entry.canvas.height = pxH;
    }

    if (entry.appear <= 0.002) {
      entry.ctx2d.clearRect(0, 0, pxW, pxH);
      return;
    }

    if (this.glCanvas.width < pxW || this.glCanvas.height < pxH) {
      this.glCanvas.width = Math.max(this.glCanvas.width, pxW);
      this.glCanvas.height = Math.max(this.glCanvas.height, pxH);
    }

    const yOffset = this.glCanvas.height - pxH;
    gl.enable(gl.SCISSOR_TEST);
    gl.viewport(0, yOffset, pxW, pxH);
    gl.scissor(0, yOffset, pxW, pxH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const [c1, c2, c3] = entry.currentColors;
    gl.uniform1f(u.uTime, entry.shaderTime);
    gl.uniform1f(u.uAppear, entry.appear);
    gl.uniform1f(u.uPulse, entry.pulse);
    gl.uniform1f(u.uIsDark, entry.palette.isDark ? 1 : 0);
    gl.uniform3f(u.uColor1, c1[0], c1[1], c1[2]);
    gl.uniform3f(u.uColor2, c2[0], c2[1], c2[2]);
    gl.uniform3f(u.uColor3, c3[0], c3[1], c3[2]);
    gl.uniform1f(u.uViscosity, AURA_ORB_CONFIG.viscosity);
    gl.uniform1f(u.uFresnel, entry.fresnel ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    entry.ctx2d.clearRect(0, 0, pxW, pxH);
    entry.ctx2d.drawImage(this.glCanvas, 0, 0, pxW, pxH, 0, 0, pxW, pxH);
  }
}

let singletonOrbManager: AuraOrbManager | null = null;

export function getAuraOrbManager(): AuraOrbManager | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (!singletonOrbManager) {
    singletonOrbManager = new AuraOrbManager();
  }
  return singletonOrbManager;
}

export function resetAuraOrbManagerForTests(): void {
  singletonOrbManager?.dispose();
  singletonOrbManager = null;
}
