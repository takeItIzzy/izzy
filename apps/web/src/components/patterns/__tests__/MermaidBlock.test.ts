import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MermaidBlock,
  createMermaidConfig,
  getCachedMermaidSvg,
  renderMermaidChart,
  resetMermaidThemeCacheForTest,
  setCachedMermaidSvg,
  type MermaidRuntime,
} from '../markdown/MermaidBlock';

function createFakeDocument() {
  const nodes = new Map<string, { remove: ReturnType<typeof vi.fn> }>();

  const register = (id: string) => {
    const remove = vi.fn(() => {
      nodes.delete(id);
    });
    nodes.set(id, { remove });
    return remove;
  };

  const doc = {
    documentElement: {},
    getElementById: vi.fn((id: string) => nodes.get(id) ?? null),
  };

  return { doc, nodes, register };
}

function createMockMermaid(overrides: Partial<MermaidRuntime> = {}): {
  runtime: MermaidRuntime;
  initialize: ReturnType<typeof vi.fn<MermaidRuntime['initialize']>>;
  parse: ReturnType<typeof vi.fn<MermaidRuntime['parse']>>;
  render: ReturnType<typeof vi.fn<MermaidRuntime['render']>>;
} {
  const initialize = vi.fn<MermaidRuntime['initialize']>(overrides.initialize ?? (() => {}));
  const parse = vi.fn<MermaidRuntime['parse']>(
    overrides.parse ?? (async () => ({ diagramType: 'flowchart' })),
  );
  const render = vi.fn<MermaidRuntime['render']>(
    overrides.render ?? (async () => ({ svg: '<svg>diagram</svg>' })),
  );

  return {
    runtime: { initialize, parse, render },
    initialize,
    parse,
    render,
  };
}

