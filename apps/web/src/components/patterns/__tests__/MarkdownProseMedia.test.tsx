import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MarkdownProse, type MarkdownMediaAdapter } from '../MarkdownProse';
import { ImageArtifactView } from '../MediaArtifactViews';
import { MediaPreviewCard } from '../MediaPreviewCard';
import { MARKDOWN_COMPONENTS, shouldOpenMarkdownLinkInApp } from '../markdown/MarkdownProse';
import { extractMarkdownLinkTargets, transformMarkdownUrl } from '../markdown/markdownMediaTypes';

function createTestAdapter(): MarkdownMediaAdapter {
  const byTarget = new Map([
    [
      '/tmp/shot.png',
      {
        kind: 'image' as const,
        title: 'Desktop Shot',
        url: 'http://127.0.0.1:41931/api/artifacts/art_1/raw?token=t',
        sizeBytes: 2048,
        artifactId: 'art_1',
        status: 'ready' as const,
      },
    ],
    [
      'file:///tmp/shot.png',
      {
        kind: 'image' as const,
        title: 'Desktop Shot',
        url: 'http://127.0.0.1:41931/api/artifacts/art_1/raw?token=t',
        sizeBytes: 2048,
        artifactId: 'art_1',
        status: 'ready' as const,
      },
    ],
    [
      'file:///tmp/demo.mp4',
      {
        kind: 'video' as const,
        title: 'Demo Video',
        url: 'http://127.0.0.1:41931/api/artifacts/art_2/raw?token=t',
        sizeBytes: 4096,
        artifactId: 'art_2',
        status: 'ready' as const,
      },
    ],
  ]);

  return {
    resolveMedia(rawTarget, label) {
      const hit = byTarget.get(rawTarget);
      if (!hit) return null;
      return {
        ...hit,
        title: label?.trim() || hit.title,
      };
    },
    resolveArtifactLink(rawTarget) {
      if (rawTarget === 'reports/spec.md') {
        return {
          kind: 'markdown',
          artifactId: 'art_spec',
          title: 'Architecture Spec',
          displayPath: '/ws/reports/spec.md',
        };
      }
      return null;
    },
    resolveLocalFileLink(rawTarget) {
      if (rawTarget.startsWith('file:///')) {
        return {
          rawTarget,
          displayPath: rawTarget.replace(/^file:\/\//, '').replace(/#.*$/, ''),
        };
      }
      return null;
    },
    onPreviewImage: vi.fn(),
    onOpenArtifact: vi.fn(),
    onRevealArtifact: vi.fn(),
    onRevealLocalTarget: vi.fn(),
  };
}

describe('transformMarkdownUrl', () => {
  it('preserves file://, http(s), relative and POSIX paths while blocking dangerous schemes', () => {
    expect(transformMarkdownUrl('file:///Users/me/shot.png')).toBe('file:///Users/me/shot.png');
    expect(transformMarkdownUrl('/Users/me/shot.png')).toBe('/Users/me/shot.png');
    expect(transformMarkdownUrl('shots/home.png')).toBe('shots/home.png');
    expect(transformMarkdownUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(transformMarkdownUrl('javascript:alert(1)')).toBe('');
    expect(transformMarkdownUrl('data:text/html,<script>1</script>')).toBe('');
    expect(transformMarkdownUrl('//evil.example.com/x')).toBe('');
  });
});

describe('MarkdownProse unified media rendering', () => {
  it('attaches tooltip and context menu triggers to artifact and local file links without altering plain text offsets', () => {
    const adapter = createTestAdapter();
    const md = '查看 [report](reports/spec.md) 与 [script](file:///tmp/run.py#L4)。';
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <MarkdownProse content={md} mediaAdapter={adapter} />
      </TooltipProvider>,
    );
    expect(html).toContain('data-slot="context-menu-trigger"');
    expect(html.replace(/<[^>]+>/g, '')).toBe('查看 report 与 script。');
  });

  it('renders B-style MediaPreviewCard for both markdown images and media links, including repeats, without invalid p>div nesting', () => {
    const adapter = createTestAdapter();
    const md = [
      'First embed:',
      '',
      '![First Shot](/tmp/shot.png)',
      '',
      '- Link as media: [Second Shot](file:///tmp/shot.png)',
      '- Repeated again: [Third Shot](file:///tmp/shot.png)',
      '- Video link: [Walkthrough](file:///tmp/demo.mp4)',
      '- Report link: [Spec](reports/spec.md)',
      '- Code link: [App.tsx](file:///repo/App.tsx)',
      '',
      'Inline code `![CodeImg](/tmp/shot.png)` and `[CodeLink](file:///tmp/shot.png)` must stay code.',
      '',
      '```md',
      '![FencedImg](/tmp/shot.png)',
      '[FencedLink](file:///tmp/shot.png)',
      '```',
    ].join('\n');

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <MarkdownProse content={md} mediaAdapter={adapter} />
      </TooltipProvider>,
    );

    // Every image and media link renders the full B-style MediaPreviewCard (4 total: 3 images + 1 video)
    const imgCardMatches =
      html.match(
        /<img\b[^>]*src="http:\/\/127\.0\.0\.1:41931\/api\/artifacts\/art_1\/raw\?token=t"/g,
      ) ?? [];
    expect(imgCardMatches).toHaveLength(3);
    expect(html).toContain('First Shot');
    expect(html).toContain('Second Shot');
    expect(html).toContain('Third Shot');
    expect(html).toContain('2.0 KB');

    // Video card rendered with link label as header title
    expect(html).toContain('<video');
    expect(html).toContain('art_2/raw?token=t');
    expect(html).toContain('Walkthrough');

    // Header actions present
    expect(html).toContain('aria-label="在右侧预览"');
    expect(html).toContain('aria-label="放大"');

    // Non-media links stay anchors while preserving file:// href
    expect(html).toContain('href="reports/spec.md"');
    expect(html).toContain('href="file:///repo/App.tsx"');

    // Zero <div ...> nested inside <p>
    expect(/<p(?:\s[^>]*)?>(?:(?!<\/p>)[\s\S])*<div\b/.test(html)).toBe(false);
  });

  it('extracts markdown link targets while skipping fenced and inline code', () => {
    const targets = extractMarkdownLinkTargets(
      [
        '![A](/tmp/a.png)',
        '`![Ignored](/tmp/ignored.png)`',
        '```ts',
        '[Ignored2](file:///tmp/ignored2.png)',
        '```',
        '[B](file:///tmp/b.png)',
      ].join('\n'),
    );
    expect(targets).toEqual(['/tmp/a.png', 'file:///tmp/b.png']);
  });
});

