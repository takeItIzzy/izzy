import { memo, useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { BundledLanguage, Highlighter } from 'shiki/bundle/web';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useNearViewport } from '@/lib/useNearViewport';
import { cn } from '@/lib/utils';
import styles from '../MarkdownProse.module.css';

const LANG_ALIASES: Readonly<Record<string, string>> = {
  ts: 'typescript',
  js: 'javascript',
  py: 'python',
  sh: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
};

let highlighterPromise: Promise<{
  highlighter: Highlighter;
  bundledLanguages: Record<string, unknown>;
}> | null = null;
let cachedHighlighter: Highlighter | null = null;
const loadingLanguages = new Map<string, Promise<void>>();

function normalizeLang(lang: string): string {
  const lower = lang.trim().toLowerCase();
  return LANG_ALIASES[lower] ?? lower;
}

async function getSharedHighlighter(): Promise<{
  highlighter: Highlighter;
  bundledLanguages: Record<string, unknown>;
}> {
  if (!highlighterPromise) {
    highlighterPromise = import('shiki/bundle/web').then(
      async ({ createHighlighter, bundledLanguages }) => {
        const highlighter = await createHighlighter({
          themes: ['catppuccin-latte', 'catppuccin-mocha'],
          langs: [],
        });
        cachedHighlighter = highlighter;
        return { highlighter, bundledLanguages };
      },
    );
  }
  return highlighterPromise;
}

async function ensureLanguageLoaded(
  highlighter: Highlighter,
  bundledLanguages: Record<string, unknown>,
  rawLang: string,
): Promise<string> {
  const normalized = normalizeLang(rawLang);
  if (!normalized || normalized === 'text') return 'text';
  if (highlighter.getLoadedLanguages().includes(normalized)) return normalized;
  if (!(normalized in bundledLanguages)) return 'text';

  let pending = loadingLanguages.get(normalized);
  if (!pending) {
    pending = highlighter
      .loadLanguage(normalized as BundledLanguage)
      .catch(() => {
        // Fallback to plain text if dynamic grammar load fails
      })
      .finally(() => {
        loadingLanguages.delete(normalized);
      });
    loadingLanguages.set(normalized, pending);
  }
  await pending;
  return highlighter.getLoadedLanguages().includes(normalized) ? normalized : 'text';
}

function highlightWith(
  highlighter: Highlighter,
  code: string,
  safeLang: string,
  theme: 'light' | 'dark',
): string {
  return highlighter.codeToHtml(code, {
    lang: safeLang,
    theme: theme === 'dark' ? 'catppuccin-mocha' : 'catppuccin-latte',
  });
}

export const ShikiCodeBlock = memo(function ShikiCodeBlock({
  code,
  lang,
  theme,
}: {
  code: string;
  lang: string;
  theme: 'light' | 'dark';
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const isNearViewport = useNearViewport(containerRef, { rootMargin: '300px 0px' });
  const [html, setHtml] = useState<string | null>(() => {
    if (!cachedHighlighter) return null;
    const normalized = normalizeLang(lang);
    const safeLang =
      normalized === 'text' || cachedHighlighter.getLoadedLanguages().includes(normalized)
        ? normalized
        : null;
    if (!safeLang) return null;
    try {
      return highlightWith(cachedHighlighter, code, safeLang, theme);
    } catch {
      return null;
    }
  });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isNearViewport) return;
    let active = true;
    getSharedHighlighter()
      .then(async ({ highlighter, bundledLanguages }) => {
        const safeLang = await ensureLanguageLoaded(highlighter, bundledLanguages, lang);
        if (!active) return;
        setHtml(highlightWith(highlighter, code, safeLang, theme));
      })
      .catch(() => {
        // Keep plain <pre> fallback until Shiki resolves
      });
    return () => {
      active = false;
    };
  }, [code, isNearViewport, lang, theme]);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(code);
    if (!ok) {
      notifyToast('error', '复制失败');
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      ref={containerRef}
      className="my-2.5 overflow-hidden rounded-xl border border-border bg-card shadow-card"
    >
      <div className="flex items-center justify-between border-b border-border px-3.5 py-1.5 text-[11px] text-muted-foreground">
        <span className="font-mono tracking-wide uppercase">{lang || 'text'}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          title="复制代码"
          aria-label="复制代码"
          onClick={() => void handleCopy()}
          className="text-secondary-foreground hover:text-foreground"
        >
          {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
        </Button>
      </div>
      {html ? (
        <div
          className={cn(
            styles.codeBody,
            'overflow-x-auto overscroll-x-contain bg-background text-[12.5px] leading-[1.55]',
          )}
          // Shiki outputs highlighted HTML markup for local markdown code fences
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="m-0 overflow-x-auto overscroll-x-contain bg-background p-3 text-[12.5px] leading-[1.55] text-foreground">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
});
