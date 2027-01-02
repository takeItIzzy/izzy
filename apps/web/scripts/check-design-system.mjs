import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from '@babel/parser';
import traverseImport from '@babel/traverse';
import { dialogLifecycleIssues } from './dialog-lifecycle.mjs';
import {
  findFeatureCssIssues,
  findGlobalCssIssues,
  findGlobalTokenIssues,
} from './style-policy.mjs';

const traverse = typeof traverseImport === 'function' ? traverseImport : traverseImport.default;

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

export const SHARED_INLINE_NAV_FILES = new Set([
  'src/features/artifacts/useWorkspaceMediaAdapter.ts',
  'src/features/artifacts/InlineArtifactCard.tsx',
  'src/features/chat/MessageTurn.tsx',
  'src/features/chat/InlineSessionCard.tsx',
  'src/features/tasks/InlineTaskCard.tsx',
  'src/features/tasks/InlineTaskMentionPill.tsx',
  'src/features/workflows/InlineWorkflowCard.tsx',
  'src/features/workflows/InlineWorkflowMentionPill.tsx',
  'src/features/butler/ButlerMessageFeed.tsx',
  'src/features/butler/ButlerEntryCards.tsx',
  'src/features/butler/ButlerArtifactCard.tsx',
]);

export const BANNED_DESKTOP_NAV_ACTIONS = new Set([
  'openArtifactInDrawer',
  'openEphemeralPreview',
  'openButlerArtifactPreview',
  'openTaskDrawer',
  'jumpToWorkspaceFromTask',
  'jumpToSessionFromTask',
  'openWorkflowNodeSession',
  'openWorkflowRunPath',
  'selectWorkflowRunTab',
  'openWorkflowTemplates',
  'selectWorkflowTemplate',
  'openUrlInBrowser',
  'openButler',
  'setRightDrawerMode',
]);

function getStaticPropName(node, computed) {
  if (!computed && node?.type === 'Identifier') return node.name;
  if (computed && node?.type === 'StringLiteral') return node.value;
  return null;
}

function isUseWorkbenchNavigationCall(node) {
  return (
    node?.type === 'CallExpression' &&
    node.callee?.type === 'Identifier' &&
    node.callee.name === 'useWorkbenchNavigation'
  );
}

/**
 * Checks shared cross-host inline modules do not directly call desktop drawer/view store actions.
 * Allows `nav.openButler` / `const { openButler } = useWorkbenchNavigation()`.
 */
export function findSharedInlineNavIssues(source, rel) {
  if (!SHARED_INLINE_NAV_FILES.has(rel)) return [];
  const issues = [];
  const ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  const navObjectBindings = new Map();
  const allowedOpenButlerProps = new Set();

  traverse(ast, {
    VariableDeclarator(nodePath) {
      if (!isUseWorkbenchNavigationCall(nodePath.node.init)) return;
      if (nodePath.node.id.type === 'Identifier') {
        const binding = nodePath.scope.getBinding(nodePath.node.id.name);
        if (binding) navObjectBindings.set(binding, nodePath.node.id.name);
      } else if (nodePath.node.id.type === 'ObjectPattern') {
        for (const prop of nodePath.node.id.properties) {
          if (
            prop.type === 'ObjectProperty' &&
            getStaticPropName(prop.key, prop.computed) === 'openButler'
          ) {
            allowedOpenButlerProps.add(prop);
          }
        }
      }
    },
  });

  const report = (loc, actionName) => {
    const line = loc?.start?.line ?? '?';
    issues.push(
      `${rel}:${line} must not directly reference desktop navigation action "${actionName}"; use @/features/navigation/WorkbenchNavigationContext.`,
    );
  };

  const checkMemberAccess = (nodePath) => {
    const name = getStaticPropName(nodePath.node.property, nodePath.node.computed);
    if (!name || !BANNED_DESKTOP_NAV_ACTIONS.has(name)) return;
    if (name === 'openButler' && nodePath.node.object.type === 'Identifier') {
      const binding = nodePath.scope.getBinding(nodePath.node.object.name);
      if (binding && navObjectBindings.has(binding)) return;
    }
    report(nodePath.node.property.loc ?? nodePath.node.loc, name);
  };

  traverse(ast, {
    ImportSpecifier(nodePath) {
      const imported =
        nodePath.node.imported.type === 'Identifier'
          ? nodePath.node.imported.name
          : nodePath.node.imported.value;
      if (BANNED_DESKTOP_NAV_ACTIONS.has(imported)) {
        report(nodePath.node.loc, imported);
      }
    },
    MemberExpression: checkMemberAccess,
    OptionalMemberExpression: checkMemberAccess,
    ObjectProperty(nodePath) {
      if (nodePath.parent.type !== 'ObjectPattern') return;
      const name = getStaticPropName(nodePath.node.key, nodePath.node.computed);
      if (!name || !BANNED_DESKTOP_NAV_ACTIONS.has(name)) return;
      if (name === 'openButler' && allowedOpenButlerProps.has(nodePath.node)) return;
      report(nodePath.node.key.loc ?? nodePath.node.loc, name);
    },
  });

  return issues;
}

