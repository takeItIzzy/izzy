import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachBadgeCanvas,
  detachBadgeCanvas,
  isBadgeContextLost,
  onBadgeContextLost,
  onBadgeContextRestored,
  resetBadgeRendererForTests,
  setBadgeVisible,
  setBotBadgeWorking,
  triggerBadgeSpin,
} from '../badgeRenderer';
import { blitWebglPixelsToImageData } from '../badgeWebglRuntime';

interface FakeCtx2dStats {
  drawImageCalls: number;
  createImageDataCalls: number;
  putImageDataCalls: number;
  roundRectCalls: number;
  fillCalls: number;
  arcCalls: number;
}

interface FakeCanvas {
  width: number;
  height: number;
  parentElement: FakeSlot | null;
  ctx2dStats: FakeCtx2dStats;
  setAttribute: (name: string, value: string) => void;
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  removeEventListener: (type: string, listener: (event: Event) => void) => void;
  dispatch: (type: string, event?: Event) => void;
  getContext: (kind: string, options?: unknown) => unknown;
}

interface FakeSlot {
  children: FakeCanvas[];
  appendChild: (el: FakeCanvas) => void;
  removeChild: (el: FakeCanvas) => void;
}

function createFakeSlot(): FakeSlot {
  const slot: FakeSlot = {
    children: [],
    appendChild(el) {
      if (el.parentElement && el.parentElement !== slot) el.parentElement.removeChild(el);
      if (!slot.children.includes(el)) slot.children.push(el);
      el.parentElement = slot;
    },
    removeChild(el) {
      slot.children = slot.children.filter((c) => c !== el);
      if (el.parentElement === slot) el.parentElement = null;
    },
  };
  return slot;
}

describe('blitWebglPixelsToImageData', () => {
  it('flips Y axis, copies opaque, zeroes transparent, unpremultiplies, and clamps', () => {
    // 2x2 bottom-up premultiplied RGBA:
    // bottom row (y=0 -> dst y=1): opaque (10,20,30,255), transparent (99,88,77,0)
    // top row    (y=1 -> dst y=0): translucent (32,34,75,77), overflow (120,10,0,64)
    const src = new Uint8Array([10, 20, 30, 255, 99, 88, 77, 0, 32, 34, 75, 77, 120, 10, 0, 64]);
    const dst = new Uint8ClampedArray(16).fill(200);

    blitWebglPixelsToImageData(src, dst, 2, 2);

    // dst top row: (32,34,75,77) -> (106,113,248,77); (120,10,0,64) -> (255,40,0,64)
    expect(Array.from(dst.subarray(0, 8))).toEqual([106, 113, 248, 77, 255, 40, 0, 64]);
    // dst bottom row: opaque passthrough; transparent cleared to zeros
    expect(Array.from(dst.subarray(8, 16))).toEqual([10, 20, 30, 255, 0, 0, 0, 0]);
  });

  it('no-ops cleanly on zero or negative dimensions', () => {
    const dst = new Uint8ClampedArray([42, 42, 42, 42]);
    blitWebglPixelsToImageData(new Uint8Array(0), dst, 0, 2);
    blitWebglPixelsToImageData(new Uint8Array(0), dst, 2, -1);
    expect([...dst]).toEqual([42, 42, 42, 42]);
  });
});

