import { describe, expect, it } from 'vitest';
import { isAllowedWebviewUrl, isNavigableBrowserUrl, normalizeBrowserUrl } from '../webviewTypes';

describe('isAllowedWebviewUrl', () => {
  it('permits about:blank and HTTP/HTTPS URLs only', () => {
    expect(isAllowedWebviewUrl('about:blank')).toBe(true);
    expect(isAllowedWebviewUrl('  ABOUT:BLANK  ')).toBe(true);
    expect(isAllowedWebviewUrl('http://127.0.0.1:41931/api/artifacts/art_1/raw')).toBe(true);
    expect(isAllowedWebviewUrl('https://github.com/openai')).toBe(true);
  });

  it('rejects file, javascript, data, and relative URLs', () => {
    expect(isAllowedWebviewUrl('')).toBe(false);
    expect(isAllowedWebviewUrl('   ')).toBe(false);
    expect(isAllowedWebviewUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedWebviewUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedWebviewUrl('data:text/html,<h1>hi</h1>')).toBe(false);
    expect(isAllowedWebviewUrl('/relative/path')).toBe(false);
  });
});

describe('normalizeBrowserUrl', () => {
  it('normalizes valid URLs and bare hosts', () => {
    expect(normalizeBrowserUrl('  about:blank  ')).toBe('about:blank');
    expect(normalizeBrowserUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(normalizeBrowserUrl('http://localhost:5173')).toBe('http://localhost:5173');
    expect(normalizeBrowserUrl('localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeBrowserUrl('localhost:3000/api?q=1')).toBe('http://localhost:3000/api?q=1');
    expect(normalizeBrowserUrl('127.0.0.1:41931')).toBe('http://127.0.0.1:41931');
    expect(normalizeBrowserUrl('example.com')).toBe('http://example.com');
  });

  it('returns null for empty, malformed, or disallowed inputs', () => {
    expect(normalizeBrowserUrl('')).toBeNull();
    expect(normalizeBrowserUrl('   ')).toBeNull();
    expect(normalizeBrowserUrl('abc')).toBeNull();
    expect(normalizeBrowserUrl('hello world')).toBeNull();
    expect(normalizeBrowserUrl('https://')).toBeNull();
    expect(normalizeBrowserUrl('http://exa mple.com')).toBeNull();
    expect(normalizeBrowserUrl('example.')).toBeNull();
    expect(normalizeBrowserUrl('999.0.0.1')).toBeNull();
    expect(normalizeBrowserUrl('file:///Users/test/a.html')).toBeNull();
    expect(normalizeBrowserUrl('javascript:void(0)')).toBeNull();
    expect(normalizeBrowserUrl('/api/artifacts/art_1/raw')).toBeNull();
  });
});

describe('isNavigableBrowserUrl', () => {
  it('accepts valid navigable HTTP(S) hosts/domains and rejects about:blank or plain text', () => {
    expect(isNavigableBrowserUrl('example.com/docs')).toBe(true);
    expect(isNavigableBrowserUrl('localhost:5173')).toBe(true);
    expect(isNavigableBrowserUrl('http://[::1]:3000')).toBe(true);
    expect(isNavigableBrowserUrl('about:blank')).toBe(false);
    expect(isNavigableBrowserUrl('not a url')).toBe(false);
    expect(isNavigableBrowserUrl('localhost')).toBe(true);
  });
});
