import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { extractLocalArtifactRefs } from '../artifacts/markdownMediaExtractor';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

describe('extractLocalArtifactRefs', () => {
  it('extracts local image and link refs with file://, spaces, and line fragments while skipping code and remotes', () => {
    const md = [
      'Here is a summary:',
      '',
      '![Hero Banner](/tmp/banner.png)',
      '- Desktop: [desktop-shot.png](file:///tmp/shots/my%20desktop.png#L10-L20)',
      '- Angle-bracketed: [walkthrough](<docs/walk through (v2).md> "Title")',
      '- Relative webp: ![Thumb](./assets/thumb.webp?v=2)',
      '- Repo meta ignored later: [README](README.md)',
      '- Remote image ignored: ![Remote](https://example.com/pic.png)',
      '- Remote link ignored: [Site](https://example.com/page.html)',
      '- Anchor ignored: [Jump](#section-1)',
      '- Inline code ignored: `![Fake](/tmp/fake.png)` and `[FakeLink](file:///tmp/fake2.png)`',
      '',
      '```markdown',
      '![Fenced](/tmp/fenced.png)',
      '[FencedLink](file:///tmp/fenced2.png)',
      '```',
      '',
      '~~~ts',
      'const s = "[Tilde](file:///tmp/tilde.png)";',
      '~~~',
      '',
      'After fence: [Video](file:///tmp/demo.mp4)',
    ].join('\n');

    const refs = extractLocalArtifactRefs(md);
    expect(refs).toEqual([
      {
        syntax: 'image',
        rawTarget: '/tmp/banner.png',
        decodedPath: '/tmp/banner.png',
        label: 'Hero Banner',
        kind: 'image',
      },
      {
        syntax: 'link',
        rawTarget: 'file:///tmp/shots/my%20desktop.png#L10-L20',
        decodedPath: '/tmp/shots/my desktop.png',
        label: 'desktop-shot.png',
        kind: 'image',
      },
      {
        syntax: 'link',
        rawTarget: 'docs/walk through (v2).md',
        decodedPath: 'docs/walk through (v2).md',
        label: 'walkthrough',
        kind: 'markdown',
      },
      {
        syntax: 'image',
        rawTarget: './assets/thumb.webp?v=2',
        decodedPath: './assets/thumb.webp',
        label: 'Thumb',
        kind: 'image',
      },
      {
        syntax: 'link',
        rawTarget: 'README.md',
        decodedPath: 'README.md',
        label: 'README',
        kind: 'markdown',
      },
      {
        syntax: 'link',
        rawTarget: 'file:///tmp/demo.mp4',
        decodedPath: '/tmp/demo.mp4',
        label: 'Video',
        kind: 'video',
      },
    ]);
  });

  it('handles adversarial unmatched backticks in linear time without hanging', () => {
    const runs = Array.from({ length: 300 }, (_, idx) => `${'`'.repeat(idx + 1)} a `).join('');
    const adversarial = `prefix ${runs} ![End](/tmp/end.png)`;
    const start = Date.now();
    const refs = extractLocalArtifactRefs(adversarial);
    expect(Date.now() - start).toBeLessThan(200);
    expect(refs).toHaveLength(1);
    expect(refs[0]?.rawTarget).toBe('/tmp/end.png');
  });
});

describe('turn passive markdown media ingestion', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('ingests local media links at turn end without adding artifact_ref items and deduplicates across turns', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-passive-ingest-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const tempShotsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-external-shots-'));
    cleanups.push(() => fs.rm(tempShotsDir, { recursive: true, force: true }));
    const shotPath = path.join(tempShotsDir, 'live-shot.png');
    await fs.writeFile(shotPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const model: ModelDescriptor = {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3-Astra',
      familyLabel: 'Codex',
      thinkingOptions: [],
      defaultThinking: 'default',
      supportsVision: false,
    };

    const adapter: ProviderAdapter = {
      id: 'codex',
      capabilities: {
        nativeFork: false,
        nativeSystemPromptAppend: true,
        mcpInjection: false,
        nativeImageInput: false,
      },
      checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
      listModels: async () => [model],
      openSession: async (input) => ({
        provider: 'codex',
        providerSessionId: `thr_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      }),
      sendTurn(_handle, input) {
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        q.push({
          type: 'assistant_delta',
          itemId: 'm1',
          delta: `Here is the shot: [Live Desktop](file://${shotPath}) and README [README](README.md) (${input.text})`,
        });
        q.push({ type: 'turn_completed' });
        q.finish();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    const container: DaemonContainer = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok-passive' }),
      { adapters: { codex: adapter } },
    );
    cleanups.push(() => container.close());

    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
    });
    await fs.mkdir(workspace.sourcePath, { recursive: true });
    await fs.writeFile(path.join(workspace.sourcePath, 'README.md'), '# Repo\n', 'utf8');

    const publishSpy = vi.spyOn(container.eventBus, 'publish');

    // Turn 1 ingests live-shot.png passively (no artifact_ref added, README.md skipped)
    await container.orchestrator.sendTurn(session.id, { text: 'turn 1', attachmentIds: [] });
    await container.orchestrator.waitForIdle(session.id);

    const artifactsAfter1 = container.artifactService.listByWorkspace(workspace.id);
    expect(artifactsAfter1).toHaveLength(1);
    expect(artifactsAfter1[0]?.title).toBe('Live Desktop');
    expect(artifactsAfter1[0]?.kind).toBe('image');

    const { turns: turns1 } = container.turnRepo.listBySessionCursor(session.id);
    expect(turns1[0]?.items.some((i) => i.type === 'artifact_ref')).toBe(false);

    // Turn 2 referencing the exact same file reuses existing artifact without duplicate insert
    await container.orchestrator.sendTurn(session.id, { text: 'turn 2', attachmentIds: [] });
    await container.orchestrator.waitForIdle(session.id);

    const artifactsAfter2 = container.artifactService.listByWorkspace(workspace.id);
    expect(artifactsAfter2).toHaveLength(1);
    expect(artifactsAfter2[0]?.id).toBe(artifactsAfter1[0]?.id);
    const artifactUpserts = publishSpy.mock.calls.filter(
      ([payload]) => payload.type === 'artifact_upserted',
    );
    expect(artifactUpserts).toHaveLength(1);
    const artifactTurnBounds = publishSpy.mock.calls.filter(
      ([payload]) => payload.type === 'artifact_turn_bound',
    );
    expect(artifactTurnBounds).toHaveLength(1);
  });

  it('snapshots distinct v1/v2 images across turns when the same filename is overwritten', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-versioned-turns-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const tempShotsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-versioned-shots-'));
    cleanups.push(() => fs.rm(tempShotsDir, { recursive: true, force: true }));
    const shotPath = path.join(tempShotsDir, 'same-name.png');
    const v1Bytes = Buffer.from([137, 80, 78, 71, 10, 20, 30, 40]);
    const v2Bytes = Buffer.from([137, 80, 78, 71, 50, 60, 70, 80, 90]);

    const model: ModelDescriptor = {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3-Astra',
      familyLabel: 'Codex',
      thinkingOptions: [],
      defaultThinking: 'default',
      supportsVision: false,
    };

    let callCount = 0;
    const adapter: ProviderAdapter = {
      id: 'codex',
      capabilities: {
        nativeFork: false,
        nativeSystemPromptAppend: true,
        mcpInjection: false,
        nativeImageInput: false,
      },
      checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
      listModels: async () => [model],
      openSession: async (input) => ({
        provider: 'codex',
        providerSessionId: `thr_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      }),
      sendTurn() {
        callCount += 1;
        const currentBytes = callCount === 1 ? v1Bytes : v2Bytes;
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        void (async () => {
          await fs.writeFile(shotPath, currentBytes);
          const future = new Date(Date.now() + callCount * 2_000);
          await fs.utimes(shotPath, future, future);
          q.push({
            type: 'assistant_delta',
            itemId: `m_${callCount}`,
            delta: `![Preview](file://${shotPath})`,
          });
          q.push({ type: 'turn_completed' });
          q.finish();
        })();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    const token = 'tok-versioned-turns';
    const container: DaemonContainer = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
      { adapters: { codex: adapter } },
    );
    cleanups.push(() => container.close());

    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
    });
    await fs.mkdir(workspace.sourcePath, { recursive: true });

    await container.orchestrator.sendTurn(session.id, { text: 'first shot', attachmentIds: [] });
    await container.orchestrator.waitForIdle(session.id);

    await container.orchestrator.sendTurn(session.id, { text: 'second shot', attachmentIds: [] });
    await container.orchestrator.waitForIdle(session.id);

    const { turns } = container.turnRepo.listBySessionCursor(session.id);
    expect(turns).toHaveLength(2);
    const turn1 = turns[0]!;
    const turn2 = turns[1]!;

    const { artifacts, turnBindings } = container.artifactService.listWorkspaceArtifactsWithBindings(
      workspace.id,
    );
    expect(artifacts).toHaveLength(1);
    expect(turnBindings).toHaveLength(2);

    const bind1 = turnBindings.find((b) => b.turnId === turn1.id)!;
    const bind2 = turnBindings.find((b) => b.turnId === turn2.id)!;
    expect(bind1.version.versionNum).toBe(1);
    expect(bind2.version.versionNum).toBe(2);
    expect(artifacts[0]?.latestVersionId).toBe(bind2.version.id);

    const res1 = await container.app.request(bind1.version.rawUrl, {
      headers: { authorization: `Bearer ${token}` },
    });
    const res2 = await container.app.request(bind2.version.rawUrl, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(Buffer.from(await res1.arrayBuffer())).toEqual(v1Bytes);
    expect(Buffer.from(await res2.arrayBuffer())).toEqual(v2Bytes);
  });

  it('skips read-only references to pre-existing workspace docs while ingesting newly written workspace html', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-doc-passive-skip-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const model: ModelDescriptor = {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3-Astra',
      familyLabel: 'Codex',
      thinkingOptions: [],
      defaultThinking: 'default',
      supportsVision: false,
    };

    let workDir = '';
    const adapter: ProviderAdapter = {
      id: 'codex',
      capabilities: {
        nativeFork: false,
        nativeSystemPromptAppend: true,
        mcpInjection: false,
        nativeImageInput: false,
      },
      checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
      listModels: async () => [model],
      openSession: async (input) => {
        workDir = input.cwd;
        return {
          provider: 'codex',
          providerSessionId: `thr_${input.productSessionId}`,
          cwd: input.cwd,
          modelId: input.modelId,
          thinkingLevel: input.thinkingLevel,
          accessMode: input.accessMode,
        };
      },
      sendTurn() {
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        void (async () => {
          const generatedHtml = path.join(workDir, 'generated-preview.html');
          await fs.writeFile(generatedHtml, '<h1>Fresh Preview</h1>', 'utf8');
          q.push({
            type: 'assistant_delta',
            itemId: 'm_doc',
            delta:
              'Per [design-system.md](design-system.md), see [Fresh Preview](generated-preview.html).',
          });
          q.push({ type: 'turn_completed' });
          q.finish();
        })();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    const container: DaemonContainer = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok-doc-skip' }),
      { adapters: { codex: adapter } },
    );
    cleanups.push(() => container.close());

    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
    });
    await fs.mkdir(workspace.sourcePath, { recursive: true });
    const preExistingDoc = path.join(workspace.sourcePath, 'design-system.md');
    await fs.writeFile(preExistingDoc, '# Design System Contract\n', 'utf8');
    const past = new Date(Date.now() - 60_000);
    await fs.utimes(preExistingDoc, past, past);
    // fs.utimes() bumps ctime to now; wait so preExistingDoc's ctime precedes turnExecStartedAt minus FS clock slack.
    await new Promise((r) => setTimeout(r, 60));

    await container.orchestrator.sendTurn(session.id, { text: 'explain modal rule', attachmentIds: [] });
    await container.orchestrator.waitForIdle(session.id);

    const artifacts = container.artifactService.listByWorkspace(workspace.id);
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]?.title).toBe('Fresh Preview');
    expect(artifacts[0]?.kind).toBe('html');
  });
});
