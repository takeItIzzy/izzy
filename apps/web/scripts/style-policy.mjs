export const expectedGlobalCss = [
  "@import 'tailwindcss';",
  "@import 'shadcn/tailwind.css';",
  "@import './tokens.css';",
  "@import './base.css';",
].join('\n');

const ALLOWED_GLOBAL_TOKENS = new Set([
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--primary',
  '--primary-foreground',
  '--primary-soft',
  '--primary-text',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--accent-foreground',
  '--surface-sidebar',
  '--surface-active',
  '--border',
  '--border-strong',
  '--input',
  '--ring',
  '--destructive',
  '--destructive-foreground',
  '--destructive-soft',
  '--success',
  '--success-foreground',
  '--success-soft',
  '--warning',
  '--warning-foreground',
  '--warning-soft',
  '--info',
  '--info-soft',
  '--media-scrim',
  '--provider-codex',
  '--provider-antigravity',
  '--radius',
]);

const PALETTE_TOKEN_RE = /^--ctp-(?:latte|mocha)-[a-z0-9-]+$/;
const DS_TOKEN_RE = /^--ds-[a-z0-9-]+$/;
const THEME_MAP_TOKEN_RE = /^--(?:color|font|shadow|radius)-[a-z0-9-]+$/;

const FEATURE_CSS_ALLOWLIST = new Set([
  'src/components/patterns/MarkdownProse.module.css',
  'src/components/patterns/ConversationLoadingStage.module.css',
  'src/components/patterns/aura/AuraOrbDot.module.css',
  'src/components/patterns/VoiceDictation.module.css',
  'src/components/patterns/UploadProgress.module.css',
  'src/features/chat/ChatTurnTimeline.module.css',
  'src/features/chat/queue/QueueMessageRow.module.css',
  'src/features/shares/ShareCommentsDrawer.module.css',
  'src/features/workflows/InlineWorkflowCard.module.css',
  'src/features/workflows/WorkflowStageMotion.module.css',
]);
const ALLOWED_GLOBAL_HOOKS = new Set(['.katex-display']);

export function findGlobalCssIssues(source) {
  const normalized = source.replace(/\r\n/g, '\n').trim();
  if (normalized === expectedGlobalCss) return [];
  return [
    `src/styles/globals.css must stay strictly import-only:\n${expectedGlobalCss}\nFound:\n${normalized}`,
  ];
}

export function findGlobalTokenIssues(source) {
  const issues = [];
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const propRe = /(--[a-zA-Z0-9-]+)\s*:/g;

  for (const match of stripped.matchAll(propRe)) {
    const token = match[1];
    if (
      ALLOWED_GLOBAL_TOKENS.has(token) ||
      PALETTE_TOKEN_RE.test(token) ||
      DS_TOKEN_RE.test(token) ||
      THEME_MAP_TOKEN_RE.test(token)
    ) {
      continue;
    }
    issues.push(`Unexpected token "${token}" in src/styles/tokens.css`);
  }

  // Ensure tokens.css defines variables only in :root, .dark, @custom-variant, or @theme inline
  const lines = stripped.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('@') || line.startsWith('--') || line === '}' || line === '{') {
      continue;
    }
    if (line === ':root {' || line === '.dark {') continue;
    if (/^[a-zA-Z0-9_-]+:\s*/.test(line)) continue;
    if (line.endsWith(';') || line.endsWith(',')) continue;
    if (
      line.startsWith('0 ') ||
      line.startsWith('-apple-system') ||
      line.startsWith('sans-serif')
    ) {
      continue;
    }
    issues.push(`Unexpected selector or rule at tokens.css:${i + 1}: ${line}`);
  }

  return issues;
}

export function findFeatureCssIssues(source, relativePath) {
  const issues = [];
  if (!FEATURE_CSS_ALLOWLIST.has(relativePath)) {
    issues.push(
      `Unexpected feature CSS "${relativePath}". Use Tailwind semantic utilities or add to FEATURE_CSS_ALLOWLIST in scripts/style-policy.mjs.`,
    );
    return issues;
  }

  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/#[0-9a-fA-F]{3,8}\b/.test(stripped) || /\b(?:rgb|rgba|hsl|hsla|oklch)\s*\(/.test(stripped)) {
    issues.push(`${relativePath} contains raw color literals; reference L0 CSS variables instead.`);
  }

  for (const match of stripped.matchAll(/:global\(\s*([^)]+?)\s*\)/g)) {
    const hook = match[1].trim();
    if (!ALLOWED_GLOBAL_HOOKS.has(hook)) {
      issues.push(`${relativePath} uses disallowed :global(${hook}) selector.`);
    }
  }

  return issues;
}
