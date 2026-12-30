import { createQuadProgram, readThemeAuraPalette } from '@/components/patterns/aura/auraGl';
import {
  BROWSER_AURA_CONFIG,
  BROWSER_AURA_FRAGMENT_SHADER,
  BROWSER_AURA_VERTEX_SHADER,
} from './browserAuraShader';

interface UniformLocations {
  readonly uTime: WebGLUniformLocation | null;
  readonly uAspect: WebGLUniformLocation | null;
  readonly uAppear: WebGLUniformLocation | null;
  readonly uPulse: WebGLUniformLocation | null;
  readonly uPulsePos: WebGLUniformLocation | null;
  readonly uIsDark: WebGLUniformLocation | null;
  readonly uColor1: WebGLUniformLocation | null;
  readonly uColor2: WebGLUniformLocation | null;
  readonly uColor3: WebGLUniformLocation | null;
  readonly uCenterReach: WebGLUniformLocation | null;
  readonly uEdgeTaper: WebGLUniformLocation | null;
  readonly uIrregularity: WebGLUniformLocation | null;
  readonly uEdgeSoftness: WebGLUniformLocation | null;
  readonly uViscosity: WebGLUniformLocation | null;
  readonly uIntensity: WebGLUniformLocation | null;
  readonly uGrain: WebGLUniformLocation | null;
}

/**
 * Self-contained WebGL controller for the built-in browser toolbar running-state aura.
 * Runs requestAnimationFrame strictly while running, fading, or pulsing in a visible window.
 */
export class BrowserAuraController {
  private gl: WebGLRenderingContext | null = null;
  private uniforms: UniformLocations | null = null;
  private rafId: number | null = null;
  private lastTs = 0;
  private shaderTime = 4.2;
  private appear = 0;
  private pulse = 0;
  private pulsePos = -0.18;
  private aspect = 480 / 76;
  private running = false;
  private visible = false;
  private needsResize = true;
  private lastPulseSeq = 0;
  private palette = readThemeAuraPalette();
  private prefersReducedMotion = false;

  private readonly resizeObserver: ResizeObserver;
  private readonly themeObserver: MutationObserver;
  private readonly motionQuery: MediaQueryList;

  private readonly handleMotionChange = (e: MediaQueryListEvent) => {
    this.prefersReducedMotion = e.matches;
    if (this.visible) {
      this.renderFrame();
    }
  };

