import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  Annotation,
  CreateAnnotationResponse,
  CreateWorkspaceResponse,
  ListAnnotationsResponse,
  ModelDescriptor,
  PatchAnnotationResponse,
  SendTurnResponse,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';

function makeFakeCodexHarness() {
  const openedInputs: OpenProviderSessionInput[] = [];
  const turnInputs: Array<{ productSessionId: string; input: ProviderTurnInput }> = [];
  const releaseGates = new Map<string, () => void>();
  let holdTurns = false;

  const model: ModelDescriptor = {
    id: 'gpt-6.3-astra',
    provider: 'codex',
    label: 'GPT-6.3-Astra',
    familyLabel: 'ChatGPT / Codex',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: true,
  };

  const sessionMap = new Map<string, string>();
  const adapter: ProviderAdapter = {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSteer: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
    },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => [model],
    openSession: async (input) => {
      openedInputs.push(input);
      const thr = `thr_${input.productSessionId}`;
      sessionMap.set(thr, input.productSessionId);
      return {
        provider: 'codex',
        providerSessionId: thr,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle: ProviderSessionHandle, input: ProviderTurnInput) {
      const productSessionId = sessionMap.get(handle.providerSessionId) ?? handle.providerSessionId;
      turnInputs.push({ productSessionId, input });
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        if (holdTurns) {
          await new Promise<void>((resolve) => {
            releaseGates.set(productSessionId, resolve);
          });
        }
        q.push({
          type: 'artifact_candidate',
          filePath: 'report.md',
          title: 'report.md',
          kind: 'markdown',
        });
        q.push({
          type: 'assistant_delta',
          itemId: 'm1',
          delta: 'First architecture paragraph. Second implementation detail.',
        });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return {
    adapter,
    openedInputs,
    turnInputs,
    setHoldTurns(value: boolean) {
      holdTurns = value;
    },
    releaseSessionTurn(sessionId: string) {
      const fn = releaseGates.get(sessionId);
      releaseGates.delete(sessionId);
      fn?.();
    },
  };
}

function makeAuthReq(token: string, urlPath: string, init: RequestInit = {}): Request {
  return new Request(`http://127.0.0.1${urlPath}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
}

describe('Annotation Service, Side Session Lifecycle, and Host Prompt Contracts', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setupHarness() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-ann-http-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-ann-http';
    const fake = makeFakeCodexHarness();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
      { adapters: { codex: fake.adapter } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();

    const wsRes = await container.app.request(
      makeAuthReq(token, '/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ directoryId: null }),
      }),
    );
    expect(wsRes.status).toBe(201);
    const created = (await wsRes.json()) as CreateWorkspaceResponse;

    const tRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${created.session.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'Propose initial design', attachmentIds: [] }),
      }),
    );
    expect(tRes.status).toBe(202);
    const turn1 = ((await tRes.json()) as SendTurnResponse).turn;
    await container.orchestrator.waitForIdle(created.session.id);

    const hydratedTurn = container.turnRepo.findById(turn1.id)!;
    const assistantItem = hydratedTurn.items.find((it) => it.type === 'assistant_text')!;
    return { token, fake, container, workspace: created.workspace, primarySession: created.session, turn1: hydratedTurn, assistantItem };
  }

  it('supports annotation CRUD, empty-text submission without fallback prefix, and immutability locks', async () => {
    const { token, fake, container, primarySession, turn1, assistantItem } = await setupHarness();

    // 1. Create empty-comment annotation immediately
    const createRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/annotations`, {
        method: 'POST',
        body: JSON.stringify({
          anchor: {
            turnId: turn1.id,
            itemId: assistantItem.id,
            quote: 'First architecture paragraph.',
            prefix: '',
            suffix: ' Second implementation detail.',
            startOffset: 0,
            endOffset: 29,
          },
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const ann1: Annotation = ((await createRes.json()) as CreateAnnotationResponse).annotation;
    expect(ann1.comment).toBe('');
    expect(ann1.status).toBe('pending');

    // 2. Patch comment directly
    const patchRes = await container.app.request(
      makeAuthReq(token, `/api/annotations/${ann1.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ comment: 'Split this into two interfaces' }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const updated = ((await patchRes.json()) as PatchAnnotationResponse).annotation;
    expect(updated.comment).toBe('Split this into two interfaces');

    // 3. Submit pending annotation with EMPTY userText (no fabricated Chinese prefix)
    const sendRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({
          text: '',
          attachmentIds: [],
          annotationIds: [ann1.id],
        }),
      }),
    );
    expect(sendRes.status).toBe(202);
    const sendBody = (await sendRes.json()) as SendTurnResponse;
    await container.orchestrator.waitForIdle(primarySession.id);

    expect(sendBody.turn.userText).toBe('');
    expect(sendBody.turn.userAnnotations).toEqual([
      {
        annotationId: ann1.id,
        turnId: turn1.id,
        itemId: assistantItem.id,
        quote: 'First architecture paragraph.',
        comment: 'Split this into two interfaces',
      },
    ]);

    const providerPrompt = fake.turnInputs.at(-1)!.input.text;
    expect(providerPrompt).toContain('[Inline Annotations on Previous Assistant Replies]');
    expect(providerPrompt).toContain('Split this into two interfaces');
    expect(providerPrompt).not.toContain('请查看附带附件');
    expect(providerPrompt).not.toContain('请结合以下');

    // 4. Submitted annotation cannot be modified or deleted (409 ANNOTATION_NOT_EDITABLE)
    const editSubmitted = await container.app.request(
      makeAuthReq(token, `/api/annotations/${ann1.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ comment: 'too late' }),
      }),
    );
    expect(editSubmitted.status).toBe(409);
    expect(((await editSubmitted.json()) as { error: { code: string } }).error.code).toBe(
      'ANNOTATION_NOT_EDITABLE',
    );

    const listRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/annotations`),
    );
    const listed = ((await listRes.json()) as ListAnnotationsResponse).annotations;
    expect(listed.find((a) => a.id === ann1.id)?.status).toBe('submitted');

    // 5. Rejects empty message with no text, attachments, or annotations
    const emptyRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: '   ', attachmentIds: [], annotationIds: [] }),
      }),
    );
    expect(emptyRes.status).toBe(400);
    expect(((await emptyRes.json()) as { error: { code: string } }).error.code).toBe('EMPTY_MESSAGE');
  });

  it('transitions annotations pending -> queued -> pending on queue removal and submits on auto-drain', async () => {
    const { token, fake, container, primarySession, turn1, assistantItem } = await setupHarness();

    const annRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/annotations`, {
        method: 'POST',
        body: JSON.stringify({
          anchor: {
            turnId: turn1.id,
            itemId: assistantItem.id,
            quote: 'Second implementation detail.',
            prefix: 'First architecture paragraph. ',
            suffix: '',
            startOffset: 30,
            endOffset: 59,
          },
          comment: 'Clarify error handling',
        }),
      }),
    );
    const ann = ((await annRes.json()) as CreateAnnotationResponse).annotation;

    // Hold next turn so primary is busy
    fake.setHoldTurns(true);
    await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'Long task', attachmentIds: [] }),
      }),
    );

    // Enqueue annotation
    const enqRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/queue`, {
        method: 'POST',
        body: JSON.stringify({ text: '', attachmentIds: [], annotationIds: [ann.id] }),
      }),
    );
    expect(enqRes.status).toBe(201);
    const qBody = (await enqRes.json()) as { batches: Array<{ messages: Array<{ id: string }> }> };
    expect(qBody.batches).toHaveLength(1);
    expect(container.annotationRepo.findById(ann.id)?.status).toBe('queued');

    // Removing from queue restores annotation back to pending
    const replaceRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/queue`, {
        method: 'PUT',
        body: JSON.stringify({ batches: [] }),
      }),
    );
    expect(replaceRes.status).toBe(200);
    expect(container.annotationRepo.findById(ann.id)?.status).toBe('pending');

    // Re-enqueue and release running turn -> auto-drain marks annotation submitted
    await container.app.request(
      makeAuthReq(token, `/api/sessions/${primarySession.id}/queue`, {
        method: 'POST',
        body: JSON.stringify({ text: 'Apply note', attachmentIds: [], annotationIds: [ann.id] }),
      }),
    );
    fake.setHoldTurns(false);
    fake.releaseSessionTurn(primarySession.id);
    await container.orchestrator.waitForIdle(primarySession.id);
    // Allow microtask auto-drain turn to finish
    await new Promise((r) => setTimeout(r, 30));
    await container.orchestrator.waitForIdle(primarySession.id);

    expect(container.annotationRepo.findById(ann.id)?.status).toBe('submitted');
  });

  it('atomically creates side session on first message, injects Layer 1+2B host prompt, suppresses artifacts, and rolls back zero ghosts on errors', async () => {
    const { token, fake, container, workspace, primarySession, turn1, assistantItem } =
      await setupHarness();

    const workspaceTitleBefore = container.workspaceRepo.findById(workspace.id)!.title;

    // 1. Failed creation creates ZERO ghost side sessions
    const badRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/side-sessions`, {
        method: 'POST',
        body: JSON.stringify({
          parentSessionId: primarySession.id,
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          text: '   ',
        }),
      }),
    );
    expect(badRes.status).toBe(400);
    expect(
      container.sessionRepo.listByWorkspace(workspace.id).filter((s) => s.kind === 'side'),
    ).toHaveLength(0);

    // 2. Valid atomic creation with empty text + quote derives title from quote (22-char cap)
    const longQuote = 'First architecture paragraph.';
    const createSideRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/side-sessions`, {
        method: 'POST',
        body: JSON.stringify({
          parentSessionId: primarySession.id,
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          text: '',
          quotes: [
            {
              id: 'qt_side_1',
              sourceSessionId: primarySession.id,
              turnId: turn1.id,
              turnSeq: turn1.seq,
              itemId: assistantItem.id,
              quote: longQuote,
            },
          ],
        }),
      }),
    );
    expect(createSideRes.status).toBe(202);
    const sideBody = (await createSideRes.json()) as SendTurnResponse;
    await container.orchestrator.waitForIdle(sideBody.session.id);

    expect(sideBody.session.kind).toBe('side');
    expect(sideBody.session.providerLocked).toBe(true);
    expect(sideBody.session.parentSessionId).toBe(primarySession.id);
    expect(sideBody.session.title).toBe(`${longQuote.slice(0, 22)}...`);

    // Workspace title must remain untouched
    expect(container.workspaceRepo.findById(workspace.id)!.title).toBe(workspaceTitleBefore);

    // Side session must NOT emit/register artifacts even if provider suggests candidate
    expect(container.artifactRepo.listByWorkspace(workspace.id)).toHaveLength(0);

    // Verify Layer 1 + Layer 2B host prompt & quote wire formatting
    const openInput = fake.openedInputs.find((i) => i.productSessionId === sideBody.session.id)!;
    expect(openInput.accessMode).toBe('read-only');
    expect(openInput.systemPromptAppend).toContain(`izzy_session_id: ${sideBody.session.id}`);
    expect(openInput.systemPromptAppend).toContain('izzy_session_role: side');
    expect(openInput.systemPromptAppend).toContain(`izzy_primary_session_id: ${primarySession.id}`);
    expect(openInput.systemPromptAppend).toContain('NEVER pass Izzy "ses_*" IDs to provider-native');
    expect(openInput.systemPromptAppend).toContain('Primary-session relay gate:');

    const wirePrompt = fake.turnInputs.find((t) => t.productSessionId === sideBody.session.id)!
      .input.text;
    expect(wirePrompt).toContain('[Quoted Excerpts from Primary Session');
    expect(wirePrompt).toContain(longQuote);

    // Annotating inside side session is rejected
    const badAnnRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${sideBody.session.id}/annotations`, {
        method: 'POST',
        body: JSON.stringify({
          anchor: {
            turnId: sideBody.turn.id,
            itemId: 'm1',
            quote: 'First',
            prefix: '',
            suffix: '',
            startOffset: 0,
            endOffset: 5,
          },
        }),
      }),
    );
    expect(badAnnRes.status).toBe(409);
  });
});
