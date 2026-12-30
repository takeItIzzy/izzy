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

const firstArg = process.argv[2]?.trim() ?? '';

async function readManifestVersion(relPath) {
  const fullPath = path.join(ROOT_DIR, relPath);
  const content = await fs.readFile(fullPath, 'utf8');
  const match = VERSION_LINE_RE.exec(content);
  if (!match) {
    throw new Error(`Missing "version" field in ${relPath}`);
  }
  return { fullPath, content, version: match[2] };
}

if (firstArg === '--check') {
  const rawExpected = process.argv[3]?.trim() ?? '';
  const entries = await Promise.all(
    MANIFESTS.map(async (relPath) => ({
      relPath,
      version: (await readManifestVersion(relPath)).version,
    })),
  );

  const expected = rawExpected ? rawExpected.replace(/^v/, '') : entries[0].version;
  if (!expected || !SEMVER_RE.test(expected)) {
    console.error(`Invalid expected version: ${rawExpected || entries[0].version}`);
    process.exit(1);
  }

  const mismatches = entries.filter((entry) => entry.version !== expected);
  if (mismatches.length > 0) {
    console.error(`Version check failed (expected ${expected}):`);
    for (const entry of mismatches) {
      console.error(`  ${entry.relPath}: ${entry.version}`);
    }
    process.exit(1);
  }

  console.log(`Version check passed: ${expected} (${entries.length} manifests)`);
  process.exit(0);
}

const nextVersion = firstArg.replace(/^v/, '');

if (!nextVersion || !SEMVER_RE.test(nextVersion)) {
  console.error(
    'Usage:\n  pnpm bump <semver> (e.g. pnpm bump 0.2.0)\n  node scripts/bump-version.mjs --check [tagOrVersion]',
  );
  process.exit(1);
}

for (const relPath of MANIFESTS) {
  const { fullPath, content, version: prevVersion } = await readManifestVersion(relPath);
  if (prevVersion === nextVersion) {
    console.log(`${relPath}: ${prevVersion} (unchanged)`);
    continue;
  }
  const updated = content.replace(VERSION_LINE_RE, `$1"${nextVersion}"`);
  await fs.writeFile(fullPath, updated, 'utf8');
  console.log(`${relPath}: ${prevVersion} -> ${nextVersion}`);
}

console.log('\nNext steps:');
console.log(`  git commit -am "chore: release v${nextVersion}"`);
console.log(`  git tag -a v${nextVersion} -m "Release v${nextVersion}"`);
console.log('  git push origin main --follow-tags');
