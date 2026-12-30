import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactMeta } from '@izzy/shared';
import {
  buildHtmlIframeKey,
  resolveHtmlBrowserOpenUrl,
  SandboxedHtmlFrame,
} from '../SandboxedHtmlFrame';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolveHtmlBrowserOpenUrl', () => {
  it('returns HTTP and HTTPS preview/snapshot URLs verbatim and resolves relative /preview/ URLs against origin', () => {
    const localRaw = 'http://127.0.0.1:41234/preview/artifacts/tok/art_1/ver_1/report.html';
    const remoteRaw = 'https://example.com/artifacts/preview.html';
    expect(resolveHtmlBrowserOpenUrl(localRaw)).toBe(localRaw);
    expect(resolveHtmlBrowserOpenUrl(remoteRaw)).toBe(remoteRaw);

    vi.stubGlobal('window', { location: { origin: 'https://izzy.tail.ts.net' } });
    expect(resolveHtmlBrowserOpenUrl('/preview/artifacts/tok/art_1/ver_1/report.html')).toBe(
      'https://izzy.tail.ts.net/preview/artifacts/tok/art_1/ver_1/report.html',
    );
  });

  it('returns null for /api relative, blob, empty, or undefined URLs so callers fall back safely', () => {
    expect(resolveHtmlBrowserOpenUrl('/api/artifacts/art_12b7d3de/raw')).toBeNull();
    expect(resolveHtmlBrowserOpenUrl('blob:http://localhost:5173/1234-5678')).toBeNull();
    expect(resolveHtmlBrowserOpenUrl('')).toBeNull();
    expect(resolveHtmlBrowserOpenUrl(undefined)).toBeNull();
  });
});

describe('SandboxedHtmlFrame previewUrl mode', () => {
  it('renders sandboxed iframe with src instead of srcDoc when previewUrl is provided without requiring content', () => {
    const artifact: ArtifactMeta = {
      id: 'art_html',
      workspaceId: 'ws_1',
      sessionId: 'ses_1',
      kind: 'html',
      title: 'report.html',
      mimeType: 'text/html; charset=utf-8',
      sizeBytes: 512,
      rawUrl: '/api/artifacts/art_html/versions/av_1/raw',
      previewUrl: '/preview/artifacts/tok/art_html/av_1/report.html',
      createdAt: 1,
      updatedAt: 2,
    };
    const html = renderToStaticMarkup(
      createElement(SandboxedHtmlFrame, { artifact, previewUrl: artifact.previewUrl }),
    );
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).toContain('src="/preview/artifacts/tok/art_html/av_1/report.html"');
    expect(html).not.toContain('srcDoc=');
    expect(html).not.toContain('srcdoc=');
    expect(html).not.toContain('加载中...');
    expect(html).not.toContain('aria-label="源码"');

    const headlessHtml = renderToStaticMarkup(
      createElement(SandboxedHtmlFrame, {
        artifact,
        previewUrl: artifact.previewUrl,
        showHeader: false,
      }),
    );
    expect(headlessHtml).not.toContain('aria-label="视口宽度"');
  });
});

describe('buildHtmlIframeKey', () => {
  it('returns null while HTML content is still undefined so sandboxed iframe mount waits', () => {
    expect(buildHtmlIframeKey('art_1', 100, undefined)).toBeNull();
  });

  it('returns a deterministic key once content is present and changes on any update', () => {
    const emptyKey = buildHtmlIframeKey('art_1', 100, '');
    expect(emptyKey).not.toBeNull();

    const k1 = buildHtmlIframeKey('art_1', 100, '<h1>Hello</h1>');
    const k1Repeat = buildHtmlIframeKey('art_1', 100, '<h1>Hello</h1>');
    const kEqualLenEdit = buildHtmlIframeKey('art_1', 100, '<h1>World</h1>');
    const kUpdatedAt = buildHtmlIframeKey('art_1', 200, '<h1>Hello</h1>');
    const kOtherId = buildHtmlIframeKey('art_2', 100, '<h1>Hello</h1>');

    expect(k1).toBe(k1Repeat);
    expect(k1).not.toBe(kEqualLenEdit);
    expect(k1).not.toBe(kUpdatedAt);
    expect(k1).not.toBe(kOtherId);
  });
});
