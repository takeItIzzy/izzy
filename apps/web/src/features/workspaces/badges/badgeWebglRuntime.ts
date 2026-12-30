import { drawBotWebGL, getBotWebGLUniforms, type BotWebGLUniforms } from './badgeBotController';
import { BADGE_FRAG_BOT } from './badgeBotShader';
import { BADGE_FRAG_TASKS, BADGE_FRAG_WORKSPACE, BADGE_VERTEX_SHADER } from './badgeShaders';
import { BADGE_FRAG_WORKFLOWS } from './badgeWorkflowShader';
import { paintBotSphere2D } from './botCanvas2d';
import type { BotPose } from './botMotion';

export type BadgeShaderKind = 'workspace' | 'tasks' | 'workflows' | 'bot';

export interface BadgeRenderParams {
  readonly spinAngle: number;
  readonly tiltX: number;
  readonly tiltZ: number;
  readonly scale: number;
  readonly botPose: BotPose;
}

export interface BadgeWebglRuntimeCallbacks {
  readonly onContextLost: () => void;
  readonly onContextRestored: () => void;
}

interface StandardUniforms {
  readonly aPos: number;
  readonly uSpin: WebGLUniformLocation | null;
  readonly uTiltX: WebGLUniformLocation | null;
  readonly uTiltZ: WebGLUniformLocation | null;
  readonly uScale: WebGLUniformLocation | null;
  readonly uPxSize: WebGLUniformLocation | null;
}

type CachedProgram =
  | {
      readonly kind: 'bot';
      readonly program: WebGLProgram;
      readonly uniforms: BotWebGLUniforms;
    }
  | {
      readonly kind: 'standard';
      readonly program: WebGLProgram;
      readonly uniforms: StandardUniforms;
    };

export interface BadgeWebglRuntime {
  isAvailable(): boolean;
  isContextLost(): boolean;
  renderTo2D(
    kind: BadgeShaderKind,
    targetCtx2d: CanvasRenderingContext2D,
    pxSize: number,
    params: BadgeRenderParams,
  ): boolean;
  dispose(): void;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Failed to create WebGL shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Shader compile failed';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function fragmentSourceFor(kind: BadgeShaderKind): string {
  if (kind === 'workspace') return BADGE_FRAG_WORKSPACE;
  if (kind === 'tasks') return BADGE_FRAG_TASKS;
  if (kind === 'workflows') return BADGE_FRAG_WORKFLOWS;
  return BADGE_FRAG_BOT;
}

/**
 * Shared single-context offscreen WebGL runtime for all four 3D badges.
 * Lazily compiles each badge shader and blits sub-rect frames onto lightweight 2D display canvases.
 */
