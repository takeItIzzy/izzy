import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserAuraController } from '../browserAuraRenderer';

interface FakeCanvasHarness {
  readonly canvas: HTMLCanvasElement;
  readonly getWidthWrites: () => number;
  readonly getHeightWrites: () => number;
  readonly getClearCount: () => number;
  readonly fireResize: () => void;
  readonly setRect: (width: number, height: number) => void;
  readonly cleanup: () => void;
}

function createFakeHarness(): FakeCanvasHarness {
  let widthVal = 0;
  let heightVal = 0;
  let widthWrites = 0;
  let heightWrites = 0;
  let clearCount = 0;
  let rectWidth = 420;
  let rectHeight = 76;
  let resizeCallback: (() => void) | null = null;

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLES: 0x0004,
    isContextLost: () => false,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: () => {},
    useProgram: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    getAttribLocation: () => 0,
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    getUniformLocation: () => ({}),
    viewport: () => {},
    clearColor: () => {},
    clear: () => {
      clearCount += 1;
    },
    uniform1f: () => {},
    uniform3f: () => {},
    drawArrays: () => {},
    getExtension: () => ({ loseContext: () => {} }),
  } as unknown as WebGLRenderingContext;

  const canvas = {
    get width() {
      return widthVal;
    },
    set width(value: number) {
      widthWrites += 1;
      widthVal = value;
    },
    get height() {
      return heightVal;
    },
    set height(value: number) {
      heightWrites += 1;
      heightVal = value;
    },
    getContext: () => gl,
    getBoundingClientRect: () => ({ width: rectWidth, height: rectHeight }),
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;

  const motionQuery = {
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  class FakeResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      resizeCallback = () => cb([], this as unknown as ResizeObserver);
    }
    observe() {}
    disconnect() {}
  }

  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }

  const fakeWindow = {
    devicePixelRatio: 2,
    matchMedia: () => motionQuery,
  };

  const fakeDocument = {
    hidden: false,
    documentElement: {
      classList: { contains: () => false },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('MutationObserver', FakeMutationObserver);

  return {
    canvas,
    getWidthWrites: () => widthWrites,
    getHeightWrites: () => heightWrites,
    getClearCount: () => clearCount,
    fireResize: () => resizeCallback?.(),
    setRect: (w, h) => {
      rectWidth = w;
      rectHeight = h;
    },
    cleanup: () => {
      vi.unstubAllGlobals();
    },
  };
}

describe('BrowserAuraController', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('skips canvas reallocation and gl.clear while hidden, then flushes resize when shown', () => {
    const harness = createFakeHarness();
    const controller = new BrowserAuraController(harness.canvas);

    expect(harness.getWidthWrites()).toBe(0);
    expect(harness.getHeightWrites()).toBe(0);
    expect(harness.getClearCount()).toBe(0);

    harness.fireResize();
    harness.setRect(560, 76);
    harness.fireResize();

    expect(harness.getWidthWrites()).toBe(0);
    expect(harness.getHeightWrites()).toBe(0);
    expect(harness.getClearCount()).toBe(0);

    controller.update({ running: false, pulseSeq: 0, visible: true });

    expect(harness.getWidthWrites()).toBe(1);
    expect(harness.getHeightWrites()).toBe(1);
    expect(harness.canvas.width).toBe(1120);
    expect(harness.canvas.height).toBe(152);
    expect(harness.getClearCount()).toBe(1);

    controller.dispose();
    harness.cleanup();
  });
});
