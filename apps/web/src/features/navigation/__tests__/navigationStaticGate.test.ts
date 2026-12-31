import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const WEB_ROOT = path.resolve(import.meta.dirname, '../../../..');
const GATE_SCRIPT = path.join(WEB_ROOT, 'scripts/check-design-system.mjs');
const GATE_URL = pathToFileURL(GATE_SCRIPT).href;

function runGateProbe(
  cases: ReadonlyArray<{ readonly rel: string; readonly source: string }>,
): string[][] {
  const script = `
    import { findSharedInlineNavIssues } from ${JSON.stringify(GATE_URL)};
    const cases = JSON.parse(process.argv[1]);
    console.log(JSON.stringify(cases.map((c) => findSharedInlineNavIssues(c.source, c.rel))));
  `;
  const stdout = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', script, JSON.stringify(cases)],
    {
      cwd: WEB_ROOT,
      encoding: 'utf8',
    },
  );
  return JSON.parse(stdout) as string[][];
}

const WHITELISTED_FILES = [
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
] as const;

const BANNED_ACTIONS = [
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
] as const;

describe('shared inline navigation static gate', () => {
  it('flags all 12 banned desktop navigation store actions across all 9 whitelisted files', () => {
    const cases = WHITELISTED_FILES.flatMap((rel) =>
      BANNED_ACTIONS.map((action) => ({
        rel,
        source: `const fn = useWorkbenchStore((s) => s.${action}); export const x = fn;`,
      })),
    );
    const results = runGateProbe(cases);
    results.forEach((issues, idx) => {
      const c = cases[idx]!;
      expect(issues.length, `${c.rel} -> ${c.source}`).toBe(1);
      expect(issues[0]).toContain('@/features/navigation/WorkbenchNavigationContext');
    });
  });

  it('allows WorkbenchNavigation.openButler while rejecting store openButler and ignoring non-whitelisted files', () => {
    const results = runGateProbe([
      {
        rel: 'src/features/chat/MessageTurn.tsx',
        source: `
          import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
          export function Ok() {
            const nav = useWorkbenchNavigation();
            nav.openButler();
            const { openButler } = useWorkbenchNavigation();
            openButler();
          }
        `,
      },
      {
        rel: 'src/features/chat/MessageTurn.tsx',
        source: `
          export function Bad() {
            const store = useWorkbenchStore.getState();
            store.openButler();
            const { openButler } = store;
            openButler();
          }
        `,
      },
      {
        rel: 'src/features/navigation/WorkbenchNavigationContext.tsx',
        source: `useWorkbenchStore.getState().openArtifactInDrawer('a');`,
      },
      {
        rel: 'src/features/chat/MessageTurn.tsx',
        source: `export const bad = () => store?.openArtifactInDrawer('a');`,
      },
    ]);

    expect(results[0]).toEqual([]);
    expect(results[1]).toHaveLength(2);
    expect(results[2]).toEqual([]);
    expect(results[3]).toHaveLength(1);
    expect(results[3]?.[0]).toContain('openArtifactInDrawer');
  });

  it('passes cleanly on the live repository', () => {
    const output = execFileSync(process.execPath, [GATE_SCRIPT], {
      cwd: WEB_ROOT,
      encoding: 'utf8',
    });
    expect(output).toContain('Design system gates passed');
  });
});
