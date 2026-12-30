import { afterEach, describe, expect, it } from 'vitest';
import { loadDaemonConfig } from '../config';

const ORIGINAL_DISABLE = process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE;
const ORIGINAL_BRIDGE_URL = process.env.IZZY_DESKTOP_BROWSER_BRIDGE_URL;
const ORIGINAL_BRIDGE_TOKEN = process.env.IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN;

afterEach(() => {
  if (ORIGINAL_DISABLE === undefined) {
    delete process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE;
  } else {
    process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE = ORIGINAL_DISABLE;
  }
  if (ORIGINAL_BRIDGE_URL === undefined) {
    delete process.env.IZZY_DESKTOP_BROWSER_BRIDGE_URL;
  } else {
    process.env.IZZY_DESKTOP_BROWSER_BRIDGE_URL = ORIGINAL_BRIDGE_URL;
  }
  if (ORIGINAL_BRIDGE_TOKEN === undefined) {
    delete process.env.IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN;
  } else {
    process.env.IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN = ORIGINAL_BRIDGE_TOKEN;
  }
});

describe('loadDaemonConfig autoServeTailscale', () => {
  it('defaults to false when env var is unset', () => {
    delete process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE;
    expect(loadDaemonConfig().autoServeTailscale).toBe(false);
  });

  it('enables autoServeTailscale when env var is 0 or false', () => {
    process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE = '0';
    expect(loadDaemonConfig().autoServeTailscale).toBe(true);

    process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE = 'FALSE';
    expect(loadDaemonConfig().autoServeTailscale).toBe(true);
  });

  it('keeps autoServeTailscale disabled when env var is 1 or true', () => {
    process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE = '1';
    expect(loadDaemonConfig().autoServeTailscale).toBe(false);

    process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE = 'TRUE';
    expect(loadDaemonConfig().autoServeTailscale).toBe(false);
  });

  it('allows explicit override to win over env var', () => {
    process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE = '1';
    expect(loadDaemonConfig({ autoServeTailscale: true }).autoServeTailscale).toBe(true);

    process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE = '0';
    expect(loadDaemonConfig({ autoServeTailscale: false }).autoServeTailscale).toBe(false);
  });

  it('honors explicit undefined overrides for desktop bridge env vars', () => {
    process.env.IZZY_DESKTOP_BROWSER_BRIDGE_URL = 'http://127.0.0.1:41999';
    process.env.IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN = 'host-bridge-token';

    const inherited = loadDaemonConfig();
    expect(inherited.desktopBrowserBridgeUrl).toBe('http://127.0.0.1:41999');
    expect(inherited.desktopBrowserBridgeToken).toBe('host-bridge-token');

    const cleared = loadDaemonConfig({
      desktopBrowserBridgeUrl: undefined,
      desktopBrowserBridgeToken: undefined,
    });
    expect(cleared.desktopBrowserBridgeUrl).toBeUndefined();
    expect(cleared.desktopBrowserBridgeToken).toBeUndefined();
  });
});
