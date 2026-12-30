import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPopupWindowOptions,
  classifyBrowserWindowOpen,
  DEFAULT_POPUP_HEIGHT,
  DEFAULT_POPUP_WIDTH,
  isAllowedGuestUrl,
  MIN_POPUP_HEIGHT,
  MIN_POPUP_WIDTH,
  sanitizeBrowserUserAgent,
} from '../browserPopupPolicy';

describe('isAllowedGuestUrl', () => {
  it('allows http, https, about:blank, and empty URLs', () => {
    assert.equal(isAllowedGuestUrl(''), true);
    assert.equal(isAllowedGuestUrl('   '), true);
    assert.equal(isAllowedGuestUrl('about:blank'), true);
    assert.equal(isAllowedGuestUrl('ABOUT:BLANK'), true);
    assert.equal(isAllowedGuestUrl('http://localhost:3000'), true);
    assert.equal(isAllowedGuestUrl('https://accounts.google.com/o/oauth2/v2/auth'), true);
  });

  it('rejects disallowed schemes', () => {
    assert.equal(isAllowedGuestUrl('file:///etc/passwd'), false);
    assert.equal(isAllowedGuestUrl('javascript:alert(1)'), false);
    assert.equal(isAllowedGuestUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isAllowedGuestUrl('chrome://settings'), false);
  });
});

describe('classifyBrowserWindowOpen', () => {
  it('allows OAuth and scripted popups', () => {
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'https://accounts.google.com/o/oauth2/v2/auth',
        frameName: '',
        features: '',
        disposition: 'new-window',
      }),
      { kind: 'allow_popup' },
    );
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'https://github.com/login/oauth/authorize',
        frameName: '_blank',
        features: 'width=520,height=680,resizable=yes',
        disposition: 'foreground-tab',
      }),
      { kind: 'allow_popup' },
    );
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'https://accounts.example.com/oauth/authorize',
        frameName: '_blank',
        features: 'popup=yes',
        disposition: 'foreground-tab',
      }),
      { kind: 'allow_popup' },
    );
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'https://example.com/auth',
        frameName: 'oauth_popup',
        features: '',
        disposition: 'foreground-tab',
      }),
      { kind: 'allow_popup' },
    );
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'about:blank',
        frameName: '_blank',
        features: '',
        disposition: 'foreground-tab',
      }),
      { kind: 'allow_popup' },
    );
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: '',
        frameName: '_blank',
        features: '',
        disposition: 'foreground-tab',
      }),
      { kind: 'allow_popup' },
    );
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'https://accounts.google.com/ServiceLogin',
        frameName: '_blank',
        features: '',
        disposition: 'foreground-tab',
        hasPostBody: true,
      }),
      { kind: 'allow_popup' },
    );
  });

  it('navigates standard target=_blank links in place', () => {
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'https://github.com/openai/codex',
        frameName: '_blank',
        features: '',
        disposition: 'foreground-tab',
      }),
      { kind: 'navigate_in_place', url: 'https://github.com/openai/codex' },
    );
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'https://example.com/docs',
        frameName: '',
        features: 'noopener,noreferrer',
        disposition: 'background-tab',
      }),
      { kind: 'navigate_in_place', url: 'https://example.com/docs' },
    );
    assert.deepEqual(
      classifyBrowserWindowOpen({
        url: 'https://example.com/guide',
        frameName: '_blank',
        features: 'popup=0,noopener',
        disposition: 'foreground-tab',
      }),
      { kind: 'navigate_in_place', url: 'https://example.com/guide' },
    );
  });

  it('denies disallowed URL schemes regardless of disposition or features', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,hi',
      'chrome://flags',
    ]) {
      assert.deepEqual(
        classifyBrowserWindowOpen({
          url,
          frameName: 'oauth',
          features: 'popup=yes,width=500,height=600',
          disposition: 'new-window',
        }),
        { kind: 'deny' },
      );
    }
  });
});

describe('buildPopupWindowOptions', () => {
  it('sets hardened defaults and preserves opener session inheritance', () => {
    const opts = buildPopupWindowOptions({
      features: '',
      anchorBounds: { x: 100, y: 50, width: 1380, height: 880 },
      platform: 'darwin',
    });

    assert.equal(opts.width, DEFAULT_POPUP_WIDTH);
    assert.equal(opts.height, DEFAULT_POPUP_HEIGHT);
    assert.equal(opts.minWidth, MIN_POPUP_WIDTH);
    assert.equal(opts.minHeight, MIN_POPUP_HEIGHT);
    assert.equal(opts.autoHideMenuBar, true);
    assert.equal(opts.frame, true);
    assert.equal(opts.titleBarStyle, 'default');
    assert.equal(opts.x, Math.round(100 + (1380 - DEFAULT_POPUP_WIDTH) / 2));
    assert.equal(opts.y, Math.round(50 + (880 - DEFAULT_POPUP_HEIGHT) / 2));

    assert.deepEqual(opts.webPreferences, {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    });
    assert.equal('partition' in opts.webPreferences!, false);
    assert.equal('session' in opts.webPreferences!, false);
    assert.equal('preload' in opts.webPreferences!, false);
  });

  it('respects explicit site dimensions and positions', () => {
    const opts = buildPopupWindowOptions({
      features: 'width=480,height=640,left=20,top=40',
      anchorBounds: { x: 100, y: 50, width: 1380, height: 880 },
      platform: 'linux',
    });

    assert.equal('width' in opts, false);
    assert.equal('height' in opts, false);
    assert.equal('x' in opts, false);
    assert.equal('y' in opts, false);
    assert.equal('titleBarStyle' in opts, false);
  });

  it('centers using parsed site dimensions when position is omitted', () => {
    const opts = buildPopupWindowOptions({
      features: 'width=400,height=500',
      anchorBounds: { x: 100, y: 100, width: 1000, height: 800 },
      platform: 'win32',
    });

    assert.equal('width' in opts, false);
    assert.equal('height' in opts, false);
    assert.equal(opts.x, 400);
    assert.equal(opts.y, 250);
    assert.equal('titleBarStyle' in opts, false);
  });
});

describe('sanitizeBrowserUserAgent', () => {
  it('strips production app and Electron tokens on macOS', () => {
    const raw =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Izzy/0.1.0 Chrome/134.0.6998.179 Electron/35.2.0 Safari/537.36';
    assert.equal(
      sanitizeBrowserUserAgent(raw),
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.179 Safari/537.36',
    );
  });

  it('strips dev app name containing spaces and Electron token', () => {
    const raw =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Izzy Dev/0.1.0 Chrome/134.0.6998.179 Electron/35.2.0 Safari/537.36';
    assert.equal(
      sanitizeBrowserUserAgent(raw),
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.179 Safari/537.36',
    );
  });

  it('handles Linux/Windows UAs and is idempotent on clean Chrome UAs', () => {
    const linuxRaw =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Izzy/0.1.0 Chrome/134.0.6998.179 Electron/35.2.0 Safari/537.36';
    const winRaw =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Izzy Dev/0.1.0 Chrome/134.0.6998.179 Electron/35.2.0 Safari/537.36';
    const cleanChrome =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.179 Safari/537.36';

    assert.equal(
      sanitizeBrowserUserAgent(linuxRaw),
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.179 Safari/537.36',
    );
    assert.equal(
      sanitizeBrowserUserAgent(winRaw),
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.179 Safari/537.36',
    );
    assert.equal(sanitizeBrowserUserAgent(cleanChrome), cleanChrome);
  });
});
