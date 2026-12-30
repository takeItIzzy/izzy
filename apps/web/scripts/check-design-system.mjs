import fs from 'node:fs';
import path from 'node:path';
import { dialogLifecycleIssues } from './dialog-lifecycle.mjs';
import {
  findFeatureCssIssues,
  findGlobalCssIssues,
  findGlobalTokenIssues,
} from './style-policy.mjs';

const WEB_ROOT = path.resolve(import.meta.dirname, '..');
const REPO_ROOT = path.resolve(WEB_ROOT, '../..');
const SRC_ROOT = path.join(WEB_ROOT, 'src');
const SHARED_SRC_ROOT = path.join(REPO_ROOT, 'packages/shared/src');
const MAX_LINES = 500;

const RAW_HTML_CONTROL_RE = /<(button|input|select|textarea)(?:[\s>]|$)/gm;
const RAW_PALETTE_UTILITY_RE =
  /\b(?:bg|text|border|ring|from|to|via)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d+|\/\d+)?\b/g;
const SPACE_UTILITY_RE = /\bspace-[xy]-[\w[\]./-]+/g;
const INLINE_SVG_RE = /<svg(?:[\s>]|$)/gm;
const SONNER_IMPORT_RE = /from\s+['"]sonner['"]/g;
const CLIPBOARD_WRITE_RE = /\bnavigator\.clipboard\??\.writeText\b/g;
const IMPORT_SPEC_RE = /from\s+['"]([^'"]+)['"]/g;

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function relWeb(filePath) {
  return path.relative(WEB_ROOT, filePath).split(path.sep).join('/');
}

function lineNumberAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

const failures = [];

// 1. Line-count gate across web/src, web/scripts, and packages/shared/src
const lineCheckFiles = [
  ...walkFiles(SRC_ROOT),
  ...walkFiles(path.join(WEB_ROOT, 'scripts')),
  ...walkFiles(SHARED_SRC_ROOT),
];

for (const file of lineCheckFiles) {
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split('\n').length;
  if (lines > MAX_LINES) {
    failures.push(`${path.relative(REPO_ROOT, file)} has ${lines} lines (limit: ${MAX_LINES})`);
  }
}

// 2. L0 CSS + feature CSS gates
const globalsPath = path.join(SRC_ROOT, 'styles/globals.css');
const tokensPath = path.join(SRC_ROOT, 'styles/tokens.css');
const basePath = path.join(SRC_ROOT, 'styles/base.css');

for (const reqFile of [globalsPath, tokensPath, basePath]) {
  if (!fs.existsSync(reqFile)) {
    failures.push(`Missing required L0 stylesheet: ${relWeb(reqFile)}`);
  }
}

if (fs.existsSync(globalsPath)) {
  failures.push(...findGlobalCssIssues(fs.readFileSync(globalsPath, 'utf8')));
}
if (fs.existsSync(tokensPath)) {
  failures.push(...findGlobalTokenIssues(fs.readFileSync(tokensPath, 'utf8')));
}

for (const file of walkFiles(SRC_ROOT).filter((f) => f.endsWith('.css'))) {
  const rel = relWeb(file);
  if (
    rel === 'src/styles/globals.css' ||
    rel === 'src/styles/tokens.css' ||
    rel === 'src/styles/base.css'
  ) {
    continue;
  }
  failures.push(...findFeatureCssIssues(fs.readFileSync(file, 'utf8'), rel));
}

// 3. TypeScript & TSX design system gates
const codeFiles = walkFiles(SRC_ROOT).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));

for (const file of codeFiles) {
  const rel = relWeb(file);
  const content = fs.readFileSync(file, 'utf8');
  const isUiPrimitive = rel.startsWith('src/components/ui/');
  const isPatternOrLayout =
    rel.startsWith('src/components/patterns/') || rel.startsWith('src/components/layout/');

  // L1 & L2 layer dependency boundaries
  for (const m of content.matchAll(IMPORT_SPEC_RE)) {
    const spec = m[1];
    if (
      isUiPrimitive &&
      (/^@\/(?:components\/(?:patterns|layout)|features|store|mock)(?:\/|$)/.test(spec) ||
        /\.\.\//.test(spec))
    ) {
      failures.push(`${rel}: L1 primitive must not import higher layer "${spec}"`);
    }
    if (isPatternOrLayout && /^@\/(?:features|store|mock)(?:\/|$)/.test(spec)) {
      failures.push(`${rel}: L2 component must not import L3/store/mock "${spec}"`);
    }
  }

  // Sonner isolation
  if (rel !== 'src/components/ui/sonner.tsx' && rel !== 'src/components/patterns/notifyToast.ts') {
    for (const m of content.matchAll(SONNER_IMPORT_RE)) {
      failures.push(
        `${rel}:${lineNumberAt(content, m.index)} must use notifyToast instead of importing sonner directly.`,
      );
    }
  }

  // Clipboard helper isolation
  if (rel !== 'src/lib/clipboard.ts' && !rel.includes('/__tests__/')) {
    for (const m of content.matchAll(CLIPBOARD_WRITE_RE)) {
      failures.push(
        `${rel}:${lineNumberAt(content, m.index)} must use copyTextToClipboard from @/lib/clipboard instead of navigator.clipboard.writeText directly.`,
      );
    }
  }

  // Raw palette utility ban & space-* ban
  for (const m of content.matchAll(RAW_PALETTE_UTILITY_RE)) {
    failures.push(
      `${rel}:${lineNumberAt(content, m.index)} uses raw palette Tailwind class "${m[0]}". Use semantic tokens.`,
    );
  }
  for (const m of content.matchAll(SPACE_UTILITY_RE)) {
    failures.push(
      `${rel}:${lineNumberAt(content, m.index)} uses "${m[0]}". Use flex/grid gap-* instead.`,
    );
  }

  if (file.endsWith('.tsx')) {
    // Raw HTML control ban outside L1
    if (!isUiPrimitive) {
      for (const m of content.matchAll(RAW_HTML_CONTROL_RE)) {
        failures.push(
          `${rel}:${lineNumberAt(content, m.index)} uses raw <${m[1]}> element; use @/components/ui primitives.`,
        );
      }
    }

    // Inline <svg> ban
    for (const m of content.matchAll(INLINE_SVG_RE)) {
      failures.push(
        `${rel}:${lineNumberAt(content, m.index)} contains inline <svg>; use lucide-react icons.`,
      );
    }

    // Always-mounted Dialog lifecycle gate
    failures.push(...dialogLifecycleIssues(content, rel));
  }
}

if (failures.length > 0) {
  console.error(`Design system check failed with ${failures.length} violation(s):\n`);
  for (const item of failures) {
    console.error(`  - ${item}`);
  }
  process.exit(1);
}

console.log(`Design system gates passed (${codeFiles.length} TS/TSX files checked).`);
