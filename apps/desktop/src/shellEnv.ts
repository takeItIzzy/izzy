import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const START_MARKER = '__IZZY_ENV_START__';
const END_MARKER = '__IZZY_ENV_END__';
const SKIPPED_PROBED_KEYS = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'ELECTRON_RUN_AS_NODE']);

export function parseMarkedNullEnv(
  stdout: string,
  startMarker: string,
  endMarker: string,
): Record<string, string> {
  const startIdx = stdout.indexOf(startMarker);
  if (startIdx === -1) return {};
  const contentStart = startIdx + startMarker.length;
  const endIdx = stdout.indexOf(endMarker, contentStart);
  if (endIdx === -1) return {};

  const section = stdout.slice(contentStart, endIdx);
  const parsed: Record<string, string> = {};
  for (const entry of section.split('\0')) {
    if (!entry) continue;
    const eqIdx = entry.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = entry.slice(0, eqIdx);
    const value = entry.slice(eqIdx + 1);
    parsed[key] = value;
  }
  return parsed;
}

export function mergePathEntries(pathLists: readonly (string | undefined)[]): string {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of pathLists) {
    if (!list) continue;
    for (const rawEntry of list.split(':')) {
      const entry = rawEntry.trim();
      if (!entry || seen.has(entry)) continue;
      seen.add(entry);
      result.push(entry);
    }
  }
  return result.join(':');
}

function getFallbackToolDirs(homeDir: string): string[] {
  return [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    path.join(homeDir, '.local', 'bin'),
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ];
}

function probeLoginShellEnv(
  shellPath: string,
  baseEnv: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    const command = `printf "${START_MARKER}"; env -0; printf "${END_MARKER}"`;
    execFile(
      shellPath,
      ['-ilc', command],
      {
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: 2 * 1024 * 1024,
        env: { ...baseEnv, DISABLE_AUTO_UPDATE: 'true' },
      },
      (err, stdout) => {
        if (err || typeof stdout !== 'string') {
          resolve({});
          return;
        }
        resolve(parseMarkedNullEnv(stdout, START_MARKER, END_MARKER));
      },
    );
  });
}

export async function resolveMacGuiShellEnv(opts?: {
  readonly baseEnv?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
  readonly timeoutMs?: number;
}): Promise<NodeJS.ProcessEnv> {
  const baseEnv = opts?.baseEnv ?? process.env;
  const platform = opts?.platform ?? process.platform;
  if (platform !== 'darwin') {
    return { ...baseEnv };
  }

  const homeDir = opts?.homeDir ?? os.homedir();
  const fallbackPath = getFallbackToolDirs(homeDir).join(':');
  const shellPath = baseEnv.SHELL?.trim() || '/bin/zsh';
  const probed = await probeLoginShellEnv(shellPath, baseEnv, opts?.timeoutMs ?? 3000);

  const merged: NodeJS.ProcessEnv = { ...baseEnv };
  for (const [key, value] of Object.entries(probed)) {
    if (key === 'PATH') continue;
    if (SKIPPED_PROBED_KEYS.has(key)) continue;
    if (key.startsWith('IZZY_')) continue;
    if (Object.prototype.hasOwnProperty.call(baseEnv, key) && baseEnv[key] !== undefined) {
      continue;
    }
    merged[key] = value;
  }
  merged.PATH = mergePathEntries([probed.PATH, baseEnv.PATH, fallbackPath]);
  return merged;
}