  private readonly handleVisibilityChange = () => {
    if (document.hidden) {
      this.stopLoop();
    } else if (this.needsLoop()) {
      this.ensureLoop();
    }
  };

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault();
    this.gl = null;
    this.uniforms = null;
    this.stopLoop();
  };

  private readonly handleContextRestored = () => {
    this.initWebgl();
    if (!this.gl) return;
    if (!this.visible) {
      this.needsResize = true;
      return;
    }
    this.resize();
    if (this.needsLoop()) {
      this.ensureLoop();
    }
  };

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.prefersReducedMotion = this.motionQuery.matches;
    this.initWebgl();

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);

    this.themeObserver = new MutationObserver(() => {
      this.palette = readThemeAuraPalette();
      if (this.visible) {
        this.renderFrame();
      }
    });
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    this.motionQuery.addEventListener('change', this.handleMotionChange);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.resize();
  }

  update(opts: { running: boolean; pulseSeq: number; visible: boolean }): void {
    const prevRunning = this.running;
    const prevVisible = this.visible;
    this.running = opts.running;
    this.visible = opts.visible;

    if (opts.pulseSeq > this.lastPulseSeq) {
      this.lastPulseSeq = opts.pulseSeq;
      if (opts.visible) {
        this.pulse = 1.0;
        this.pulsePos = -0.18;
      }
    }

    if (!this.visible) {
      this.appear = this.running ? 1 : 0;
      this.pulse = 0;
      this.stopLoop();
      if (prevVisible) {
        this.renderFrame();
      }
      return;
    }

    if (!prevVisible && this.visible) {
      if (this.running) {
        this.appear = 1;
      }
      if (this.needsResize) {
        this.resize();
      } else {
        this.renderFrame();
      }
      if (this.needsLoop()) {
        this.ensureLoop();
      }
      return;
    }

    if (prevRunning !== this.running || this.needsLoop()) {
      this.renderFrame();
      if (this.needsLoop()) {
        this.ensureLoop();
      }
    }
  }

  dispose(): void {
    this.stopLoop();
    this.resizeObserver.disconnect();
    this.themeObserver.disconnect();
    this.motionQuery.removeEventListener('change', this.handleMotionChange);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    try {
      this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore context release errors during teardown.
    }
    this.gl = null;
    this.uniforms = null;
  }

  private initWebgl(): void {
    let gl: WebGLRenderingContext | null = null;
    try {
      gl = this.canvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
      });
    } catch {
      gl = null;
    }
    if (!gl || gl.isContextLost()) return;

    const prog = createQuadProgram(gl, BROWSER_AURA_VERTEX_SHADER, BROWSER_AURA_FRAGMENT_SHADER);
    if (!prog) return;

    this.gl = gl;
    this.uniforms = {
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uAspect: gl.getUniformLocation(prog, 'uAspect'),
      uAppear: gl.getUniformLocation(prog, 'uAppear'),
      uPulse: gl.getUniformLocation(prog, 'uPulse'),
      uPulsePos: gl.getUniformLocation(prog, 'uPulsePos'),
      uIsDark: gl.getUniformLocation(prog, 'uIsDark'),
      uColor1: gl.getUniformLocation(prog, 'uColor1'),
      uColor2: gl.getUniformLocation(prog, 'uColor2'),
      uColor3: gl.getUniformLocation(prog, 'uColor3'),
      uCenterReach: gl.getUniformLocation(prog, 'uCenterReach'),
      uEdgeTaper: gl.getUniformLocation(prog, 'uEdgeTaper'),
      uIrregularity: gl.getUniformLocation(prog, 'uIrregularity'),
      uEdgeSoftness: gl.getUniformLocation(prog, 'uEdgeSoftness'),
      uViscosity: gl.getUniformLocation(prog, 'uViscosity'),
      uIntensity: gl.getUniformLocation(prog, 'uIntensity'),
      uGrain: gl.getUniformLocation(prog, 'uGrain'),
    };
  }

  private resize(): void {
    if (!this.visible) {
      this.needsResize = true;
      return;
    }
    this.needsResize = false;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxW = Math.round(w * dpr);
    const pxH = Math.round(h * dpr);
    if (this.canvas.width !== pxW || this.canvas.height !== pxH) {
      this.canvas.width = pxW;
      this.canvas.height = pxH;
    }
    this.aspect = w / h;
    this.renderFrame();
  }

  private needsLoop(): boolean {
    if (!this.gl || !this.visible || document.hidden) return false;
    const targetAppear = this.running ? 1 : 0;
    const fading = Math.abs(this.appear - targetAppear) > 0.004;
    return this.running || fading || this.pulse > 0.004;
  }

  private ensureLoop(): void {
    if (this.rafId !== null || !this.needsLoop()) return;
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
    if (!this.visible || document.hidden) return;

    const dt = Math.min((ts - this.lastTs) / 1000, 0.05);
    this.lastTs = ts;

    const targetAppear = this.running ? 1 : 0;
    const appearRate = targetAppear > this.appear ? 2.6 : 2.1;
    if (Math.abs(this.appear - targetAppear) > 0.002) {
      const delta = targetAppear - this.appear;
      this.appear += Math.sign(delta) * Math.min(Math.abs(delta), dt * appearRate);
    } else {
      this.appear = targetAppear;
    }

    if (this.running || this.appear > 0.002) {
      const motionScale = this.prefersReducedMotion ? 0.12 : 1.0;
      this.shaderTime += dt * BROWSER_AURA_CONFIG.speed * motionScale;
    }

    if (this.pulse > 0.002) {
      this.pulse = Math.max(0, this.pulse - dt * 1.18);
      this.pulsePos += dt * 1.55;
    } else {
      this.pulse = 0;
    }

    this.renderFrame();

    if (this.needsLoop()) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  private renderFrame(): void {
    const gl = this.gl;
    const u = this.uniforms;
    if (!gl || !u) return;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.appear <= 0.002) return;

    const [c1, c2, c3] = this.palette.colors;
    const cfg = BROWSER_AURA_CONFIG;
    gl.uniform1f(u.uTime, this.shaderTime);
    gl.uniform1f(u.uAspect, this.aspect);
    gl.uniform1f(u.uAppear, this.appear);
    gl.uniform1f(u.uPulse, this.pulse);
    gl.uniform1f(u.uPulsePos, this.pulsePos);
    gl.uniform1f(u.uIsDark, this.palette.isDark ? 1 : 0);

    gl.uniform3f(u.uColor1, c1[0], c1[1], c1[2]);
    gl.uniform3f(u.uColor2, c2[0], c2[1], c2[2]);
    gl.uniform3f(u.uColor3, c3[0], c3[1], c3[2]);

    gl.uniform1f(u.uCenterReach, cfg.centerReach);
    gl.uniform1f(u.uEdgeTaper, cfg.edgeTaper);
    gl.uniform1f(u.uIrregularity, cfg.irregularity);
    gl.uniform1f(u.uEdgeSoftness, cfg.edgeSoftness);
    gl.uniform1f(u.uViscosity, cfg.viscosity);
    gl.uniform1f(u.uIntensity, cfg.intensity);
    gl.uniform1f(u.uGrain, cfg.grain);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
}
