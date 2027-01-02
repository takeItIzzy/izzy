import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor } from '@izzy/shared';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
} from '../providers/types';

export const DEFAULT_FORM_A_TEST_TOKEN = 'tok-nested-form-a-edge';

export async function callMcpRpc(endpointUrl: string, token: string, name: string, args: Record<string, unknown>) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  return (await res.json()) as {
    result?: {
      isError?: boolean;
      content?: Array<{ text: string }>;
      structuredContent?: Record<string, unknown>;
    };
  };
}

export async function waitFor(fn: () => boolean, label: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

export function createAdapter(
  onTurn: (open: OpenProviderSessionInput, text: string) => Promise<string | void>,
  opts?: { readonly failOpenForNode?: (prompt: string) => boolean },
) {
  const openInputs: OpenProviderSessionInput[] = [];
  const model: ModelDescriptor = {
    id: 'claude-sonnet-4-6',
    provider: 'antigravity',
    label: 'Claude Sonnet 4.6',
    familyLabel: 'Antigravity',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: false,
  };
  const adapter: ProviderAdapter = {
    id: 'antigravity',
    capabilities: {
      nativeFork: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
      nativeSteer: false,
    },
    checkHealth: async () => ({ provider: 'antigravity', available: true, authenticated: true }),
    listModels: async () => [model],
    openSession: async (input) => {
      if (opts?.failOpenForNode?.(input.systemPromptAppend ?? '')) {
        throw new Error('kickoff boom');
      }
      openInputs.push(input);
      return {
        provider: 'antigravity',
        providerSessionId: `prov_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle, input) {
      const open = openInputs.findLast((o) => `prov_${o.productSessionId}` === handle.providerSessionId)!;
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        try {
          const reply = (await onTurn(open, input.text)) ?? 'Done.';
          q.push({ type: 'assistant_delta', itemId: 'm1', delta: reply });
          q.push({ type: 'turn_completed' });
        } catch (err) {
          q.push({
            type: 'turn_failed',
            code: 'TURN_ERROR',
            message: err instanceof Error ? err.message : 'turn failed',
          });
        } finally {
          q.finish();
        }
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
  return { adapter };
}

export function makeAgent(id: string, title: string, mode: 'manual' | 'auto' = 'auto') {
  return {
    id,
    kind: 'agent' as const,
    title,
    mode,
    reentry: 'reuse' as const,
    provider: 'antigravity' as const,
    modelId: 'claude-sonnet-4-6',
    thinkingLevel: 'high' as const,
    sop: `Execute ${title}`,
  };
}

export async function setupFormADaemon(
  cleanups: Array<() => Promise<void>>,
  adapter: ProviderAdapter,
  token = DEFAULT_FORM_A_TEST_TOKEN,
): Promise<DaemonContainer> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-form-a-edge-'));
  cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
  const container = createDaemonContainer(
    loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
    { adapters: { antigravity: adapter } },
  );
  cleanups.push(() => container.close());
  await container.mcpBridge.start();
  return container;
}
