import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, ProviderId } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import type { ProviderAdapter } from '../providers/types';

function createCatalogAdapter(
  id: ProviderId,
  getModels: () => readonly ModelDescriptor[],
): ProviderAdapter {
  return {
    id,
    capabilities: {
      nativeFork: false,
      nativeSteer: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
    },
    checkHealth: async () => ({ provider: id, available: true, authenticated: true }),
    listModels: async () => getModels(),
    openSession: async (input) => ({
      provider: id,
      providerSessionId: `ps_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn: async function* () {},
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

describe('catalog model fallback reconciliation', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) await c.close();
    for (const d of tempDirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
  });

  async function setup(
    codexModels: () => readonly ModelDescriptor[],
    agyModels: () => readonly ModelDescriptor[],
  ) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-model-policy-'));
    tempDirs.push(tmp);
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: tmp, token: 'tok-model-policy', autoServeTailscale: false }),
      {
        adapters: {
          codex: createCatalogAdapter('codex', codexModels),
          antigravity: createCatalogAdapter('antigravity', agyModels),
        },
      },
    );
    containers.push(container);
    return container;
  }

  it('auto-heals butler_config persisted before catalog warms once real models are loaded', async () => {
    let codexModels: readonly ModelDescriptor[] = [];
    let agyModels: readonly ModelDescriptor[] = [];
    const container = await setup(
      () => codexModels,
      () => agyModels,
    );

    // First read before catalog refresh persists the fallback placeholder.
    const initial = container.butlerOrchestrator.getResolvedConfig();
    expect(initial).toEqual({ provider: 'codex', modelId: 'gpt-5.4', thinkingLevel: 'high' });

    // Once real catalog models arrive, Butler heals to the catalog model instead of staying stuck.
    codexModels = [
      {
        id: 'codex-real-1',
        provider: 'codex',
        label: 'Codex Real 1',
        familyLabel: 'Codex',
        defaultThinking: 'medium',
        thinkingOptions: [{ id: 'medium', label: 'Medium' }],
        supportsVision: true,
      },
    ];
    agyModels = [
      {
        id: 'agy-real-1',
        provider: 'antigravity',
        label: 'AGY Real 1',
        familyLabel: 'AGY',
        defaultThinking: 'high',
        thinkingOptions: [{ id: 'high', label: 'High' }],
        supportsVision: true,
      },
    ];
    await container.modelCatalogService.refreshAll();

    const healed = container.butlerOrchestrator.getResolvedConfig();
    expect(healed).toEqual({ provider: 'antigravity', modelId: 'agy-real-1', thinkingLevel: 'high' });
    expect(container.db.sqlite.prepare("SELECT provider, model_id FROM butler_config WHERE id = 'default'").get()).toEqual({
      provider: 'antigravity',
      model_id: 'agy-real-1',
    });
  });

  it('picks warmed catalog models in createDraftWorkspace when modelId is omitted', async () => {
    const container = await setup(
      () => [
        {
          id: 'codex-live-model',
          provider: 'codex',
          label: 'Codex Live',
          familyLabel: 'Codex',
          defaultThinking: 'medium',
          thinkingOptions: [{ id: 'medium', label: 'Medium' }],
          supportsVision: true,
        },
      ],
      () => [],
    );

    await container.modelCatalogService.refreshAll();
    const { session } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    expect(session.provider).toBe('codex');
    expect(session.modelId).toBe('codex-live-model');
    expect(session.thinkingLevel).toBe('medium');
  });
});
