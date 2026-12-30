import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MANIFESTS = [
  'package.json',
  'packages/shared/package.json',
  'apps/daemon/package.json',
  'apps/web/package.json',
  'apps/desktop/package.json',
];

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const VERSION_LINE_RE = /^(\s*"version"\s*:\s*)"([^"]*)"/m;

const rawArg = process.argv[2]?.trim() ?? '';
const nextVersion = rawArg.replace(/^v/, '');

if (!nextVersion || !SEMVER_RE.test(nextVersion)) {
  console.error('Usage: pnpm bump <semver> (e.g. pnpm bump 0.2.0)');
  process.exit(1);
}

for (const relPath of MANIFESTS) {
  const fullPath = path.join(ROOT_DIR, relPath);
  const content = await fs.readFile(fullPath, 'utf8');
  const match = VERSION_LINE_RE.exec(content);
  if (!match) {
    throw new Error(`Missing "version" field in ${relPath}`);
  }
  const prevVersion = match[2];
  if (prevVersion === nextVersion) {
    console.log(`${relPath}: ${prevVersion} (unchanged)`);
    continue;
  }
  const updated = content.replace(VERSION_LINE_RE, `$1"${nextVersion}"`);
  await fs.writeFile(fullPath, updated, 'utf8');
  console.log(`${relPath}: ${prevVersion} -> ${nextVersion}`);
}

console.log(`\nNext step: git tag v${nextVersion}`);
