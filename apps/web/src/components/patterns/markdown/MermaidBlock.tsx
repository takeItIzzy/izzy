import { memo, useEffect, useId, useMemo, useState } from 'react';
import type { MermaidConfig } from 'mermaid';
import { cn } from '@/lib/utils';
import styles from '../MarkdownProse.module.css';

const MERMAID_DEBOUNCE_MS = 250;
const MERMAID_SVG_CACHE_LIMIT = 64;
const mermaidSvgCache = new Map<string, string>();
let lastMermaidTheme: string | null = null;
let mermaidRenderSeq = 0;

function makeMermaidCacheKey(chart: string, theme: 'light' | 'dark'): string {
  return `${theme}\0${chart.trim()}`;
}

export function getCachedMermaidSvg(chart: string, theme: 'light' | 'dark'): string | null {
  const trimmed = chart.trim();
  if (!trimmed) return null;
  const key = makeMermaidCacheKey(trimmed, theme);
  const hit = mermaidSvgCache.get(key);
  if (hit === undefined) return null;
  mermaidSvgCache.delete(key);
  mermaidSvgCache.set(key, hit);
  return hit;
}

export function setCachedMermaidSvg(chart: string, theme: 'light' | 'dark', svg: string): void {
  const trimmed = chart.trim();
  if (!trimmed) return;
  const key = makeMermaidCacheKey(trimmed, theme);
  mermaidSvgCache.delete(key);
  mermaidSvgCache.set(key, svg);
  while (mermaidSvgCache.size > MERMAID_SVG_CACHE_LIMIT) {
    const oldest = mermaidSvgCache.keys().next().value;
    if (oldest === undefined) break;
    mermaidSvgCache.delete(oldest);
  }
}

export interface MermaidRuntime {
  initialize(config: MermaidConfig): void;
  parse(text: string, parseOptions?: { suppressErrors?: boolean }): Promise<unknown>;
  render(id: string, text: string): Promise<{ svg: string }>;
}

function readCssToken(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function createMermaidConfig(): MermaidConfig {
  return {
    startOnLoad: false,
    suppressErrorRendering: true,
    theme: 'base',
    themeVariables: {
      background: readCssToken('--card', 'transparent'),
      primaryColor: readCssToken('--muted', 'transparent'),
      primaryTextColor: readCssToken('--foreground', 'currentColor'),
      primaryBorderColor: readCssToken('--border-strong', 'currentColor'),
      lineColor: readCssToken('--muted-foreground', 'currentColor'),
      secondaryColor: readCssToken('--background', 'transparent'),
      tertiaryColor: readCssToken('--surface-sidebar', 'transparent'),
    },
    securityLevel: 'strict',
    fontFamily: 'var(--ds-font-sans)',
  };
}

export function cleanupMermaidTempNodes(uniqueId: string): void {
  if (typeof document === 'undefined') return;
  document.getElementById(`d${uniqueId}`)?.remove();
  document.getElementById(uniqueId)?.remove();
}

export function resetMermaidThemeCacheForTest(): void {
  lastMermaidTheme = null;
  mermaidRenderSeq = 0;
  mermaidSvgCache.clear();
}

export async function renderMermaidChart(
  mermaid: MermaidRuntime,
  options: {
    chart: string;
    theme: 'light' | 'dark';
    renderId: string;
    isCancelled?: () => boolean;
  },
): Promise<string | null> {
  const trimmed = options.chart.trim();
  if (!trimmed) return null;

  if (lastMermaidTheme !== options.theme) {
    mermaid.initialize(createMermaidConfig());
    lastMermaidTheme = options.theme;
  }

  let uniqueId: string | null = null;
  try {
    const parsed = await mermaid.parse(trimmed, { suppressErrors: true });
    if (!parsed || options.isCancelled?.()) return null;

    mermaidRenderSeq += 1;
    uniqueId = `${options.renderId}_${mermaidRenderSeq}`;
    const res = await mermaid.render(uniqueId, trimmed);
    cleanupMermaidTempNodes(uniqueId);
    if (options.isCancelled?.()) return null;
    return res.svg;
  } catch {
    if (uniqueId) {
      cleanupMermaidTempNodes(uniqueId);
    }
    return null;
  }
}

export const MermaidBlock = memo(function MermaidBlock({
  chart,
  theme,
}: {
  chart: string;
  theme: 'light' | 'dark';
}) {
  const rawId = useId();
  const renderId = useMemo(() => `mmd_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`, [rawId]);
  const trimmedChart = chart.trim();
  const cacheKey = makeMermaidCacheKey(trimmedChart, theme);
  const cachedSvg = trimmedChart ? getCachedMermaidSvg(trimmedChart, theme) : null;
  const [renderedEntry, setRenderedEntry] = useState<{
    readonly key: string;
    readonly svg: string;
  } | null>(null);

  useEffect(() => {
    if (!trimmedChart || cachedSvg !== null) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const { default: mermaid } = await import('mermaid');
        if (cancelled) return;

        const rendered = await renderMermaidChart(mermaid, {
          chart: trimmedChart,
          theme,
          renderId,
          isCancelled: () => cancelled,
        });
        if (!cancelled && rendered) {
          setCachedMermaidSvg(trimmedChart, theme, rendered);
          setRenderedEntry({ key: cacheKey, svg: rendered });
        }
      })();
    }, MERMAID_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cacheKey, cachedSvg, trimmedChart, renderId, theme]);

  const displaySvg = trimmedChart
    ? (cachedSvg ?? (renderedEntry?.key === cacheKey ? renderedEntry.svg : null))
    : null;

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-border bg-card shadow-card">
      {displaySvg ? (
        <div
          className={cn(
            styles.mermaidBody,
            'flex justify-center overflow-x-auto overscroll-x-contain p-3',
          )}
          dangerouslySetInnerHTML={{ __html: displaySvg }}
        />
      ) : (
        <pre className="m-0 overflow-x-auto overscroll-x-contain p-3 text-[12px] text-secondary-foreground">
          {chart}
        </pre>
      )}
    </div>
  );
});
