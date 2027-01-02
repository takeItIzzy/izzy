import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createAsyncEventQueue } from '../src/providers/asyncEventQueue';
import { runGit } from '../src/worktree/gitCli';

export const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

export async function findBrowserExecutable() {
  const candidates = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  const pwRoot = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  try {
    const entries = await fs.readdir(pwRoot);
    for (const entry of entries.sort().reverse()) {
      if (entry.startsWith('chromium_headless_shell-')) {
        for (const arch of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64']) {
          candidates.unshift(path.join(pwRoot, entry, arch, 'chrome-headless-shell'));
        }
      } else if (entry.startsWith('chromium-')) {
        for (const arch of ['chrome-mac-arm64', 'chrome-mac-x64']) {
          candidates.unshift(
            path.join(
              pwRoot,
              entry,
              arch,
              'Google Chrome for Testing.app',
              'Contents',
              'MacOS',
              'Google Chrome for Testing',
            ),
          );
        }
      }
    }
  } catch {
    // Fallback to system Chrome
  }

  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error('No Chromium / Chrome binary found for Playwright E2E');
}

export async function initTempRepo(baseDir) {
  const repoDir = path.join(baseDir, 'wf-repo');
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'e2e@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy E2E'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# Workflows E2E\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

export async function callMcpTool(endpointUrl, token, name, args) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const json = await res.json();
  if (json.result?.isError) {
    throw new Error(`MCP "${name}" error: ${json.result.content?.[0]?.text ?? 'unknown'}`);
  }
  return json.result?.structuredContent;
}

export function createFakeWorkflowCodex(planArtifactPaths = []) {
  const openInputs = [];
  const adapter = {
    id: 'codex',
    capabilities: {
      nativeFork: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
      nativeSteer: false,
    },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => [
      {
        id: 'gpt-6.3-astra',
        provider: 'codex',
        label: 'GPT-6.3-Astra',
        familyLabel: 'ChatGPT / Codex',
        thinkingOptions: [{ id: 'high', label: 'High' }],
        defaultThinking: 'high',
        supportsVision: false,
      },
    ],
    openSession: async (input) => {
      openInputs.push(input);
      return {
        provider: 'codex',
        providerSessionId: `thr_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle, input) {
      const open = openInputs.findLast((o) => `thr_${o.productSessionId}` === handle.providerSessionId);
      const q = createAsyncEventQueue();
      void (async () => {
        if (
          open?.systemPromptAppend?.includes('node_id: n_plan') &&
          input.text.includes('APPROVE_HANDOFF')
        ) {
          await callMcpTool(open.mcpEndpointUrl, open.mcpBearerToken, 'complete_workflow_node', {
            summary: '- Plan approved in E2E',
            artifactPaths: planArtifactPaths,
          });
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: 'Handed off to Exec.' });
        } else if (open?.systemPromptAppend?.includes('node_id: n_exec')) {
          await callMcpTool(open.mcpEndpointUrl, open.mcpBearerToken, 'complete_workflow_node', {
            summary: '- Exec completed in E2E',
          });
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: 'Exec finished.' });
        } else if (input.text.includes('MAKE_ADHOC_WORKFLOW') && open?.mcpEndpointUrl) {
          const schema = await callMcpTool(open.mcpEndpointUrl, open.mcpBearerToken, 'workflow_inspect', {
            target: 'schema',
          });
          assert.ok(Array.isArray(schema?.availableModels) && schema.availableModels.length > 0);
          const created = await callMcpTool(open.mcpEndpointUrl, open.mcpBearerToken, 'workflow_manage', {
            action: 'create_run',
            payload: {
              name: 'Ad-hoc E2E Flow',
              goal: 'Verify draft card persistence',
              graph: {
                nodes: [
                  {
                    id: 'n_plan',
                    title: 'Plan',
                    mode: 'manual',
                    reentry: 'reuse',
                    provider: 'codex',
                    modelId: 'gpt-6.3-astra',
                    thinkingLevel: 'high',
                    sop: 'Plan scope',
                  },
                  {
                    id: 'n_exec',
                    title: 'Exec',
                    mode: 'auto',
                    reentry: 'reuse',
                    provider: 'codex',
                    modelId: 'gpt-6.3-astra',
                    thinkingLevel: 'high',
                    sop: 'Execute work',
                  },
                ],
                edges: [
                  {
                    id: 'e_go',
                    from: 'n_plan',
                    to: 'n_exec',
                    label: 'Start Exec',
                    maxTraversals: null,
                    onLimitReached: 'pause',
                  },
                ],
              },
            },
          });
          q.push({
            type: 'assistant_delta',
            itemId: `m_${Date.now()}`,
            delta: `Created draft workflow ${created.run.name}.`,
          });
        } else {
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: `Echo: ${input.text}` });
        }
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
  return { adapter };
}
