import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { packager } from '@electron/packager';

const execFileAsync = promisify(execFile);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(desktopDir, '../..');

const BUNDLE_ID = 'com.izzy.desktop';
const APP_NAME = 'Izzy';
const INSTALL_PATH = '/Applications/Izzy.app';
const INSTALL_STAGING_PATH = '/Applications/.Izzy.app.staging';
const INSTALL_OLD_PATH = '/Applications/.Izzy.app.old';
const LAUNCH_ENV_KEYS = ['HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE'];

const shouldInstall = process.argv.includes('--install');
const SUPPORTED_ARCHES = new Set(['arm64', 'x64']);

export function resolvePackageArch(argv = process.argv, hostArch = process.arch) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--arch') {
      const value = argv[i + 1];
      if (!value || !SUPPORTED_ARCHES.has(value)) {
        throw new Error(`Unsupported --arch value: ${value ?? '(missing)'} (expected arm64 or x64)`);
      }
      return value;
    }
    if (arg.startsWith('--arch=')) {
      const value = arg.slice('--arch='.length);
      if (!value || !SUPPORTED_ARCHES.has(value)) {
        throw new Error(`Unsupported --arch value: ${value || '(missing)'} (expected arm64 or x64)`);
      }
      return value;
    }
  }
  return hostArch === 'x64' ? 'x64' : 'arm64';
}

export function buildCleanLaunchEnv(baseEnv = process.env) {
  const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  for (const key of LAUNCH_ENV_KEYS) {
    const value = baseEnv[key];
    if (typeof value === 'string' && value.length > 0) {
      env[key] = value;
    }
  }
  return env;
}

async function assertExists(filePath, label) {
  try {
    await fs.access(filePath);
  } catch {
    throw new Error(`Missing required artifact (${label}): ${filePath}`);
  }
}

async function isInstalledAppRunning() {
  try {
    await execFileAsync('pgrep', ['-f', `${INSTALL_PATH}/Contents/MacOS/${APP_NAME}`]);
    return true;
  } catch {
    return false;
  }
}

export async function waitForInstalledAppExit({
  isRunning = isInstalledAppRunning,
  requestQuit = () => execFileAsync('osascript', ['-e', `tell application id "${BUNDLE_ID}" to quit`]),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  timeoutMs = 5000,
  pollIntervalMs = 250,
} = {}) {
  if (!(await isRunning())) return false;
  try {
    await requestQuit();
  } catch {
    // Ignore AppleScript errors; polling below determines whether the app exited.
  }

  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    if (!(await isRunning())) return true;
    await sleep(pollIntervalMs);
  }
  if (!(await isRunning())) return true;
  throw new Error(`${INSTALL_PATH} is still running. Please quit Izzy.app first and re-run.`);
}

async function openInstalledApp() {
  await execFileAsync('/usr/bin/open', [INSTALL_PATH], { env: buildCleanLaunchEnv() });
}

export async function runInstallWithReopen({ waitForExit, install, reopen }) {
  const wasRunning = await waitForExit();
  await install();
  if (wasRunning) {
    await reopen();
  }
  return { reopened: wasRunning };
}

async function replaceInstalledApp(builtAppPath) {
  await fs.rm(INSTALL_STAGING_PATH, { recursive: true, force: true });
  await fs.rm(INSTALL_OLD_PATH, { recursive: true, force: true });

  await execFileAsync('ditto', [builtAppPath, INSTALL_STAGING_PATH]);

  let movedOld = false;
  try {
    await fs.access(INSTALL_PATH);
    await fs.rename(INSTALL_PATH, INSTALL_OLD_PATH);
    movedOld = true;
  } catch {
    // First-time install
  }

  try {
    await fs.rename(INSTALL_STAGING_PATH, INSTALL_PATH);
  } catch (err) {
    if (movedOld) {
      await fs.rename(INSTALL_OLD_PATH, INSTALL_PATH).catch(() => {});
    }
    throw err;
  }

  if (movedOld) {
    await fs.rm(INSTALL_OLD_PATH, { recursive: true, force: true });
  }

  await execFileAsync('xattr', ['-dr', 'com.apple.quarantine', INSTALL_PATH]).catch(() => {});
  await execFileAsync(
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
    ['-f', INSTALL_PATH],
  ).catch(() => {});
  await execFileAsync('mdimport', [INSTALL_PATH]).catch(() => {});
}

async function installToApplications(builtAppPath) {
  return runInstallWithReopen({
    waitForExit: waitForInstalledAppExit,
    install: () => replaceInstalledApp(builtAppPath),
    reopen: openInstalledApp,
  });
}