describe('badgeRenderer', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origPerformance = globalThis.performance;

  let webglCreates = 0;
  let webglOptions: unknown[] = [];
  let glLost = false;
  let fail2dForNextCanvas = false;
  let loseContextDuringReadPixels = false;
  let glCanvases: FakeCanvas[] = [];
  let createdCanvases: FakeCanvas[] = [];
  let viewportCalls: number[][] = [];
  let scissorCalls: number[][] = [];
  let readPixelsCalls: number[][] = [];
  let docListeners = new Map<string, Set<() => void>>();
  let winListeners = new Map<string, Set<() => void>>();
  let docState: { hidden: boolean };

  const addMapListener = (map: Map<string, Set<() => void>>, type: string, fn: () => void) => {
    let set = map.get(type);
    if (!set) {
      set = new Set();
      map.set(type, set);
    }
    set.add(fn);
  };

  const dispatchMap = (map: Map<string, Set<() => void>>, type: string) => {
    for (const fn of map.get(type) ?? []) fn();
  };

  const createMockGl = () => ({
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    SCISSOR_TEST: 0x0c11,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLES: 0x0004,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    isContextLost: () => glLost,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    useProgram: () => {},
    getAttribLocation: () => 0,
    getUniformLocation: () => ({}),
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    enable: () => {},
    viewport: (x: number, y: number, w: number, h: number) => viewportCalls.push([x, y, w, h]),
    scissor: (x: number, y: number, w: number, h: number) => scissorCalls.push([x, y, w, h]),
    clearColor: () => {},
    clear: () => {},
    uniform1f: () => {},
    drawArrays: () => {},
    readPixels: (
      x: number,
      y: number,
      w: number,
      h: number,
      format: number,
      type: number,
      buf: Uint8Array,
    ) => {
      readPixelsCalls.push([x, y, w, h, format, type]);
      buf.fill(255);
      if (loseContextDuringReadPixels) {
        glLost = true;
      }
    },
    getExtension: () => ({
      loseContext: () => {
        glLost = true;
      },
    }),
  });

  const createMock2d = (stats: FakeCtx2dStats) => {
    const grad = { addColorStop: () => {} };
    return {
      clearRect: () => {},
      drawImage: () => {
        stats.drawImageCalls += 1;
      },
      save: () => {},
      restore: () => {},
      translate: () => {},
      rotate: () => {},
      scale: () => {},
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
      createImageData: (w: number, h: number) => {
        stats.createImageDataCalls += 1;
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      },
      putImageData: () => {
        stats.putImageDataCalls += 1;
      },
      createPattern: () => ({}),
      beginPath: () => {},
      roundRect: () => {
        stats.roundRectCalls += 1;
      },
      arc: () => {
        stats.arcCalls += 1;
      },
      clip: () => {},
      fillRect: () => {},
      fill: () => {
        stats.fillCalls += 1;
      },
      moveTo: () => {},
      quadraticCurveTo: () => {},
      stroke: () => {},
    };
  };

  const makeCanvas = (): FakeCanvas => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const ctx2dStats: FakeCtx2dStats = {
      drawImageCalls: 0,
      createImageDataCalls: 0,
      putImageDataCalls: 0,
      roundRectCalls: 0,
      fillCalls: 0,
      arcCalls: 0,
    };
    const canvas: FakeCanvas = {
      width: 0,
      height: 0,
      parentElement: null,
      ctx2dStats,
      setAttribute: () => {},
      addEventListener: (type, fn) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type, fn) => {
        listeners.get(type)?.delete(fn);
      },
      dispatch: (type, event = { preventDefault: () => {} } as Event) => {
        for (const fn of listeners.get(type) ?? []) fn(event);
      },
      getContext: (kind, options) => {
        if (kind === 'webgl') {
          webglCreates += 1;
          webglOptions.push(options);
          glCanvases.push(canvas);
          return createMockGl();
        }
        if (kind === '2d') {
          if (fail2dForNextCanvas) {
            fail2dForNextCanvas = false;
            return null;
          }
          return createMock2d(ctx2dStats);
        }
        return null;
      },
    };
    createdCanvases.push(canvas);
    return canvas;
  };

  beforeEach(() => {
    webglCreates = 0;
    webglOptions = [];
    glLost = false;
    fail2dForNextCanvas = false;
    loseContextDuringReadPixels = false;
    glCanvases = [];
    createdCanvases = [];
    viewportCalls = [];
    scissorCalls = [];
    readPixelsCalls = [];
    docListeners = new Map();
    winListeners = new Map();
    docState = {
      hidden: false,
    };

    vi.stubGlobal('window', {
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
      addEventListener: (type: string, fn: () => void) => addMapListener(winListeners, type, fn),
      removeEventListener: (type: string, fn: () => void) => winListeners.get(type)?.delete(fn),
    });
    vi.stubGlobal('document', {
      get hidden() {
        return docState.hidden;
      },
      createElement: (tag: string) => (tag === 'canvas' ? makeCanvas() : {}),
      addEventListener: (type: string, fn: () => void) => addMapListener(docListeners, type, fn),
      removeEventListener: (type: string, fn: () => void) => docListeners.get(type)?.delete(fn),
    });
    vi.stubGlobal('performance', { now: () => 100 });
  });

  afterEach(() => {
    resetBadgeRendererForTests();
    vi.stubGlobal('window', origWindow);
    vi.stubGlobal('document', origDocument);
    vi.stubGlobal('performance', origPerformance);
  });

  it('uses one antialias:false WebGL context with sync readPixels/putImageData and zero drawImage', () => {
    const slots = [createFakeSlot(), createFakeSlot(), createFakeSlot(), createFakeSlot()];
    expect(
      attachBadgeCanvas('workspace', slots[0] as unknown as HTMLElement, { cssSize: 34 }),
    ).toBe(true);
    expect(attachBadgeCanvas('tasks', slots[1] as unknown as HTMLElement, { cssSize: 34 })).toBe(
      true,
    );
    expect(
      attachBadgeCanvas('workflows', slots[2] as unknown as HTMLElement, { cssSize: 34 }),
    ).toBe(true);
    expect(attachBadgeCanvas('bot', slots[3] as unknown as HTMLElement, { cssSize: 64 })).toBe(
      true,
    );

    expect(webglCreates).toBe(1);
    expect(webglOptions[0]).toEqual({
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
    expect(glCanvases[0]!.width).toBe(68);
    expect(glCanvases[0]!.height).toBe(68);
    expect(viewportCalls).toEqual([
      [0, 0, 68, 68],
      [0, 0, 68, 68],
      [0, 0, 68, 68],
    ]);
    expect(scissorCalls).toEqual([
      [0, 0, 68, 68],
      [0, 0, 68, 68],
      [0, 0, 68, 68],
    ]);
    expect(readPixelsCalls).toHaveLength(3);
    for (const i of [0, 1, 2]) {
      const stats = slots[i]!.children[0]!.ctx2dStats;
      expect(stats.putImageDataCalls).toBe(1);
      expect(stats.createImageDataCalls).toBe(1);
      expect(stats.drawImageCalls).toBe(0);
    }
    expect(createdCanvases.every((c) => c.ctx2dStats.drawImageCalls === 0)).toBe(true);

    // Repeated redraws reuse ImageData buffers per display context
    dispatchMap(winListeners, 'pageshow');
    for (const i of [0, 1, 2]) {
      const stats = slots[i]!.children[0]!.ctx2dStats;
      expect(stats.putImageDataCalls).toBe(2);
      expect(stats.createImageDataCalls).toBe(1);
    }
  });

  it('keeps bot pure 2D, honors showShadow updates, and reports lost when 2D is unavailable', () => {
    const botSlot = createFakeSlot();
    const el = botSlot as unknown as HTMLElement;
    expect(attachBadgeCanvas('bot', el, { cssSize: 64, showShadow: false })).toBe(true);
    expect(webglCreates).toBe(0);
    const canvas = botSlot.children[0]!;
    expect(canvas.width).toBe(128);
    expect(canvas.ctx2dStats.arcCalls).toBe(1);
    triggerBadgeSpin('bot');
    expect(canvas.width).toBe(128);
    attachBadgeCanvas('bot', el, { cssSize: 64, showShadow: true });
    expect(canvas.ctx2dStats.arcCalls).toBe(3);
    attachBadgeCanvas('bot', el, { cssSize: 64, showShadow: false });
    expect(canvas.ctx2dStats.arcCalls).toBe(4);
    attachBadgeCanvas('bot', el, { cssSize: 64, showShadow: false });
    expect(canvas.ctx2dStats.arcCalls).toBe(4);

    resetBadgeRendererForTests();
    expect(attachBadgeCanvas('bot', createFakeSlot() as unknown as HTMLElement)).toBe(true);
    expect(createdCanvases.at(-1)!.ctx2dStats.arcCalls).toBe(2);

    resetBadgeRendererForTests();
    fail2dForNextCanvas = true;
    expect(
      attachBadgeCanvas('bot', createFakeSlot() as unknown as HTMLElement, { cssSize: 64 }),
    ).toBe(false);
    expect(isBadgeContextLost('bot')).toBe(true);
    expect(webglCreates).toBe(0);
  });

  it('isolates bot from WebGL context loss, restores WebGL badges, and guards post-readPixels loss', () => {
    const wsSlot = createFakeSlot();
    const botSlot = createFakeSlot();
    attachBadgeCanvas('workspace', wsSlot as unknown as HTMLElement, { cssSize: 34 });
    attachBadgeCanvas('bot', botSlot as unknown as HTMLElement, { cssSize: 64 });
    setBotBadgeWorking(true);

    const lostKinds: string[] = [];
    const restoredKinds: string[] = [];
    const unsubLost = onBadgeContextLost((k) => lostKinds.push(k));
    const unsubRestored = onBadgeContextRestored((k) => restoredKinds.push(k));

    let prevented = false;
    glLost = true;
    glCanvases[0]!.dispatch('webglcontextlost', {
      preventDefault: () => {
        prevented = true;
      },
    } as Event);

    expect(prevented).toBe(true);
    expect(isBadgeContextLost('workspace')).toBe(true);
    expect(isBadgeContextLost('bot')).toBe(false);
    expect(lostKinds).toEqual(['workspace', 'tasks', 'workflows']);
    expect(attachBadgeCanvas('tasks', createFakeSlot() as unknown as HTMLElement)).toBe(false);

    const putsBeforeRestore = wsSlot.children[0]!.ctx2dStats.putImageDataCalls;
    glLost = false;
    glCanvases[0]!.dispatch('webglcontextrestored');
    expect(isBadgeContextLost('workspace')).toBe(false);
    expect(restoredKinds).toEqual(['workspace', 'tasks', 'workflows']);
    expect(wsSlot.children[0]!.ctx2dStats.putImageDataCalls).toBeGreaterThan(putsBeforeRestore);

    // Mid-readPixels context loss must not write blank pixels and must fall back to 2D
    const wfSlot = createFakeSlot();
    loseContextDuringReadPixels = true;
    attachBadgeCanvas('workflows', wfSlot as unknown as HTMLElement, { cssSize: 34 });
    expect(wfSlot.children[0]!.ctx2dStats.putImageDataCalls).toBe(0);
    expect(wfSlot.children[0]!.ctx2dStats.roundRectCalls).toBeGreaterThan(0);
    expect(wfSlot.children[0]!.ctx2dStats.fillCalls).toBeGreaterThan(0);

    unsubLost();
    unsubRestored();
  });

  it('repaints visible badges on visibilitychange resume and pageshow, and removes listeners on reset', () => {
    const wsSlot = createFakeSlot();
    const tasksSlot = createFakeSlot();
    const botSlot = createFakeSlot();
    attachBadgeCanvas('workspace', wsSlot as unknown as HTMLElement, { cssSize: 34 });
    attachBadgeCanvas('tasks', tasksSlot as unknown as HTMLElement, { cssSize: 34 });
    attachBadgeCanvas('bot', botSlot as unknown as HTMLElement, { cssSize: 64 });
    setBadgeVisible('tasks', false);

    const wsPuts0 = wsSlot.children[0]!.ctx2dStats.putImageDataCalls;
    const tasksPuts0 = tasksSlot.children[0]!.ctx2dStats.putImageDataCalls;
    const botArcs0 = botSlot.children[0]!.ctx2dStats.arcCalls;

    docState.hidden = true;
    dispatchMap(docListeners, 'visibilitychange');
    expect(wsSlot.children[0]!.ctx2dStats.putImageDataCalls).toBe(wsPuts0);

    docState.hidden = false;
    dispatchMap(docListeners, 'visibilitychange');
    expect(wsSlot.children[0]!.ctx2dStats.putImageDataCalls).toBe(wsPuts0 + 1);
    expect(tasksSlot.children[0]!.ctx2dStats.putImageDataCalls).toBe(tasksPuts0);
    expect(botSlot.children[0]!.ctx2dStats.arcCalls).toBeGreaterThan(botArcs0);

    const botArcs1 = botSlot.children[0]!.ctx2dStats.arcCalls;
    dispatchMap(winListeners, 'pageshow');
    expect(wsSlot.children[0]!.ctx2dStats.putImageDataCalls).toBe(wsPuts0 + 2);
    expect(tasksSlot.children[0]!.ctx2dStats.putImageDataCalls).toBe(tasksPuts0);
    expect(botSlot.children[0]!.ctx2dStats.arcCalls).toBeGreaterThan(botArcs1);

    resetBadgeRendererForTests();
    expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
    expect(winListeners.get('pageshow')?.size ?? 0).toBe(0);
  });

  it('preserves mobile cssSize on spin and removes canvas on detach', () => {
    const slot = createFakeSlot();
    attachBadgeCanvas('workspace', slot as unknown as HTMLElement, { cssSize: 34 });
    expect(slot.children[0]!.width).toBe(68);
    triggerBadgeSpin('workspace');
    expect(slot.children[0]!.width).toBe(68);
    expect(slot.children[0]!.height).toBe(68);

    detachBadgeCanvas('workspace', slot as unknown as HTMLElement);
    expect(slot.children).toHaveLength(0);
  });
});