function collectStaticClassLiterals(node, out) {
  if (!node) return;
  if (node.type === 'StringLiteral') {
    out.push(node.value);
  } else if (node.type === 'TemplateLiteral') {
    for (const quasi of node.quasis) {
      out.push(quasi.value.cooked ?? quasi.value.raw);
    }
    for (const expr of node.expressions) {
      collectStaticClassLiterals(expr, out);
    }
  } else if (node.type === 'ConditionalExpression') {
    collectStaticClassLiterals(node.consequent, out);
    collectStaticClassLiterals(node.alternate, out);
  } else if (node.type === 'LogicalExpression') {
    collectStaticClassLiterals(node.left, out);
    collectStaticClassLiterals(node.right, out);
  } else if (node.type === 'CallExpression' && node.callee?.name === 'cn') {
    for (const arg of node.arguments) {
      collectStaticClassLiterals(arg, out);
    }
  }
}

/**
 * Flags `<Button>` usages whose static className contains `min-w-0` without an explicit
 * shrink override (`flex-1`, `shrink`, `w-full`, or `flex-[...]`), since L1 `Button` defaults to `shrink-0`.
 */
export function findButtonFlexShrinkIssues(source, rel) {
  if (!source.includes('<Button') || !source.includes('min-w-0')) return [];
  const issues = [];
  const ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  const hasToken = (text, re) => re.test(text);
  const MIN_W_0_RE = /(?<![-\w])min-w-0(?![-\w])/;
  const SHRINK_ALLOW_RE = /(?<![-\w])(?:flex-1|shrink|w-full)(?![-\w])|(?<![-\w])flex-\[/;

  traverse(ast, {
    JSXOpeningElement(nodePath) {
      if (nodePath.node.name?.type !== 'JSXIdentifier' || nodePath.node.name.name !== 'Button') {
        return;
      }
      const classAttr = nodePath.node.attributes.find(
        (attr) => attr.type === 'JSXAttribute' && attr.name?.name === 'className',
      );
      if (!classAttr?.value) return;
      const literals = [];
      if (classAttr.value.type === 'StringLiteral') {
        literals.push(classAttr.value.value);
      } else if (classAttr.value.type === 'JSXExpressionContainer') {
        collectStaticClassLiterals(classAttr.value.expression, literals);
      }
      const joined = literals.join(' ');
      if (hasToken(joined, MIN_W_0_RE) && !hasToken(joined, SHRINK_ALLOW_RE)) {
        const line = nodePath.node.loc?.start?.line ?? '?';
        issues.push(
          `${rel}:${line} <Button> sets "min-w-0" without "flex-1", "shrink", or "w-full" (L1 Button defaults to "shrink-0").`,
        );
      }
    },
  });

  return issues;
}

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

function runCli() {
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

    // Shared inline module navigation isolation gate
    failures.push(...findSharedInlineNavIssues(content, rel));

    // Sonner isolation
    if (
      rel !== 'src/components/ui/sonner.tsx' &&
      rel !== 'src/components/patterns/notifyToast.ts'
    ) {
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

      // Button shrink-0 vs min-w-0 truncation gate
      failures.push(...findButtonFlexShrinkIssues(content, rel));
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
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runCli();
}
