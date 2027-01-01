import { BADGE_FRAG_TASKS, BADGE_FRAG_WORKSPACE, BADGE_VERTEX_SHADER } from './badgeShaders';
import { BADGE_FRAG_WORKFLOWS } from './badgeWorkflowShader';

export type BadgeShaderKind = 'workspace' | 'tasks' | 'workflows';

export interface BadgeRenderParams {
  readonly spinAngle: number;
  readonly tiltX: number;
  readonly tiltZ: number;
  readonly scale: number;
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

interface CachedProgram {
  readonly program: WebGLProgram;
  readonly uniforms: StandardUniforms;
}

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
  return BADGE_FRAG_WORKFLOWS;
}

/**
 * Copies bottom-up premultiplied RGBA pixels from WebGL readPixels into
 * a top-down straight-alpha Canvas 2D ImageData buffer.
 */
export function blitWebglPixelsToImageData(
  src: Uint8Array,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
): void {
  if (width <= 0 || height <= 0) return;
  const rowBytes = width * 4;
  for (let dstY = 0; dstY < height; dstY++) {
    const srcRow = (height - 1 - dstY) * rowBytes;
    const dstRow = dstY * rowBytes;
    for (let x = 0; x < rowBytes; x += 4) {
      const si = srcRow + x;
      const di = dstRow + x;
      const a = src[si + 3]!;
      if (a === 255) {
        dst[di] = src[si]!;
        dst[di + 1] = src[si + 1]!;
        dst[di + 2] = src[si + 2]!;
        dst[di + 3] = 255;
      } else if (a === 0) {
        dst[di] = 0;
        dst[di + 1] = 0;
        dst[di + 2] = 0;
        dst[di + 3] = 0;
      } else {
        const inv = 255 / a;
        dst[di] = Math.min(255, Math.round(src[si]! * inv));
        dst[di + 1] = Math.min(255, Math.round(src[si + 1]! * inv));
        dst[di + 2] = Math.min(255, Math.round(src[si + 2]! * inv));
        dst[di + 3] = a;
      }
    }
  }
}

/**
 * Shared single-context offscreen WebGL runtime for the three 3D geometric badges
 * (workspace, tasks, workflows). Reads rendered pixels synchronously into 2D ImageData
 * buffers to avoid iOS cross-context drawImage(glCanvas) corruption.
 */
export function createBadgeWebglRuntime(callbacks: BadgeWebglRuntimeCallbacks): BadgeWebglRuntime {
  const glCanvas = document.createElement('canvas');
  glCanvas.width = 1;
  glCanvas.height = 1;

  let gl: WebGLRenderingContext | null = null;
  let quadBuffer: WebGLBuffer | null = null;
  let lost = false;
  let disposed = false;
  let pixelBuf = new Uint8Array(0);
  const imageDataCache = new WeakMap<CanvasRenderingContext2D, ImageData>();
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
      antialias: false,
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

      const entry: CachedProgram = {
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

      gl.enable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, pxSize, pxSize);
      gl.scissor(0, 0, pxSize, pxSize);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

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

      const byteLen = pxSize * pxSize * 4;
      if (pixelBuf.length < byteLen) {
        pixelBuf = new Uint8Array(byteLen);
      }
      const readView = pixelBuf.length === byteLen ? pixelBuf : pixelBuf.subarray(0, byteLen);
      gl.readPixels(0, 0, pxSize, pxSize, gl.RGBA, gl.UNSIGNED_BYTE, readView);
      if (gl.isContextLost()) return false;

      let imageData = imageDataCache.get(targetCtx2d);
      if (!imageData || imageData.width !== pxSize || imageData.height !== pxSize) {
        imageData = targetCtx2d.createImageData(pxSize, pxSize);
        imageDataCache.set(targetCtx2d, imageData);
      }
      blitWebglPixelsToImageData(readView, imageData.data, pxSize, pxSize);
      targetCtx2d.putImageData(imageData, 0, 0);
      return true;
    },
    dispose: () => {
      disposed = true;
      glCanvas.removeEventListener('webglcontextlost', handleContextLost);
      glCanvas.removeEventListener('webglcontextrestored', handleContextRestored);
      programs.clear();
      quadBuffer = null;
      pixelBuf = new Uint8Array(0);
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
  params: { readonly scale: number; readonly spinAngle: number },
): void {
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