async function main() {
  if (process.platform !== 'darwin') {
    throw new Error('package-mac.mjs must be run on macOS');
  }

  const mainCjs = path.join(desktopDir, 'dist/main.cjs');
  const preloadCjs = path.join(desktopDir, 'dist/preload.cjs');
  const daemonCjs = path.join(repoRoot, 'apps/daemon/dist/index.cjs');
  const daemonSchema = path.join(repoRoot, 'apps/daemon/dist/schema.sql');
  const webDist = path.join(repoRoot, 'apps/web/dist');
  const webIndex = path.join(webDist, 'index.html');
  const iconIcns = path.join(desktopDir, 'assets/icon.icns');

  await Promise.all([
    assertExists(mainCjs, 'desktop main'),
    assertExists(preloadCjs, 'desktop preload'),
    assertExists(daemonCjs, 'daemon bundle'),
    assertExists(daemonSchema, 'daemon schema'),
    assertExists(webIndex, 'web dist'),
    assertExists(iconIcns, 'mac icon'),
  ]);

  const desktopPkg = JSON.parse(await fs.readFile(path.join(desktopDir, 'package.json'), 'utf8'));
  const electronPkg = JSON.parse(
    await fs.readFile(path.join(desktopDir, 'node_modules/electron/package.json'), 'utf8'),
  );
  const version = desktopPkg.version;
  const electronVersion = electronPkg.version;
  const arch = resolvePackageArch(process.argv, process.arch);

  const stageDir = path.join(desktopDir, '.stage-app');
  const stageAppDir = path.join(stageDir, 'app');
  const stageAppDistDir = path.join(stageAppDir, 'dist');
  const stageResourcesDaemonDir = path.join(stageDir, 'resources/daemon');
  const stageResourcesWebDir = path.join(stageDir, 'resources/web');
  const outDir = shouldInstall ? path.join(stageDir, 'out') : path.join(desktopDir, 'release');

  try {
    await fs.rm(stageDir, { recursive: true, force: true });
    await Promise.all([
      fs.mkdir(stageAppDistDir, { recursive: true }),
      fs.mkdir(stageResourcesDaemonDir, { recursive: true }),
    ]);

    await fs.writeFile(
      path.join(stageAppDir, 'package.json'),
      `${JSON.stringify(
        {
          name: 'izzy',
          productName: APP_NAME,
          version,
          main: 'dist/main.cjs',
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    await Promise.all([
      fs.copyFile(mainCjs, path.join(stageAppDistDir, 'main.cjs')),
      fs.copyFile(preloadCjs, path.join(stageAppDistDir, 'preload.cjs')),
      fs.copyFile(daemonCjs, path.join(stageResourcesDaemonDir, 'index.cjs')),
      fs.copyFile(daemonSchema, path.join(stageResourcesDaemonDir, 'schema.sql')),
      fs.cp(webDist, stageResourcesWebDir, { recursive: true }),
    ]);

    const appPaths = await packager({
      dir: stageAppDir,
      out: outDir,
      name: APP_NAME,
      executableName: APP_NAME,
      appBundleId: BUNDLE_ID,
      appCategoryType: 'public.app-category.developer-tools',
      platform: 'darwin',
      arch,
      electronVersion,
      asar: true,
      overwrite: true,
      icon: iconIcns,
      extraResource: [stageResourcesDaemonDir, stageResourcesWebDir],
      osxSign: false,
      extendInfo: {
        CFBundleDisplayName: APP_NAME,
        NSLocalNetworkUsageDescription:
          'Izzy needs local network access so paired devices on your LAN can connect to the local daemon.',
        NSMicrophoneUsageDescription:
          'Izzy needs microphone access for local offline voice-to-text input.',
      },
    });

    if (appPaths.length === 0) {
      throw new Error('@electron/packager produced no output');
    }
    const builtAppPath = path.join(appPaths[0], `${APP_NAME}.app`);
    await assertExists(builtAppPath, 'packaged .app bundle');

    await execFileAsync('codesign', ['--force', '--deep', '--sign', '-', builtAppPath]);
    await execFileAsync('codesign', ['--verify', '--deep', '--strict', builtAppPath]);
    console.log(`Packaged and signed: ${builtAppPath}`);

    if (shouldInstall) {
      const { reopened } = await installToApplications(builtAppPath);
      console.log('');
      console.log(`Installed: ${INSTALL_PATH} (v${version}, ${arch})`);
      if (reopened) {
        console.log(`Reopened:  ${INSTALL_PATH}`);
      }
      console.log('Production profile: ~/.izzy (0.0.0.0:41931)');
      console.log('Dev profile:        ~/.izzy-dev (127.0.0.1:41932)');
    }
  } finally {
    await fs.rm(stageDir, { recursive: true, force: true });
  }
}

const isDirectRun =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error('[package:mac] failed:', err);
    process.exit(1);
  });
}
