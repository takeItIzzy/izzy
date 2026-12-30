import path from 'node:path';

export interface DesktopRuntimeProfile {
  readonly isPackaged: boolean;
  readonly appName: string;
  readonly windowTitle: string;
  readonly userDataDir: string;
  readonly izzyHome: string;
  readonly daemonHost: string;
  readonly daemonPort: string;
  readonly disableTailscaleAutoServe: boolean;
  readonly daemonEntryPath: string;
  readonly webDistDir: string;
  readonly webEntryPath: string;
  readonly devUrl?: string;
}

function parseBoolEnv(raw: string | undefined, fallback: boolean): boolean {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  return fallback;
}

export function resolveDesktopRuntimeProfile(opts: {
  readonly isPackaged: boolean;
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir: string;
  readonly appDataDir: string;
  readonly resourcesPath: string;
  readonly desktopDistDir: string;
}): DesktopRuntimeProfile {
  const { isPackaged, env, homeDir, appDataDir, resourcesPath, desktopDistDir } = opts;
  const envHome = env.IZZY_HOME?.trim();
  const envHost = env.IZZY_HOST?.trim();
  const envPort = env.IZZY_PORT?.trim();

  if (isPackaged) {
    const webDistDir = path.join(resourcesPath, 'web');
    return {
      isPackaged: true,
      appName: 'Izzy',
      windowTitle: 'Izzy',
      userDataDir: path.join(appDataDir, 'Izzy'),
      izzyHome: envHome ? path.resolve(envHome) : path.join(homeDir, '.izzy'),
      daemonHost: envHost || '0.0.0.0',
      daemonPort: envPort || '41931',
      disableTailscaleAutoServe: parseBoolEnv(env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE, true),
      daemonEntryPath: path.join(resourcesPath, 'daemon', 'index.cjs'),
      webDistDir,
      webEntryPath: path.join(webDistDir, 'index.html'),
    };
  }

  const webDistDir = path.resolve(desktopDistDir, '../../web/dist');
  const devUrl = env.IZZY_WEB_DEV_URL?.trim() || undefined;
  return {
    isPackaged: false,
    appName: 'Izzy Dev',
    windowTitle: 'Izzy (Dev)',
    userDataDir: path.join(appDataDir, 'Izzy Dev'),
    izzyHome: envHome ? path.resolve(envHome) : path.join(homeDir, '.izzy-dev'),
    daemonHost: envHost || '127.0.0.1',
    daemonPort: envPort || '41932',
    disableTailscaleAutoServe: parseBoolEnv(env.IZZY_DISABLE_TAILSCALE_AUTO_SERVE, true),
    daemonEntryPath: path.resolve(desktopDistDir, '../../daemon/dist/index.cjs'),
    webDistDir,
    webEntryPath: path.join(webDistDir, 'index.html'),
    ...(devUrl ? { devUrl } : {}),
  };
}
