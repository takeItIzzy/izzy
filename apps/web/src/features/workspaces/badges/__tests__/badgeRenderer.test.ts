import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachBadgeCanvas,
  detachBadgeCanvas,
  isBadgeContextLost,
  onBadgeContextLost,
  onBadgeContextRestored,
  resetBadgeRendererForTests,
  triggerBadgeSpin,
} from '../badgeRenderer';

interface FakeCanvas {
  width: number;
  height: number;
  parentElement: FakeSlot | null;
  setAttribute: (name: string, value: string) => void;
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  removeEventListener: (type: string, listener: (event: Event) => void) => void;
  dispatch: (type: string, event?: Event) => void;
  getContext: (kind: string) => unknown;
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
      if (el.parentElement && el.parentElement !== slot) {
        el.parentElement.removeChild(el);
      }
      if (!slot.children.includes(el)) {
        slot.children.push(el);
      }
      el.parentElement = slot;
    },
    removeChild(el) {
      slot.children = slot.children.filter((c) => c !== el);
      if (el.parentElement === slot) {
        el.parentElement = null;
      }
    },
  };
  return slot;
}

describe('badgeRenderer', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origPerformance = globalThis.performance;

  let webglCreates = 0;
  let glLost = false;
  let glCanvases: FakeCanvas[] = [];
  let createdCanvases: FakeCanvas[] = [];
  let lastDrawImageCalls: unknown[][] = [];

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
    viewport: () => {},
    scissor: () => {},
    clearColor: () => {},
    clear: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    drawArrays: () => {},
    getExtension: () => ({
      loseContext: () => {
        glLost = true;
      },
    }),
  });

  const createMock2d = () => {
    const grad = { addColorStop: () => {} };
    return {
      clearRect: () => {},
      drawImage: (...args: unknown[]) => {
        lastDrawImageCalls.push(args);
      },
      save: () => {},
      restore: () => {},
      translate: () => {},
      rotate: () => {},
      scale: () => {},
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {},
      createPattern: () => ({}),
      beginPath: () => {},
      roundRect: () => {},
      arc: () => {},
      clip: () => {},
      fillRect: () => {},
      fill: () => {},
      moveTo: () => {},
      quadraticCurveTo: () => {},
      stroke: () => {},
    };
  };

  const makeCanvas = (): FakeCanvas => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const canvas: FakeCanvas = {
      width: 0,
      height: 0,
      parentElement: null,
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
        for (const fn of listeners.get(type) ?? []) {
          fn(event);
        }
      },
      getContext: (kind) => {
        if (kind === 'webgl') {
          webglCreates += 1;
          glCanvases.push(canvas);
          return createMockGl();
        }
        if (kind === '2d') {
          return createMock2d();
        }
        return null;
      },
    };
    createdCanvases.push(canvas);
    return canvas;
  };

  beforeEach(() => {
    webglCreates = 0;
    glLost = false;
    glCanvases = [];
    createdCanvases = [];
    lastDrawImageCalls = [];

    const docListeners = new Map<string, Set<() => void>>();
    vi.stubGlobal('window', {
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      createElement: (tag: string) => {
        if (tag === 'canvas') return makeCanvas();
        return {};
      },
      addEventListener: (type: string, fn: () => void) => {
        let set = docListeners.get(type);
        if (!set) {
          set = new Set();
          docListeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        docListeners.get(type)?.delete(fn);
      },
    });
    vi.stubGlobal('performance', { now: () => 100 });
  });

  afterEach(() => {
    resetBadgeRendererForTests();
    vi.stubGlobal('window', origWindow);
    vi.stubGlobal('document', origDocument);
    vi.stubGlobal('performance', origPerformance);
  });

  it('shares a single WebGL context across the three 3D badges and keeps bot pure 2D', () => {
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
    expect(attachBadgeCanvas('bot', slots[3] as unknown as HTMLElement, { cssSize: 66 })).toBe(
      true,
    );

    expect(webglCreates).toBe(1);
    expect(glCanvases).toHaveLength(1);
    // Grow-only offscreen canvas stays at 34 * 2 = 68 because bot does not touch WebGL
    expect(glCanvases[0]!.width).toBe(68);
    expect(glCanvases[0]!.height).toBe(68);
    expect(lastDrawImageCalls).toHaveLength(3);
  });

  it('does not create a WebGL context when attaching bot alone', () => {
    const botSlot = createFakeSlot();
    expect(attachBadgeCanvas('bot', botSlot as unknown as HTMLElement, { cssSize: 66 })).toBe(true);
    expect(webglCreates).toBe(0);
    expect(glCanvases).toHaveLength(0);
    expect(botSlot.children[0]!.width).toBe(132);
    expect(botSlot.children[0]!.height).toBe(132);
  });

  it('preserves mobile cssSize when triggerBadgeSpin is called', () => {
    const slot = createFakeSlot();
    attachBadgeCanvas('workspace', slot as unknown as HTMLElement, { cssSize: 34 });
    const displayCanvas = slot.children[0]!;
    expect(displayCanvas.width).toBe(68);

    triggerBadgeSpin('workspace');
    expect(displayCanvas.width).toBe(68);
    expect(displayCanvas.height).toBe(68);
  });

  it('notifies only WebGL badges on context lost/restored and leaves bot unaffected', () => {
    const wsSlot = createFakeSlot();
    const botSlot = createFakeSlot();
    attachBadgeCanvas('workspace', wsSlot as unknown as HTMLElement, { cssSize: 34 });
    attachBadgeCanvas('bot', botSlot as unknown as HTMLElement, { cssSize: 66 });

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
    expect(lostKinds).toContain('workspace');
    expect(lostKinds).not.toContain('bot');
    expect(attachBadgeCanvas('tasks', createFakeSlot() as unknown as HTMLElement)).toBe(false);

    const drawCountBeforeRestore = lastDrawImageCalls.length;
    glLost = false;
    glCanvases[0]!.dispatch('webglcontextrestored');

    expect(isBadgeContextLost('workspace')).toBe(false);
    expect(isBadgeContextLost('bot')).toBe(false);
    expect(restoredKinds).toContain('workspace');
    expect(restoredKinds).not.toContain('bot');
    expect(lastDrawImageCalls.length).toBeGreaterThan(drawCountBeforeRestore);
    expect(createdCanvases.length).toBeGreaterThan(1);

    unsubLost();
    unsubRestored();
  });

  it('removes the badge canvas when detachBadgeCanvas is called', () => {
    const slot = createFakeSlot();
    attachBadgeCanvas('workspace', slot as unknown as HTMLElement, { cssSize: 34 });
    expect(slot.children).toHaveLength(1);

    detachBadgeCanvas('workspace', slot as unknown as HTMLElement);
    expect(slot.children).toHaveLength(0);
  });
});
