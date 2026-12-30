export type RgbTuple = readonly [number, number, number];
export type AuraOrbTone = 'default' | 'success';

export const FALLBACK_LIGHT_PALETTE: readonly [RgbTuple, RgbTuple, RgbTuple] = [
  [0x5f / 255, 0x74 / 255, 0xf2 / 255],
  [0x7e / 255, 0x92 / 255, 0xff / 255],
  [0xad / 255, 0xb8 / 255, 0xff / 255],
];

export const FALLBACK_ORB_LIGHT_PALETTE: readonly [RgbTuple, RgbTuple, RgbTuple] = [
  [0x7b / 255, 0x8e / 255, 0xf9 / 255],
  [0x88 / 255, 0xc5 / 255, 0xff / 255],
  [0xc4 / 255, 0xd0 / 255, 0xff / 255],
];

export const FALLBACK_ORB_SUCCESS_LIGHT_PALETTE: readonly [RgbTuple, RgbTuple, RgbTuple] = [
  [0x1d / 255, 0xa8 / 255, 0x88 / 255],
  [0x38 / 255, 0xc0 / 255, 0xa4 / 255],
  [0x68 / 255, 0xd6 / 255, 0xc0 / 255],
];

const FALLBACK_SURFACE_RUNNING: readonly [RgbTuple, RgbTuple, RgbTuple] = [
  [0x62 / 255, 0x78 / 255, 0xf5 / 255],
  [0x86 / 255, 0xb3 / 255, 0xff / 255],
  [0x9b / 255, 0x92 / 255, 0xf7 / 255],
];

const FALLBACK_SURFACE_SUCCESS: readonly [RgbTuple, RgbTuple, RgbTuple] = [
  [0x4d / 255, 0xb8 / 255, 0x84 / 255],
  [0x68 / 255, 0xc4 / 255, 0xbe / 255],
  [0x8c / 255, 0xd4 / 255, 0x9f / 255],
];

const FALLBACK_SURFACE_ERROR: readonly [RgbTuple, RgbTuple, RgbTuple] = [
  [0xe0 / 255, 0x5a / 255, 0x76 / 255],
  [0xeb / 255, 0x84 / 255, 0x7a / 255],
  [0xcf / 255, 0x6d / 255, 0x92 / 255],
];

const FALLBACK_SURFACE_WAITING: readonly [RgbTuple, RgbTuple, RgbTuple] = [
  [0xe0 / 255, 0x96 / 255, 0x38 / 255],
  [0xeb / 255, 0x8e / 255, 0x60 / 255],
  [0xeb / 255, 0xc0 / 255, 0x60 / 255],
];

export function readThemeAuraSurfacePalette(tone: string): {
  isDark: boolean;
  colors: readonly [RgbTuple, RgbTuple, RgbTuple];
} {
  switch (tone) {
    case 'done':
      return readPaletteFromVars(
        ['--ds-wf-aura-success-c1', '--ds-wf-aura-success-c2', '--ds-wf-aura-success-c3'],
        FALLBACK_SURFACE_SUCCESS,
      );
    case 'error':
      return readPaletteFromVars(
        ['--ds-wf-aura-error-c1', '--ds-wf-aura-error-c2', '--ds-wf-aura-error-c3'],
        FALLBACK_SURFACE_ERROR,
      );
    case 'waiting':
      return readPaletteFromVars(
        ['--ds-wf-aura-waiting-c1', '--ds-wf-aura-waiting-c2', '--ds-wf-aura-waiting-c3'],
        FALLBACK_SURFACE_WAITING,
      );
    default:
      return readPaletteFromVars(
        ['--ds-wf-aura-running-c1', '--ds-wf-aura-running-c2', '--ds-wf-aura-running-c3'],
        FALLBACK_SURFACE_RUNNING,
      );
  }
}

function parseHexColor(raw: string, fallback: RgbTuple): RgbTuple {
  const hex = raw.trim().replace(/^#/, '');
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return fallback;
  const num = parseInt(full, 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export function readPaletteFromVars(
  varNames: readonly [string, string, string],
  fallback: readonly [RgbTuple, RgbTuple, RgbTuple],
): {
  isDark: boolean;
  colors: readonly [RgbTuple, RgbTuple, RgbTuple];
} {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
    return { isDark: false, colors: fallback };
  }
  const root = document.documentElement;
  const isDark = root.classList.contains('dark');
  const styles = getComputedStyle(root);
  return {
    isDark,
    colors: [
      parseHexColor(styles.getPropertyValue(varNames[0]), fallback[0]),
      parseHexColor(styles.getPropertyValue(varNames[1]), fallback[1]),
      parseHexColor(styles.getPropertyValue(varNames[2]), fallback[2]),
    ],
  };
}

export function readThemeAuraPalette(): {
  isDark: boolean;
  colors: readonly [RgbTuple, RgbTuple, RgbTuple];
} {
  return readPaletteFromVars(
    ['--ds-aura-c1', '--ds-aura-c2', '--ds-aura-c3'],
    FALLBACK_LIGHT_PALETTE,
  );
}

export function readThemeAuraOrbPalette(tone: AuraOrbTone = 'default'): {
  isDark: boolean;
  colors: readonly [RgbTuple, RgbTuple, RgbTuple];
} {
  if (tone === 'success') {
    return readPaletteFromVars(
      ['--ds-wf-aura-success-c1', '--ds-wf-aura-success-c2', '--ds-wf-aura-success-c3'],
      FALLBACK_ORB_SUCCESS_LIGHT_PALETTE,
    );
  }
  return readPaletteFromVars(
    ['--ds-aura-orb-c1', '--ds-aura-orb-c2', '--ds-aura-orb-c3'],
    FALLBACK_ORB_LIGHT_PALETTE,
  );
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function createQuadProgram(
  gl: WebGLRenderingContext,
  vertexSrc: string,
  fragmentSrc: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }

  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  return prog;
}