describe('MermaidBlock helpers', () => {
  const originalDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalGetComputedStyleDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'getComputedStyle',
  );

  const installFakeDocument = () => {
    const fake = createFakeDocument();
    Object.defineProperty(globalThis, 'document', {
      value: fake.doc,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'getComputedStyle', {
      value: vi.fn(() => ({ getPropertyValue: () => '' })),
      configurable: true,
      writable: true,
    });
    return fake;
  };

  beforeEach(() => {
    resetMermaidThemeCacheForTest();
  });

  afterEach(() => {
    if (originalDocumentDescriptor) {
      Object.defineProperty(globalThis, 'document', originalDocumentDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'document');
    }
    if (originalGetComputedStyleDescriptor) {
      Object.defineProperty(globalThis, 'getComputedStyle', originalGetComputedStyleDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'getComputedStyle');
    }
  });

  it('configures Mermaid with startOnLoad disabled and suppressErrorRendering enabled', () => {
    const config = createMermaidConfig();
    expect(config.startOnLoad).toBe(false);
    expect(config.suppressErrorRendering).toBe(true);
    expect(config.securityLevel).toBe('strict');
  });

  it('skips initialization, parse, and render for empty or whitespace-only charts', async () => {
    const { runtime, initialize, parse, render } = createMockMermaid();

    await expect(
      renderMermaidChart(runtime, { chart: '   \n\t  ', theme: 'dark', renderId: 'mmd_empty' }),
    ).resolves.toBeNull();

    expect(initialize).not.toHaveBeenCalled();
    expect(parse).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  });

  it('initializes with suppressErrorRendering, validates via parse, and skips render on parse failure', async () => {
    const { runtime, initialize, parse, render } = createMockMermaid({
      parse: async () => false,
    });

    const result = await renderMermaidChart(runtime, {
      chart: 'flowchart TD\nA -->',
      theme: 'dark',
      renderId: 'mmd_invalid',
    });

    expect(result).toBeNull();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(initialize.mock.calls[0]?.[0].suppressErrorRendering).toBe(true);
    expect(parse).toHaveBeenCalledWith('flowchart TD\nA -->', { suppressErrors: true });
    expect(render).not.toHaveBeenCalled();
  });

  it('cleans up temporary #d<id> and #<id> nodes when render throws', async () => {
    const { nodes, register } = installFakeDocument();

    let removeD: ReturnType<typeof vi.fn> | undefined;
    let removeMain: ReturnType<typeof vi.fn> | undefined;
    const { runtime } = createMockMermaid({
      render: async (id) => {
        removeD = register(`d${id}`);
        removeMain = register(id);
        throw new Error('mermaid parse boom');
      },
    });

    const result = await renderMermaidChart(runtime, {
      chart: 'flowchart TD\nA[ok] --> B[ok]',
      theme: 'light',
      renderId: 'mmd_throw',
    });

    expect(result).toBeNull();
    expect(removeD).toHaveBeenCalledTimes(1);
    expect(removeMain).toHaveBeenCalledTimes(1);
    expect(nodes.size).toBe(0);
  });

  it('cleans up temporary nodes on success and re-initializes only when theme changes', async () => {
    const { nodes, register } = installFakeDocument();

    const removals: Array<ReturnType<typeof vi.fn>> = [];
    const { runtime, initialize, render } = createMockMermaid({
      render: async (id) => {
        removals.push(register(`d${id}`), register(id));
        return { svg: `<svg data-id="${id}">ok</svg>` };
      },
    });

    const first = await renderMermaidChart(runtime, {
      chart: 'flowchart TD\nA --> B',
      theme: 'dark',
      renderId: 'mmd_ok',
    });
    const second = await renderMermaidChart(runtime, {
      chart: 'flowchart TD\nB --> C',
      theme: 'dark',
      renderId: 'mmd_ok',
    });
    const third = await renderMermaidChart(runtime, {
      chart: 'flowchart TD\nC --> D',
      theme: 'light',
      renderId: 'mmd_ok',
    });

    expect(first).toBe('<svg data-id="mmd_ok_1">ok</svg>');
    expect(second).toBe('<svg data-id="mmd_ok_2">ok</svg>');
    expect(third).toBe('<svg data-id="mmd_ok_3">ok</svg>');
    expect(render).toHaveBeenCalledTimes(3);
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(initialize.mock.calls[0]?.[0].suppressErrorRendering).toBe(true);
    expect(initialize.mock.calls[1]?.[0].suppressErrorRendering).toBe(true);
    expect(removals).toHaveLength(6);
    for (const remove of removals) {
      expect(remove).toHaveBeenCalledTimes(1);
    }
    expect(nodes.size).toBe(0);
  });

  it('renders the source <pre> fallback inside the card during initial/SSR render', () => {
    const chart = 'flowchart TD\nA -->';
    const html = renderToStaticMarkup(createElement(MermaidBlock, { chart, theme: 'dark' }));

    expect(html).toContain('<pre');
    expect(html).toContain('flowchart TD');
    expect(html).not.toContain('Syntax error in text');
  });

  it('renders cached SVG synchronously on remount, isolates by theme/chart, and evicts oldest beyond 64 entries', () => {
    const chart = 'flowchart TD\nA --> B';
    setCachedMermaidSvg(chart, 'dark', '<svg data-cached="dark">ok</svg>');

    const darkHit = renderToStaticMarkup(createElement(MermaidBlock, { chart, theme: 'dark' }));
    expect(darkHit).toContain('data-cached="dark"');
    expect(darkHit).not.toContain('<pre');

    const lightMiss = renderToStaticMarkup(createElement(MermaidBlock, { chart, theme: 'light' }));
    expect(lightMiss).toContain('<pre');
    expect(lightMiss).not.toContain('data-cached="dark"');

    // Fill cache to 64 total, touch entry 0 to refresh recency, then insert entry 65 to evict entry 1.
    resetMermaidThemeCacheForTest();
    for (let i = 0; i < 64; i += 1) {
      setCachedMermaidSvg(`graph TD\nN${i}-->M${i}`, 'dark', `<svg>${i}</svg>`);
    }
    expect(getCachedMermaidSvg('graph TD\nN0-->M0', 'dark')).toBe('<svg>0</svg>');
    setCachedMermaidSvg('graph TD\nN64-->M64', 'dark', '<svg>64</svg>');

    expect(getCachedMermaidSvg('graph TD\nN0-->M0', 'dark')).toBe('<svg>0</svg>');
    expect(getCachedMermaidSvg('graph TD\nN1-->M1', 'dark')).toBeNull();
    expect(getCachedMermaidSvg('graph TD\nN64-->M64', 'dark')).toBe('<svg>64</svg>');
  });
});
