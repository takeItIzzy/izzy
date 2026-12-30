import { z } from 'zod';

export const MessageOriginSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('butler_dispatch'),
    label: z.string().trim().min(1).max(80),
    butlerEntryId: z.string().trim().min(1).optional(),
  }),
  z.object({
    kind: z.literal('session_message'),
    label: z.string().trim().min(1).max(80),
    sourceSessionId: z.string().trim().min(1),
  }),
  z.object({
    kind: z.literal('workflow_handoff'),
    label: z.string().trim().min(1).max(80),
    sourceRunId: z.string().trim().min(1),
    sourceNodeId: z.string().trim().min(1),
    sourceSessionId: z.string().trim().min(1).optional(),
    edgeId: z.string().trim().min(1).optional(),
  }),
  z.object({
    kind: z.literal('subworkflow_wakeup'),
    label: z.string().trim().min(1).max(80),
    childRunId: z.string().trim().min(1),
    childRunName: z.string().trim().min(1).max(100),
    completedExitId: z.string().trim().min(1).nullable().optional(),
    outcome: z.enum(['completed', 'error', 'terminated']),
  }),
]);
export type MessageOrigin = z.infer<typeof MessageOriginSchema>;

export function resolveEffectiveMessageOrigin(
  input: { readonly origin?: MessageOrigin; readonly originSessionId?: string },
  resolveSessionTitle?: (sessionId: string) => string | undefined,
): MessageOrigin | null {
  if (input.origin) return input.origin;
  if (input.originSessionId) {
    const resolvedTitle = resolveSessionTitle?.(input.originSessionId)?.trim();
    return {
      kind: 'session_message',
      sourceSessionId: input.originSessionId,
      label: (resolvedTitle || '来自侧边会话').slice(0, 80),
    };
  }
  return null;
}
