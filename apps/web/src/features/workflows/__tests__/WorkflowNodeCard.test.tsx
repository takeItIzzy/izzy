import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ArtifactMeta, WorkflowNodeDef, WorkflowRun } from '@izzy/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkflowNodeCard } from '../WorkflowNodeCard';

function makeNode(): WorkflowNodeDef {
  return {
    id: 'n_plan',
    kind: 'agent',
    title: '方案讨论与决策锁定',
    mode: 'manual',
    reentry: 'reuse',
    provider: 'antigravity',
    modelId: 'gemini-3-pro',
    thinkingLevel: 'high',
    sop: '',
  };
}

function makeArtifact(id: string, title: string): ArtifactMeta {
  return {
    id,
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    turnId: 'turn_1',
    kind: 'markdown',
    title,
    sourcePath: title,
    mimeType: 'text/markdown',
    sizeBytes: 128,
    latestVersionId: `ver_${id}`,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: 100,
    updatedAt: 200,
  };
}

function makeRun(sessionIds: readonly string[]): WorkflowRun {
  const node = makeNode();
  return {
    id: 'wfr_1',
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '测试工作流',
    goal: '',
    status: sessionIds.length > 0 ? 'running' : 'draft',
    currentNodeId: node.id,
    graph: { nodes: [node], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      [node.id]: {
        status: sessionIds.length > 0 ? 'running' : 'pending',
        round: sessionIds.length > 0 ? 1 : 0,
        summary: '',
        artifactIds: [],
        sessionIds: [...sessionIds],
      },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: null,
  };
}

describe('WorkflowNodeCard artifact strip bounds', () => {
  it('renders a single non-wrapping row without overflow badge for one artifact', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowNodeCard
          node={makeNode()}
          pos={{ x: 36, y: 92, rank: 0 }}
          nodeW={206}
          nodeH={108}
          artifacts={[makeArtifact('art_1', 'chat-hogql-friction.md')]}
          selected={false}
          ports={{}}
          onSelect={() => {}}
        />
      </TooltipProvider>,
    );

    const stripMatch = html.match(/data-node-artifacts[^>]*class="([^"]+)"/)?.[1] ?? '';
    expect(stripMatch).toContain('min-w-0');
    expect(stripMatch).not.toContain('flex-wrap');
    expect(html).not.toContain('data-node-artifacts-overflow');

    const btnClass = html.match(/<button[^>]*class="([^"]+)"[^>]*>/)?.[1] ?? '';
    const btnTokens = btnClass.split(/\s+/);
    expect(btnTokens).toContain('min-w-0');
    expect(btnTokens).toContain('max-w-full');
    expect(btnTokens).toContain('shrink');
    expect(btnTokens).not.toContain('shrink-0');
  });

  it('caps visible artifact chips to 1 and displays a +N overflow badge for multiple artifacts', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowNodeCard
          node={makeNode()}
          pos={{ x: 36, y: 92, rank: 0 }}
          nodeW={206}
          nodeH={108}
          artifacts={[
            makeArtifact('art_1', 'chat-hogql-friction.md'),
            makeArtifact('art_2', 'chat-hogql.md'),
            makeArtifact('art_3', 'extra-handoff-notes.md'),
          ]}
          selected={false}
          ports={{}}
          onSelect={() => {}}
        />
      </TooltipProvider>,
    );

    const stripHtml = html.match(/data-node-artifacts[\s\S]*?<\/div>/)?.[0] ?? '';
    expect((stripHtml.match(/<button\b/g) ?? []).length).toBe(1);
    expect(stripHtml).toContain('chat-hogql-friction.md');
    expect(stripHtml).toContain('data-node-artifacts-overflow');
    expect(stripHtml).toContain('>+2<');
  });

  it('omits inspector button in template mode', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowNodeCard
          node={makeNode()}
          pos={{ x: 36, y: 92, rank: 0 }}
          nodeW={206}
          nodeH={108}
          artifacts={[]}
          selected={false}
          ports={{}}
          onSelect={() => {}}
        />
      </TooltipProvider>,
    );

    expect(html).not.toContain('data-node-inspector-btn');
    expect(html).not.toContain('打开会话');
  });

  it('renders inspector button with aria-expanded in instance mode with or without sessions', () => {
    const withSession = makeRun(['ses_1']);
    const withoutSession = makeRun([]);

    const selectedHtml = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowNodeCard
          node={makeNode()}
          pos={{ x: 36, y: 92, rank: 0 }}
          nodeW={206}
          nodeH={108}
          run={withSession}
          nodeState={withSession.nodeStates.n_plan}
          artifacts={[]}
          selected
          ports={{}}
          onSelect={() => {}}
          onOpenSession={() => {}}
        />
      </TooltipProvider>,
    );
    const pendingHtml = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowNodeCard
          node={makeNode()}
          pos={{ x: 36, y: 92, rank: 0 }}
          nodeW={206}
          nodeH={108}
          run={withoutSession}
          nodeState={withoutSession.nodeStates.n_plan}
          artifacts={[]}
          selected={false}
          ports={{}}
          onSelect={() => {}}
          onOpenSession={() => {}}
        />
      </TooltipProvider>,
    );

    for (const [html, expanded] of [
      [selectedHtml, 'true'],
      [pendingHtml, 'false'],
    ] as const) {
      expect(html).toContain('data-node-inspector-btn');
      expect(html).toContain('aria-label="配置与运行"');
      expect(html).toContain(`aria-expanded="${expanded}"`);
      expect(html).not.toContain('打开会话');
    }
  });
});
