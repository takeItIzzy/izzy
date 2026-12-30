import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const execFileAsync = promisify(execFile);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(desktopDir, '../..');
const svgPath = path.join(repoRoot, 'apps/web/public/izzy-logo.svg');
const outIcnsPath = path.join(desktopDir, 'assets/icon.icns');

const ICON_ENTRIES = [
  { name: 'icon_16x16.png', size: 16 },
  { name: 'icon_16x16@2x.png', size: 32 },
  { name: 'icon_32x32.png', size: 32 },
  { name: 'icon_32x32@2x.png', size: 64 },
  { name: 'icon_128x128.png', size: 128 },
  { name: 'icon_128x128@2x.png', size: 256 },
  { name: 'icon_256x256.png', size: 256 },
  { name: 'icon_256x256@2x.png', size: 512 },
  { name: 'icon_512x512.png', size: 512 },
  { name: 'icon_512x512@2x.png', size: 1024 },
];

async function findBrowserExecutable() {
  const candidates = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  const pwRoot = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  try {
    const entries = await fs.readdir(pwRoot);
    for (const entry of entries.sort().reverse()) {
      if (entry.startsWith('chromium_headless_shell-')) {
        for (const arch of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64']) {
          candidates.unshift(path.join(pwRoot, entry, arch, 'chrome-headless-shell'));
        }
      } else if (entry.startsWith('chromium-')) {
        for (const arch of ['chrome-mac-arm64', 'chrome-mac-x64']) {
          candidates.unshift(
            path.join(
              pwRoot,
              entry,
              arch,
              'Google Chrome for Testing.app',
              'Contents',
              'MacOS',
              'Google Chrome for Testing',
            ),
          );
        }
      }
    }
  } catch {
    // Fallback to system Chrome
  }

  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error('No Chromium / Chrome binary found for icon generation');
}

async function main() {
  if (process.platform !== 'darwin') {
    throw new Error('generate-mac-icon.mjs must be run on macOS');
  }

  const svgContent = await fs.readFile(svgPath, 'utf8');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mac-icon-'));
  const basePng = path.join(tmpDir, 'icon-1024.png');
  const iconsetDir = path.join(tmpDir, 'Izzy.iconset');

  try {
    await fs.mkdir(iconsetDir, { recursive: true });
    await fs.mkdir(path.dirname(outIcnsPath), { recursive: true });

    const executablePath = await findBrowserExecutable();
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const page = await browser.newPage({
        viewport: { width: 1024, height: 1024 },
        deviceScaleFactor: 1,
      });
      const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 1024px;
        height: 1024px;
        background: transparent;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .wrap {
        width: 824px;
        height: 824px;
        display: flex;
        align-items: center;
        justify-content: center;
        filter: drop-shadow(0 18px 26px rgba(30, 38, 92, 0.28));
      }
      .wrap > svg {
        width: 824px;
        height: 824px;
        display: block;
      }
    </style>
  </head>
  <body>
    <div class="wrap">${svgContent}</div>
  </body>
</html>`;
      await page.setContent(html, { waitUntil: 'load' });
      await page.screenshot({ path: basePng, omitBackground: true });
    } finally {
      await browser.close();
    }

    for (const entry of ICON_ENTRIES) {
      const dest = path.join(iconsetDir, entry.name);
      await execFileAsync('sips', ['-z', String(entry.size), String(entry.size), basePng, '--out', dest]);
    }

    await execFileAsync('iconutil', ['-c', 'icns', '-o', outIcnsPath, iconsetDir]);
    console.log(`Generated ${outIcnsPath}`);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[icon:mac] failed:', err);
  process.exit(1);
});
