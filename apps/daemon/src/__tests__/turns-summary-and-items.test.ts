import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Turn } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';

function seedSession(container: DaemonContainer) {
  container.workspaceRepo.insert({
    id: 'ws_sum',
    directoryId: null,
    primarySessionId: 'ses_sum',
    activeSessionId: 'ses_sum',
    title: 'Summary WS',
    kind: 'scratch',
    status: 'active',
    sourcePath: container.config.izzyHome,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 1,
    createdAt: 1,
  });
  container.sessionRepo.insert({
    id: 'ses_sum',
    workspaceId: 'ws_sum',
    kind: 'primary',
    title: 'Summary Session',
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 4,
    openedAt: 1,
    createdAt: 1,
    updatedAt: 100,
  });
}

describe('turns summary mode and single-turn items endpoint', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) {
      c.db.close();
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  async function setup() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-turns-summary-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'tok-sum' });
    const container = createDaemonContainer(config);
    containers.push(container);
    seedSession(container);
    return container;
  }

  it('omits collapsed trace items in mode=summary while keeping full default mode and accurate summaries', async () => {
    const container = await setup();

    // Completed turn with ONLY contiguous trace before final assistant text + tool error
    container.turnRepo.insertTurn({
      id: 'trn_only_trace',
      sessionId: 'ses_sum',
      seq: 1,
      userText: 'run checks',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        { id: 'r1', seq: 1, type: 'reasoning', text: 'thinking hard'.repeat(100) },
        {
          id: 't1',
          seq: 2,
          type: 'tool_call',
          tool: { id: 'tc1', name: 'bash', summary: 'ls', status: 'error', outputPreview: 'fail' },
        },
        { id: 'a_final', seq: 3, type: 'assistant_text', text: 'Done with error.' },
      ],
      createdAt: 10,
      completedAt: 20,
    });

    // Completed turn with intermediate assistant + artifact_ref + tool calls (onlyTrace = false)
    container.turnRepo.insertTurn({
      id: 'trn_mixed',
      sessionId: 'ses_sum',
      seq: 2,
      userText: 'build artifact',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        { id: 'm_a1', seq: 1, type: 'assistant_text', text: 'Starting work...' },
        {
          id: 'm_t1',
          seq: 2,
          type: 'tool_call',
          tool: { id: 'tc2', name: 'write', summary: 'a.md', status: 'done' },
        },
        { id: 'm_art', seq: 3, type: 'artifact_ref', artifactId: 'art_1' },
        {
          id: 'm_t2',
          seq: 4,
          type: 'tool_call',
          tool: { id: 'tc3', name: 'write', summary: 'b.md', status: 'done' },
        },
        { id: 'm_steer', seq: 5, type: 'user_steer', text: 'keep going', attachments: [] },
        { id: 'm_err', seq: 6, type: 'error', message: 'minor warning' },
        { id: 'm_final', seq: 7, type: 'assistant_text', text: 'All finished.' },
      ],
      createdAt: 30,
      completedAt: 40,
    });

    // Completed turn with NO non-empty assistant_text -> falls back to full items
    container.turnRepo.insertTurn({
      id: 'trn_no_text',
      sessionId: 'ses_sum',
      seq: 3,
      userText: 'just tool',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        {
          id: 'nt_t1',
          seq: 1,
          type: 'tool_call',
          tool: { id: 'tc4', name: 'bash', summary: 'pwd', status: 'done' },
        },
        { id: 'nt_empty', seq: 2, type: 'assistant_text', text: '   ' },
      ],
      createdAt: 50,
      completedAt: 60,
    });

    // Running turn -> stays full without collapsedTrace
    container.turnRepo.insertTurn({
      id: 'trn_running',
      sessionId: 'ses_sum',
      seq: 4,
      userText: 'still going',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [
        {
          id: 'rn_t1',
          seq: 1,
          type: 'tool_call',
          tool: { id: 'tc5', name: 'bash', summary: 'sleep 1', status: 'running' },
        },
        { id: 'rn_a1', seq: 2, type: 'assistant_text', text: 'partial' },
      ],
      createdAt: 70,
    });

    // Summary mode
    const summaryRes = await container.app.request(
      'http://127.0.0.1/api/sessions/ses_sum/turns?limit=20&mode=summary',
      { headers: { authorization: 'Bearer tok-sum' } },
    );
    expect(summaryRes.status).toBe(200);
    const summaryBody = (await summaryRes.json()) as { turns: Turn[]; hasMore: boolean };
    expect(summaryBody.hasMore).toBe(false);

    const [t1, t2, t3, t4] = summaryBody.turns;
    expect(t1!.items.map((i) => i.id)).toEqual(['a_final']);
    expect(t1!.collapsedTrace).toEqual({
      stepCount: 1,
      toolCallCount: 1,
      reasoningCount: 1,
      userInputCount: 0,
      intermediateAssistantCount: 0,
      hasError: true,
      onlyTrace: true,
    });

    expect(t2!.items.map((i) => i.id)).toEqual(['m_art', 'm_steer', 'm_err', 'm_final']);
    expect(t2!.collapsedTrace).toEqual({
      stepCount: 2,
      toolCallCount: 2,
      reasoningCount: 0,
      userInputCount: 0,
      intermediateAssistantCount: 1,
      hasError: false,
      onlyTrace: false,
    });

    expect(t3!.collapsedTrace).toBeUndefined();
    expect(t3!.items.map((i) => i.id)).toEqual(['nt_t1', 'nt_empty']);

    expect(t4!.collapsedTrace).toBeUndefined();
    expect(t4!.items.map((i) => i.id)).toEqual(['rn_t1', 'rn_a1']);

    // Default mode stays full for backward compatibility
    const fullRes = await container.app.request(
      'http://127.0.0.1/api/sessions/ses_sum/turns?limit=20',
      { headers: { authorization: 'Bearer tok-sum' } },
    );
    const fullBody = (await fullRes.json()) as { turns: Turn[] };
    expect(fullBody.turns[0]!.collapsedTrace).toBeUndefined();
    expect(fullBody.turns[0]!.items.map((i) => i.id)).toEqual(['r1', 't1', 'a_final']);
  });

  it('computes onlyTrace=false when a visible item splits two trace segments', async () => {
    const container = await setup();
    container.turnRepo.insertTurn({
      id: 'trn_split',
      sessionId: 'ses_sum',
      seq: 1,
      userText: 'split trace',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        {
          id: 'sp_t1',
          seq: 1,
          type: 'tool_call',
          tool: { id: 'tc_sp1', name: 'read', summary: 'a', status: 'done' },
        },
        { id: 'sp_art', seq: 2, type: 'artifact_ref', artifactId: 'art_split' },
        {
          id: 'sp_t2',
          seq: 3,
          type: 'tool_call',
          tool: { id: 'tc_sp2', name: 'read', summary: 'b', status: 'done' },
        },
        { id: 'sp_final', seq: 4, type: 'assistant_text', text: 'Finished.' },
      ],
      createdAt: 1,
      completedAt: 2,
    });

    const res = await container.app.request(
      'http://127.0.0.1/api/sessions/ses_sum/turns?mode=summary',
      { headers: { authorization: 'Bearer tok-sum' } },
    );
    const body = (await res.json()) as { turns: Turn[] };
    expect(body.turns[0]!.collapsedTrace?.onlyTrace).toBe(false);
    expect(body.turns[0]!.collapsedTrace?.stepCount).toBe(2);
  });

  it('serves compacted single-turn items with immutable Cache-Control for settled turns and no-cache for running turns', async () => {
    const container = await setup();
    container.turnRepo.insertTurn({
      id: 'trn_settled',
      sessionId: 'ses_sum',
      seq: 1,
      userText: 'settled',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        {
          id: 'it_big',
          seq: 1,
          type: 'tool_call',
          tool: {
            id: 'tc_big',
            name: 'bash',
            summary: 'x'.repeat(400),
            argsPreview: 'y'.repeat(400),
            outputPreview: 'z'.repeat(400),
            status: 'done',
          },
        },
        { id: 'it_ans', seq: 2, type: 'assistant_text', text: 'ok' },
      ],
      createdAt: 1,
      completedAt: 2,
    });
    container.turnRepo.insertTurn({
      id: 'trn_live',
      sessionId: 'ses_sum',
      seq: 2,
      userText: 'live',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [{ id: 'it_live', seq: 1, type: 'assistant_text', text: 'streaming' }],
      createdAt: 3,
    });

    const settledRes = await container.app.request(
      'http://127.0.0.1/api/turns/trn_settled/items',
      { headers: { authorization: 'Bearer tok-sum' } },
    );
    expect(settledRes.status).toBe(200);
    expect(settledRes.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    const settledBody = (await settledRes.json()) as { turnId: string; items: Turn['items'] };
    expect(settledBody.turnId).toBe('trn_settled');
    expect(settledBody.items).toHaveLength(2);
    const tool = settledBody.items[0]!;
    expect(tool.type === 'tool_call' && tool.tool.summary.length).toBeLessThanOrEqual(160);
    expect(tool.type === 'tool_call' && tool.tool.argsPreview!.length).toBeLessThanOrEqual(200);

    const liveRes = await container.app.request('http://127.0.0.1/api/turns/trn_live/items', {
      headers: { authorization: 'Bearer tok-sum' },
    });
    expect(liveRes.status).toBe(200);
    expect(liveRes.headers.get('cache-control')).toBe('no-cache');

    const missingRes = await container.app.request('http://127.0.0.1/api/turns/trn_missing/items', {
      headers: { authorization: 'Bearer tok-sum' },
    });
    expect(missingRes.status).toBe(404);
  });
});
