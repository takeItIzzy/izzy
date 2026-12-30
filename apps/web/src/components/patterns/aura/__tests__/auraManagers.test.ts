import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuraOrbManager, resetAuraOrbManagerForTests } from '../auraOrbManager';
import { getAuraSurfaceManager, resetAuraSurfaceManagerForTests } from '../auraSurfaceManager';

interface FakeCanvas {
  width: number;
  height: number;
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  removeEventListener: (type: string, listener: (event: Event) => void) => void;
  dispatch: (type: string, event?: Event) => void;
  getContext: (kind: string) => unknown;
}

interface FakeObserverInstance {
  callback: (records: { target: Element; isIntersecting: boolean }[]) => void;
  targets: Set<Element>;
}

describe('AuraSurfaceManager and AuraOrbManager', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origPerformance = globalThis.performance;
  const origMutationObserver = globalThis.MutationObserver;
  const origIntersectionObserver = globalThis.IntersectionObserver;

  let webglCreates = 0;
  let glLost = false;
  let glCanvases: FakeCanvas[] = [];
  let rafQueue: Map<number, (ts: number) => void> = new Map();
  let nextRafId = 1;
  let ioInstances: FakeObserverInstance[] = [];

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
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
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

  const makeCanvas = (): FakeCanvas => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const canvas: FakeCanvas = {
      width: 0,
      height: 0,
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
          return { clearRect: () => {}, drawImage: () => {} };
        }
        return null;
      },
    };
    return canvas;
  };

  beforeEach(() => {
    webglCreates = 0;
    glLost = false;
    glCanvases = [];
    rafQueue = new Map();
    nextRafId = 1;
    ioInstances = [];

    const raf = (cb: (ts: number) => void) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    };
    const caf = (id: number) => {
      rafQueue.delete(id);
    };

    vi.stubGlobal('window', {
      devicePixelRatio: 2,
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
      requestAnimationFrame: raf,
      cancelAnimationFrame: caf,
    });
    vi.stubGlobal('requestAnimationFrame', raf);
    vi.stubGlobal('cancelAnimationFrame', caf);
    vi.stubGlobal('performance', { now: () => 100 });
    vi.stubGlobal('document', {
      hidden: false,
      documentElement: { classList: { contains: () => false } },
      createElement: () => makeCanvas(),
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal(
      'MutationObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        private readonly instance: FakeObserverInstance;
        constructor(callback: (records: { target: Element; isIntersecting: boolean }[]) => void) {
          this.instance = { callback, targets: new Set() };
          ioInstances.push(this.instance);
        }
        observe(target: Element) {
          this.instance.targets.add(target);
        }
        unobserve(target: Element) {
          this.instance.targets.delete(target);
        }
        disconnect() {
          this.instance.targets.clear();
        }
      },
    );
  });

  afterEach(() => {
    resetAuraSurfaceManagerForTests();
    resetAuraOrbManagerForTests();
    vi.stubGlobal('window', origWindow);
    vi.stubGlobal('document', origDocument);
    vi.stubGlobal('performance', origPerformance);
    vi.stubGlobal('MutationObserver', origMutationObserver);
    vi.stubGlobal('IntersectionObserver', origIntersectionObserver);
  });

  it('AuraSurfaceManager shares one context, grows without shrinking, gates visibility, and recovers', () => {
    const manager = getAuraSurfaceManager()!;
    const availEvents: boolean[] = [];
    const unsub = manager.subscribeAvailability((avail) => availEvents.push(avail));

    const c1 = makeCanvas();
    const c2 = makeCanvas();
    const h1 = manager.register(c1 as unknown as HTMLCanvasElement, {
      tone: 'running',
      seed: 0.1,
      width: 200,
      height: 100,
      active: true,
    })!;
    const h2 = manager.register(c2 as unknown as HTMLCanvasElement, {
      tone: 'running',
      seed: 0.2,
      width: 80,
      height: 40,
      active: true,
    })!;

    expect(webglCreates).toBe(1);
    // Grow-only at 2x DPR: 200x100 -> 400x200; rendering 80x40 does not shrink it.
    expect(glCanvases[0]!.width).toBe(400);
    expect(glCanvases[0]!.height).toBe(200);
    expect(rafQueue.size).toBe(1);

    // Pause both via hostActive & IntersectionObserver -> RAF stops.
    h1.setActive(false);
    expect(rafQueue.size).toBe(1);
    ioInstances[0]!.callback([{ target: c2 as unknown as Element, isIntersecting: false }]);
    expect(rafQueue.size).toBe(0);

    // Resume c2 -> RAF restarts.
    ioInstances[0]!.callback([{ target: c2 as unknown as Element, isIntersecting: true }]);
    expect(rafQueue.size).toBe(1);

    // Context loss & restoration.
    glLost = true;
    glCanvases[0]!.dispatch('webglcontextlost');
    expect(availEvents).toEqual([false]);
    expect(rafQueue.size).toBe(0);

    glLost = false;
    glCanvases[0]!.dispatch('webglcontextrestored');
    expect(availEvents).toEqual([false, true]);
    expect(rafQueue.size).toBe(1);

    // Dispose all -> offscreen canvas resets to 1x1 and RAF stops.
    h1.dispose();
    h2.dispose();
    expect(glCanvases[0]!.width).toBe(1);
    expect(glCanvases[0]!.height).toBe(1);
    expect(rafQueue.size).toBe(0);
    unsub();
  });

  it('AuraOrbManager shares one context, grows without shrinking, gates visibility, and recovers', () => {
    const manager = getAuraOrbManager()!;
    const availEvents: boolean[] = [];
    const unsub = manager.subscribeAvailability((avail) => availEvents.push(avail));

    const c1 = makeCanvas();
    const c2 = makeCanvas();
    const h1 = manager.register(c1 as unknown as HTMLCanvasElement, {
      tone: 'default',
      fresnel: true,
      pulseSeq: 0,
      width: 124,
      height: 124,
      active: true,
    })!;
    const h2 = manager.register(c2 as unknown as HTMLCanvasElement, {
      tone: 'default',
      fresnel: false,
      pulseSeq: 0,
      width: 20,
      height: 20,
      active: true,
    })!;

    expect(webglCreates).toBe(1);
    expect(rafQueue.size).toBe(1);

    // First tick advances appear > 0 so offscreen glCanvas grows to max orb (124 * 2 = 248).
    const [, firstTick] = [...rafQueue.entries()][0]!;
    rafQueue.clear();
    firstTick(116);
    expect(glCanvases[0]!.width).toBe(248);
    expect(glCanvases[0]!.height).toBe(248);

    h1.setActive(false);
    ioInstances[0]!.callback([{ target: c2 as unknown as Element, isIntersecting: false }]);
    expect(rafQueue.size).toBe(0);

    h1.setActive(true);
    expect(rafQueue.size).toBe(1);

    glLost = true;
    glCanvases[0]!.dispatch('webglcontextlost');
    expect(availEvents).toEqual([false]);
    expect(rafQueue.size).toBe(0);

    glLost = false;
    glCanvases[0]!.dispatch('webglcontextrestored');
    expect(availEvents).toEqual([false, true]);
    expect(rafQueue.size).toBe(1);

    h1.dispose();
    h2.dispose();
    expect(glCanvases[0]!.width).toBe(1);
    expect(glCanvases[0]!.height).toBe(1);
    expect(rafQueue.size).toBe(0);
    unsub();
  });
});
