import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface DaemonConfig {
  readonly izzyHome: string;
  readonly dbPath: string;
  readonly worktreesDir: string;
  readonly scratchDir: string;
  readonly artifactsDir: string;
  readonly attachmentsDir: string;
  readonly shareSnapshotsDir: string;
  readonly butlerSandboxDir: string;
  readonly host: string;
  readonly port: number;
  readonly token: string;
  readonly maxWorktrees: number;
  readonly browseRoot: string;
  readonly autoServeTailscale: boolean;
  readonly notificationsEnabled: boolean;
  readonly webDistDir?: string;
  readonly desktopBrowserBridgeUrl?: string;
  readonly desktopBrowserBridgeToken?: string;
}

export function loadDaemonConfig(overrides: Partial<DaemonConfig> = {}): DaemonConfig {
  const envHome = process.env.IZZY_HOME?.trim();
  const izzyHome = overrides.izzyHome ?? (envHome ? path.resolve(envHome) : path.join(os.homedir(), '.izzy'));
  const envHost = process.env.IZZY_HOST?.trim();
  const host = overrides.host ?? (envHost || '127.0.0.1');
  const portRaw = process.env.IZZY_PORT;
  const parsedPort = portRaw !== undefined ? Number(portRaw) : 41931;
  const desktopBrowserBridgeUrl =
    'desktopBrowserBridgeUrl' in overrides
      ? overrides.desktopBrowserBridgeUrl?.trim() || undefined
      : process.env.IZZY_DESKTOP_BROWSER_BRIDGE_URL?.trim() || undefined;
  const desktopBrowserBridgeToken =
    'desktopBrowserBridgeToken' in overrides
      ? overrides.desktopBrowserBridgeToken?.trim() || undefined
      : process.env.IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN?.trim() || undefined;
  const envBrowseRoot = process.env.IZZY_BROWSE_ROOT?.trim();
  const browseRoot =
    overrides.browseRoot ?? (envBrowseRoot ? path.resolve(envBrowseRoot) : os.homedir());
  const envWebDistDir = process.env.IZZY_WEB_DIST_DIR?.trim();
  const disableTailscaleRaw = process.env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE?.trim().toLowerCase();
  const envEnableTailscaleAutoServe =
    disableTailscaleRaw === '0' || disableTailscaleRaw === 'false';
  const notificationsRaw = process.env.IZZY_NOTIFICATIONS_ENABLED?.trim().toLowerCase();
  const envNotificationsEnabled = notificationsRaw !== '0' && notificationsRaw !== 'false';
  const webDistDir =
    'webDistDir' in overrides
      ? overrides.webDistDir
      : envWebDistDir
        ? path.resolve(envWebDistDir)
        : undefined;

  return {
    izzyHome,
    dbPath: overrides.dbPath ?? path.join(izzyHome, 'izzy.db'),
    worktreesDir: overrides.worktreesDir ?? path.join(izzyHome, 'worktrees'),
    scratchDir: overrides.scratchDir ?? path.join(izzyHome, 'scratch'),
    artifactsDir: overrides.artifactsDir ?? path.join(izzyHome, 'artifacts'),
    attachmentsDir: overrides.attachmentsDir ?? path.join(izzyHome, 'attachments'),
    shareSnapshotsDir: overrides.shareSnapshotsDir ?? path.join(izzyHome, 'share-snapshots'),
    butlerSandboxDir: overrides.butlerSandboxDir ?? path.join(izzyHome, 'butler-sandbox'),
    host,
    port: overrides.port ?? (Number.isFinite(parsedPort) ? parsedPort : 41931),
    token: overrides.token ?? (process.env.IZZY_DAEMON_TOKEN?.trim() || crypto.randomBytes(24).toString('hex')),
    maxWorktrees: overrides.maxWorktrees ?? 15,
    browseRoot,
    autoServeTailscale: overrides.autoServeTailscale ?? envEnableTailscaleAutoServe,
    notificationsEnabled: overrides.notificationsEnabled ?? envNotificationsEnabled,
    ...(webDistDir ? { webDistDir } : {}),
    ...(desktopBrowserBridgeUrl ? { desktopBrowserBridgeUrl } : {}),
    ...(desktopBrowserBridgeToken ? { desktopBrowserBridgeToken } : {}),
  };
}

export async function ensureLayoutDirs(config: DaemonConfig): Promise<void> {
  await Promise.all([
    fs.mkdir(config.izzyHome, { recursive: true }),
    fs.mkdir(config.worktreesDir, { recursive: true }),
    fs.mkdir(config.scratchDir, { recursive: true }),
    fs.mkdir(config.artifactsDir, { recursive: true }),
    fs.mkdir(config.attachmentsDir, { recursive: true }),
    fs.mkdir(config.shareSnapshotsDir, { recursive: true }),
    fs.mkdir(config.butlerSandboxDir, { recursive: true }),
  ]);
}
