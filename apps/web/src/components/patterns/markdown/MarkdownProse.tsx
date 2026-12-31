import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { cn } from '@/lib/utils';
import styles from '../MarkdownProse.module.css';
import {
  MARKDOWN_COMPONENTS,
  MarkdownRenderContext,
  shouldOpenMarkdownLinkInApp,
  type MarkdownRenderContextValue,
} from './markdownComponents';
import { transformMarkdownUrl, type MarkdownMediaAdapter } from './markdownMediaTypes';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
}

function remarkSoftBreaks() {
  return (tree: MdastNode) => {
    const visit = (node: MdastNode) => {
      if (!Array.isArray(node.children)) return;
      const next: MdastNode[] = [];
      for (const child of node.children) {
        if (
          child.type === 'text' &&
          typeof child.value === 'string' &&
          child.value.includes('\n')
        ) {
          const parts = child.value.split(/\r?\n/);
          for (let i = 0; i < parts.length; i++) {
            const part = parts[i]!;
            if (part.length > 0) next.push({ type: 'text', value: part });
            if (i < parts.length - 1) next.push({ type: 'break' });
          }
        } else {
          visit(child);
          next.push(child);
        }
      }
      node.children = next;
    };
    visit(tree);
  };
}

const REMARK_MATH_OPTIONS = { singleDollarTextMath: false } as const;
const REMARK_PLUGINS: ComponentProps<typeof ReactMarkdown>['remarkPlugins'] = [
  remarkGfm,
  [remarkMath, REMARK_MATH_OPTIONS],
];
const REMARK_PLUGINS_WITH_BREAKS: ComponentProps<typeof ReactMarkdown>['remarkPlugins'] = [
  remarkGfm,
  [remarkMath, REMARK_MATH_OPTIONS],
  remarkSoftBreaks,
];
const REHYPE_PLUGINS = [rehypeKatex];

export { MARKDOWN_COMPONENTS, shouldOpenMarkdownLinkInApp };
export type {
  MarkdownMediaAdapter,
  ResolvedMarkdownArtifactLink,
  ResolvedMarkdownLocalFileLink,
  ResolvedMarkdownMedia,
} from './markdownMediaTypes';

export interface MarkdownProseProps {
  content: string;
  theme?: 'light' | 'dark';
  className?: string;
  mediaAdapter?: MarkdownMediaAdapter;
  readonly lightweight?: boolean;
  readonly compact?: boolean;
  readonly breaks?: boolean;
  readonly tone?: 'default' | 'inverted';
  readonly onOpenUrl?: (url: string) => void;
  readonly onOpenExternalUrl?: (url: string) => void;
}

const MemoizedMarkdownAst = memo(function MemoizedMarkdownAst({
  content,
  breaks,
}: {
  readonly content: string;
  readonly breaks: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={breaks ? REMARK_PLUGINS_WITH_BREAKS : REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      urlTransform={transformMarkdownUrl}
      components={MARKDOWN_COMPONENTS}
    >
      {content}
    </ReactMarkdown>
  );
});

/**
 * Shared GFM + Math/KaTeX + lazy Mermaid/Shiki markdown renderer styled via L0 tokens.
 */
export const MarkdownProse = memo(function MarkdownProse({
  content,
  theme = 'light',
  className,
  mediaAdapter,
  lightweight = false,
  compact = false,
  breaks = false,
  tone = 'default',
  onOpenUrl,
  onOpenExternalUrl,
}: MarkdownProseProps) {
  const handlersRef = useRef({ onOpenUrl, onOpenExternalUrl });
  useIsomorphicLayoutEffect(() => {
    handlersRef.current = { onOpenUrl, onOpenExternalUrl };
  });

  const invokeOpenUrl = useCallback((url: string) => {
    handlersRef.current.onOpenUrl?.(url);
  }, []);
  const invokeOpenExternalUrl = useCallback((url: string) => {
    handlersRef.current.onOpenExternalUrl?.(url);
  }, []);

  const hasOpenUrl = Boolean(onOpenUrl);
  const hasOpenExternalUrl = Boolean(onOpenExternalUrl);

  const renderContextValue = useMemo<MarkdownRenderContextValue>(
    () => ({
      theme,
      lightweight,
      mediaAdapter,
      openUrl: hasOpenUrl ? invokeOpenUrl : undefined,
      openExternalUrl: hasOpenExternalUrl ? invokeOpenExternalUrl : undefined,
    }),
    [
      hasOpenExternalUrl,
      hasOpenUrl,
      invokeOpenExternalUrl,
      invokeOpenUrl,
      lightweight,
      mediaAdapter,
      theme,
    ],
  );

  return (
    <div
      className={cn(
        styles.prose,
        compact && styles.compact,
        tone === 'inverted' && styles.inverted,
        className,
      )}
    >
      <MarkdownRenderContext.Provider value={renderContextValue}>
        <MemoizedMarkdownAst content={content} breaks={breaks} />
      </MarkdownRenderContext.Provider>
    </div>
  );
});