describe('shouldOpenMarkdownLinkInApp', () => {
  const baseEvent = {
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    button: 0,
  };

  it('opens unmodified left-clicks with collapsed selection inside the app', () => {
    expect(shouldOpenMarkdownLinkInApp(baseEvent, true)).toBe(true);
  });

  it('bypasses in-app navigation for modifier clicks, middle clicks, or active text selection', () => {
    expect(shouldOpenMarkdownLinkInApp({ ...baseEvent, metaKey: true }, true)).toBe(false);
    expect(shouldOpenMarkdownLinkInApp({ ...baseEvent, ctrlKey: true }, true)).toBe(false);
    expect(shouldOpenMarkdownLinkInApp({ ...baseEvent, shiftKey: true }, true)).toBe(false);
    expect(shouldOpenMarkdownLinkInApp({ ...baseEvent, altKey: true }, true)).toBe(false);
    expect(shouldOpenMarkdownLinkInApp({ ...baseEvent, button: 1 }, true)).toBe(false);
    expect(shouldOpenMarkdownLinkInApp(baseEvent, false)).toBe(false);
  });

  it('renders https links cleanly when onOpenUrl and onOpenExternalUrl are provided', () => {
    const html = renderToStaticMarkup(
      <MarkdownProse
        content="Visit [Docs](https://example.com/docs) for details."
        onOpenUrl={vi.fn()}
        onOpenExternalUrl={vi.fn()}
      />,
    );
    expect(html).toContain('href="https://example.com/docs"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('>Docs</a>');
    expect(/<p(?:\s[^>]*)?>(?:(?!<\/p>)[\s\S])*<div\b/.test(html)).toBe(false);
  });
});

describe('MediaPreviewCard and ImageArtifactView framing and header alignment', () => {
  it('renders embedded MediaPreviewCard with white header and single-layer gray body while keeping standalone ImageArtifactView framed', () => {
    const cardHtml = renderToStaticMarkup(
      <MediaPreviewCard
        kind="image"
        title="chart_4_exits_and_review_backlog.png"
        url="http://127.0.0.1:41931/api/artifacts/art_1/raw"
        sizeBytes={440934}
        status="ready"
        onOpenPreview={vi.fn()}
        onPreview={vi.fn()}
      />,
    );

    expect(cardHtml).toContain('border-b border-border bg-card');
    expect(cardHtml).not.toContain('bg-muted/60');
    expect(cardHtml).toContain('group relative bg-background p-3');
    expect(cardHtml).not.toMatch(/(?:^|[\s"])p-2\.5(?:[\s"]|$)/);
    expect(cardHtml).not.toContain('rounded-xl border border-border');
    expect(cardHtml.match(/\[text-box:trim-both_cap_alphabetic\]/g)).toHaveLength(2);
    expect(cardHtml).toContain('aria-label="在右侧预览"');
    expect(cardHtml).toContain('lucide-panel-right');
    expect(cardHtml).not.toContain('lucide-panel-right-open');

    const mobileCardHtml = renderToStaticMarkup(
      <MediaPreviewCard
        kind="image"
        title="chart_4_exits_and_review_backlog.png"
        url="http://127.0.0.1:41931/api/artifacts/art_1/raw"
        sizeBytes={440934}
        status="ready"
        openActionVariant="preview"
        onOpenPreview={vi.fn()}
        onPreview={vi.fn()}
      />,
    );
    expect(mobileCardHtml).toContain('aria-label="打开预览"');
    expect(mobileCardHtml).toContain('title="打开预览"');
    expect(mobileCardHtml).toContain('data-size="icon-sm"');
    expect(mobileCardHtml).toContain('touch-manipulation');
    expect(mobileCardHtml).toContain('lucide-chevron-right');
    expect(mobileCardHtml).not.toContain('lucide-panel-right');

    const previewAdapter: MarkdownMediaAdapter = {
      ...createTestAdapter(),
      openActionVariant: 'preview',
    };
    const mdPreviewHtml = renderToStaticMarkup(
      <TooltipProvider>
        <MarkdownProse content="![Shot](/tmp/shot.png)" mediaAdapter={previewAdapter} />
      </TooltipProvider>,
    );
    expect(mdPreviewHtml).toContain('aria-label="打开预览"');
    expect(mdPreviewHtml).toContain('lucide-chevron-right');
    expect(mdPreviewHtml).not.toContain('lucide-panel-right');

    const standaloneHtml = renderToStaticMarkup(
      <ImageArtifactView
        artifact={{
          title: 'Standalone Shot',
          rawUrl: 'http://127.0.0.1:41931/api/artifacts/art_1/raw',
        }}
      />,
    );
    expect(standaloneHtml).toContain('bg-background');
    expect(standaloneHtml).toContain('rounded-xl border border-border');
  });
});

describe('MarkdownProse table wrapper', () => {
  it('wraps GFM tables in a scroll container without invalid p>div nesting', () => {
    const md = [
      '| 指标 | 上线前 | 上线后 |',
      '| --- | --- | --- |',
      '| 耗时 | `14.24s` | `9.39s` |',
    ].join('\n');

    const html = renderToStaticMarkup(<MarkdownProse content={md} />);
    expect(html).toMatch(/<div class="[^"]*tableWrap[^"]*"><table>/);
    expect(html).toMatch(/<code(?:\s[^>]*)?>14\.24s<\/code>/);
    expect(/<p(?:\s[^>]*)?>(?:(?!<\/p>)[\s\S])*<div\b/.test(html)).toBe(false);
  });

  it('renders local file anchors with resolveLocalFileLink and accepts onOpenLocalTarget', () => {
    const adapter: MarkdownMediaAdapter = {
      resolveMedia: () => null,
      resolveLocalFileLink: (rawTarget) => ({
        rawTarget,
        displayPath: '/repo/main/recovery-receipt.json',
      }),
      onPreviewImage: vi.fn(),
      onOpenLocalTarget: vi.fn(),
    };

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <MarkdownProse
          content="[恢复回执](/repo/main/recovery-receipt.json)"
          mediaAdapter={adapter}
        />
      </TooltipProvider>,
    );
    expect(html).toContain('href="/repo/main/recovery-receipt.json"');
    expect(html).toContain('>恢复回执</a>');
  });

  it('uses module-scoped MARKDOWN_COMPONENTS so dynamic callbacks keep stable component identities', () => {
    expect(typeof MARKDOWN_COMPONENTS.code).toBe('function');
    expect(typeof MARKDOWN_COMPONENTS.pre).toBe('function');
    expect(typeof MARKDOWN_COMPONENTS.table).toBe('function');
    expect(typeof MARKDOWN_COMPONENTS.p).toBe('function');
    expect(typeof MARKDOWN_COMPONENTS.img).toBe('function');
    expect(typeof MARKDOWN_COMPONENTS.a).toBe('function');

    const md = '查看 [Docs](https://example.com/docs)。';
    const first = renderToStaticMarkup(
      <MarkdownProse content={md} onOpenUrl={() => {}} onOpenExternalUrl={() => {}} />,
    );
    const second = renderToStaticMarkup(
      <MarkdownProse content={md} onOpenUrl={() => {}} onOpenExternalUrl={() => {}} />,
    );
    expect(first).toBe(second);
    expect(first).toContain('href="https://example.com/docs"');
  });
});

describe('MarkdownProse math parsing', () => {
  it('keeps single-dollar file links and currency prose out of KaTeX for both breaks modes', () => {
    const md = '路由 [s.$code.tsx](file:///repo/app/src/routes/s.$code.tsx)，价格 $10 - $20。';

    for (const breaks of [false, true]) {
      const html = renderToStaticMarkup(<MarkdownProse content={md} breaks={breaks} />);
      expect(html).not.toContain('katex');
      expect(html).toContain('href="file:///repo/app/src/routes/s.$code.tsx"');
      expect(html).toContain('>s.$code.tsx</a>');
      expect(html).toContain('$10 - $20');
    }
  });

  it('renders explicit double-dollar inline and block math with KaTeX', () => {
    const inlineHtml = renderToStaticMarkup(<MarkdownProse content="公式 $$E = mc^2$$" />);
    expect(inlineHtml).toContain('class="katex"');

    const blockHtml = renderToStaticMarkup(<MarkdownProse content={'$$\n\\sum_{i=1}^{n} i\n$$'} />);
    expect(blockHtml).toContain('class="katex-display"');
  });
});