export function createBadgeWebglRuntime(callbacks: BadgeWebglRuntimeCallbacks): BadgeWebglRuntime {
  const glCanvas = document.createElement('canvas');
  glCanvas.width = 1;
  glCanvas.height = 1;

  let gl: WebGLRenderingContext | null = null;
  let quadBuffer: WebGLBuffer | null = null;
  let lost = false;
  let disposed = false;
  const programs = new Map<BadgeShaderKind, CachedProgram>();

  const initQuadBuffer = (ctx: WebGLRenderingContext) => {
    const buf = ctx.createBuffer();
    if (!buf) return;
    ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
    ctx.bufferData(
      ctx.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      ctx.STATIC_DRAW,
    );
    quadBuffer = buf;
  };

  try {
    gl = glCanvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
  } catch {
    gl = null;
  }

  if (gl) {
    initQuadBuffer(gl);
  }

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    programs.clear();
    quadBuffer = null;
    if (!disposed) {
      callbacks.onContextLost();
    }
  };

  const handleContextRestored = () => {
    if (disposed) return;
    programs.clear();
    quadBuffer = null;
    if (gl && !gl.isContextLost()) {
      initQuadBuffer(gl);
      lost = false;
      callbacks.onContextRestored();
    }
  };

  glCanvas.addEventListener('webglcontextlost', handleContextLost);
  glCanvas.addEventListener('webglcontextrestored', handleContextRestored);

  const getProgram = (ctx: WebGLRenderingContext, kind: BadgeShaderKind): CachedProgram | null => {
    const cached = programs.get(kind);
    if (cached) return cached;

    try {
      const vs = compileShader(ctx, ctx.VERTEX_SHADER, BADGE_VERTEX_SHADER);
      const fs = compileShader(ctx, ctx.FRAGMENT_SHADER, fragmentSourceFor(kind));
      const program = ctx.createProgram();
      if (!program) {
        ctx.deleteShader(vs);
        ctx.deleteShader(fs);
        return null;
      }
      ctx.attachShader(program, vs);
      ctx.attachShader(program, fs);
      ctx.linkProgram(program);
      if (!ctx.getProgramParameter(program, ctx.LINK_STATUS)) {
        ctx.deleteProgram(program);
        ctx.deleteShader(vs);
        ctx.deleteShader(fs);
        return null;
      }
      ctx.deleteShader(vs);
      ctx.deleteShader(fs);

      const entry: CachedProgram =
        kind === 'bot'
          ? { kind: 'bot', program, uniforms: getBotWebGLUniforms(ctx, program) }
          : {
              kind: 'standard',
              program,
              uniforms: {
                aPos: ctx.getAttribLocation(program, 'aPos'),
                uSpin: ctx.getUniformLocation(program, 'uSpin'),
                uTiltX: ctx.getUniformLocation(program, 'uTiltX'),
                uTiltZ: ctx.getUniformLocation(program, 'uTiltZ'),
                uScale: ctx.getUniformLocation(program, 'uScale'),
                uPxSize: ctx.getUniformLocation(program, 'uPxSize'),
              },
            };
      programs.set(kind, entry);
      return entry;
    } catch {
      return null;
    }
  };

  return {
    isAvailable: () => gl !== null && !disposed,
    isContextLost: () => lost,
    renderTo2D: (kind, targetCtx2d, pxSize, params) => {
      if (disposed || !gl || lost || pxSize <= 0) return false;
      if (gl.isContextLost()) return false;
      if (!quadBuffer) {
        initQuadBuffer(gl);
        if (!quadBuffer) return false;
      }
      const cached = getProgram(gl, kind);
      if (!cached) return false;

      if (glCanvas.width < pxSize || glCanvas.height < pxSize) {
        glCanvas.width = Math.max(glCanvas.width, pxSize);
        glCanvas.height = Math.max(glCanvas.height, pxSize);
      }

      const yOffset = glCanvas.height - pxSize;
      gl.enable(gl.SCISSOR_TEST);
      gl.viewport(0, yOffset, pxSize, pxSize);
      gl.scissor(0, yOffset, pxSize, pxSize);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      if (cached.kind === 'bot') {
        drawBotWebGL(gl, cached.program, cached.uniforms, quadBuffer, pxSize, params.botPose);
      } else {
        const u = cached.uniforms;
        gl.useProgram(cached.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
        gl.enableVertexAttribArray(u.aPos);
        gl.vertexAttribPointer(u.aPos, 2, gl.FLOAT, false, 0, 0);
        gl.uniform1f(u.uSpin, params.spinAngle);
        gl.uniform1f(u.uTiltX, params.tiltX);
        gl.uniform1f(u.uTiltZ, params.tiltZ);
        gl.uniform1f(u.uScale, params.scale);
        gl.uniform1f(u.uPxSize, pxSize);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      targetCtx2d.clearRect(0, 0, pxSize, pxSize);
      targetCtx2d.drawImage(glCanvas, 0, 0, pxSize, pxSize, 0, 0, pxSize, pxSize);
      return true;
    },
    dispose: () => {
      disposed = true;
      glCanvas.removeEventListener('webglcontextlost', handleContextLost);
      glCanvas.removeEventListener('webglcontextrestored', handleContextRestored);
      programs.clear();
      quadBuffer = null;
      try {
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // Ignore teardown errors when releasing WebGL context.
      }
      gl = null;
    },
  };
}

export function paintBadgeFallback2D(
  kind: BadgeShaderKind,
  ctx: CanvasRenderingContext2D,
  pxSize: number,
  params: { readonly scale: number; readonly spinAngle: number; readonly botPose: BotPose },
): void {
  if (kind === 'bot') {
    paintBotSphere2D(ctx, pxSize, params.botPose, { showShadow: true });
    return;
  }
  ctx.clearRect(0, 0, pxSize, pxSize);
  ctx.save();
  ctx.translate(pxSize / 2, pxSize / 2);
  ctx.scale(params.scale * (0.35 + 0.65 * Math.abs(Math.cos(params.spinAngle))), params.scale);
  const grad = ctx.createLinearGradient(
    -pxSize * 0.35,
    -pxSize * 0.35,
    pxSize * 0.35,
    pxSize * 0.35,
  );
  if (kind === 'workspace') {
    grad.addColorStop(0, '#5af5e8');
    grad.addColorStop(0.5, '#669eff');
    grad.addColorStop(1, '#aa80ff');
  } else if (kind === 'tasks') {
    grad.addColorStop(0, '#ffcf48');
    grad.addColorStop(0.5, '#ff7352');
    grad.addColorStop(1, '#eb386b');
  } else {
    grad.addColorStop(0, '#7cf7b8');
    grad.addColorStop(0.5, '#18c973');
    grad.addColorStop(1, '#087f68');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(-pxSize * 0.36, -pxSize * 0.36, pxSize * 0.72, pxSize * 0.72, pxSize * 0.18);
  ctx.fill();
  ctx.restore();
}
