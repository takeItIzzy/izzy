import type { FileAttachment, ToolCallPayload } from '@izzy/shared';
import { isAutoArtifactCandidate } from '../../artifacts/artifactPolicy';
import type {
  CanonicalProviderEvent,
  ProviderTurnInput,
  ProviderTurnMessageSegment,
  SessionAccessMode,
} from '../types';
import {
  prepareAcpImageAttachments,
  type PreparedAcpImage,
  type VisionImageResizer,
} from './promptMedia';

export interface BuildAcpPromptOptions {
  readonly accessMode?: SessionAccessMode;
  readonly cacheDir?: string;
  readonly budgetBytes?: number;
  readonly passthroughMaxBytes?: number;
  readonly resizer?: VisionImageResizer;
}

function formatAttachmentNote(
  att: FileAttachment,
  prepared: PreparedAcpImage | undefined,
): string {
  if (att.kind === 'file') {
    return `- [Attached file: ${att.name} (${att.mimeType}, ${att.sizeBytes} bytes)] path="${att.localPath}"`;
  }
  const mimeType = prepared?.originalMimeType ?? att.mimeType;
  if (prepared?.omitted) {
    return `- [Attached image: ${att.name} (${mimeType}, ${att.sizeBytes} bytes; inline preview omitted due to provider 30MB media limit — inspect or process directly via path)] path="${att.localPath}"`;
  }
  if (prepared?.resized) {
    return `- [Attached image: ${att.name} (${mimeType}, ${att.sizeBytes} bytes; inline preview resized for vision — read original file from path for exact pixels/editing)] path="${att.localPath}"`;
  }
  return `- [Attached image: ${att.name} (${mimeType}, ${att.sizeBytes} bytes)] path="${att.localPath}"`;
}

function appendAcpSegment(
  blocks: unknown[],
  segment: ProviderTurnMessageSegment,
  preparedImages: ReadonlyMap<string, PreparedAcpImage>,
  includePaths: boolean,
): void {
  const fileNotes = includePaths
    ? segment.attachments.map((att) => formatAttachmentNote(att, preparedImages.get(att.id)))
    : [];

  const textBody =
    fileNotes.length > 0
      ? `${segment.text}\n\nAttached local files:\n${fileNotes.join('\n')}`
      : segment.text;

  if (textBody) {
    blocks.push({ type: 'text', text: textBody });
  }

  for (const att of segment.attachments) {
    if (att.kind !== 'image') continue;
    const prepared = preparedImages.get(att.id);
    if (prepared?.inlineBlock) {
      blocks.push(prepared.inlineBlock);
    }
  }
}

export async function buildAcpPromptBlocks(
  input: ProviderTurnInput,
  opts: BuildAcpPromptOptions = {},
): Promise<unknown[]> {
  const blocks: unknown[] = [];
  const segments: readonly ProviderTurnMessageSegment[] =
    input.messages && input.messages.length > 0
      ? input.messages
      : [{ text: input.text, attachments: input.attachments }];

  const allImages = segments.flatMap((seg) => seg.attachments.filter((a) => a.kind === 'image'));
  const preparedImages = await prepareAcpImageAttachments(allImages, opts);
  const includePaths = opts.accessMode !== 'mcp-only';

  for (const segment of segments) {
    appendAcpSegment(blocks, segment, preparedImages, includePaths);
  }
  if (blocks.length === 0) {
    blocks.push({ type: 'text', text: input.text });
  }
  return blocks;
}

function mapToolStatus(raw: unknown): ToolCallPayload['status'] {
  if (raw === 'completed') return 'done';
  if (raw === 'failed' || raw === 'cancelled' || raw === 'error') return 'error';
  return 'running';
}

function stringifyPreview(val: unknown): string | undefined {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string') return val;
  return JSON.stringify(val);
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(extractTextContent).join('');
  }
  if (content && typeof content === 'object') {
    const obj = content as { text?: unknown; content?: unknown };
    if (typeof obj.text === 'string') return obj.text;
    if (obj.content !== undefined) return extractTextContent(obj.content);
  }
  return '';
}

function extractArtifactPaths(update: Record<string, unknown>): string[] {
  const paths: string[] = [];
  if (Array.isArray(update.locations)) {
    for (const loc of update.locations as Array<{ path?: unknown }>) {
      if (typeof loc?.path === 'string' && isAutoArtifactCandidate(loc.path)) {
        paths.push(loc.path);
      }
    }
  }
  const rawInput = update.rawInput;
  if (rawInput && typeof rawInput === 'object') {
    const inp = rawInput as Record<string, unknown>;
    for (const key of ['path', 'Path', 'filePath', 'file_path', 'target_file', 'TargetFile']) {
      const val = inp[key];
      if (typeof val === 'string' && isAutoArtifactCandidate(val)) {
        paths.push(val);
      }
    }
  }
  return [...new Set(paths)];
}

export interface AcpUpdateStreamState {
  readonly turnKey: string;
  reasoningSeq: number;
  reasoningOpen: boolean;
  reasoningStartedAt: number | null;
  messageSeq: number;
  messageOpen: boolean;
  readonly toolMeta: Map<string, ToolCallPayload>;
  readonly editArtifactPaths: Map<string, string[]>;
}

export function closeAcpOpenSegments(state: AcpUpdateStreamState): CanonicalProviderEvent[] {
  const events: CanonicalProviderEvent[] = [];
  if (state.reasoningOpen) {
    const closingReasonId = `agy_reason_${state.turnKey}_${state.reasoningSeq}`;
    const durationMs =
      state.reasoningStartedAt !== null ? Math.max(0, Date.now() - state.reasoningStartedAt) : 0;
    state.reasoningOpen = false;
    state.reasoningStartedAt = null;
    state.reasoningSeq += 1;
    events.push({ type: 'reasoning_done', itemId: closingReasonId, durationMs });
  }
  if (state.messageOpen) {
    state.messageOpen = false;
    state.messageSeq += 1;
  }
  return events;
}

export function translateAcpSessionUpdate(
  update: Record<string, unknown>,
  state: AcpUpdateStreamState,
): CanonicalProviderEvent[] {
  const kind = String(update.sessionUpdate ?? '');
  const events: CanonicalProviderEvent[] = [];

  const closeReasoningIfOpen = () => {
    if (state.reasoningOpen) {
      const closingReasonId = `agy_reason_${state.turnKey}_${state.reasoningSeq}`;
      const durationMs =
        state.reasoningStartedAt !== null ? Math.max(0, Date.now() - state.reasoningStartedAt) : 0;
      state.reasoningOpen = false;
      state.reasoningStartedAt = null;
      state.reasoningSeq += 1;
      events.push({ type: 'reasoning_done', itemId: closingReasonId, durationMs });
    }
  };

  const closeMessageIfOpen = () => {
    if (state.messageOpen) {
      state.messageOpen = false;
      state.messageSeq += 1;
    }
  };

  if (kind === 'agent_thought_chunk') {
    const delta = extractTextContent(update.content);
    if (delta) {
      closeMessageIfOpen();
      if (!state.reasoningOpen) {
        state.reasoningOpen = true;
        state.reasoningStartedAt = Date.now();
      }
      const reasonId = `agy_reason_${state.turnKey}_${state.reasoningSeq}`;
      events.push({ type: 'reasoning_delta', itemId: reasonId, delta });
    }
    return events;
  }

  if (kind === 'agent_message_chunk') {
    closeReasoningIfOpen();
    const delta = extractTextContent(update.content);
    if (delta) {
      state.messageOpen = true;
      const msgId = `agy_msg_${state.turnKey}_${state.messageSeq}`;
      events.push({ type: 'assistant_delta', itemId: msgId, delta });
    }
    return events;
  }

  if (kind === 'tool_call' || kind === 'tool_call_update') {
    closeReasoningIfOpen();
    closeMessageIfOpen();
    const id = String(update.toolCallId ?? update.id ?? '');
    if (!id) return events;

    const prev = state.toolMeta.get(id);
    const status = mapToolStatus(update.status);
    const name = String(update.kind ?? prev?.name ?? 'tool_call');
    const summary = String(update.title ?? prev?.summary ?? name);
    const argsPreview = stringifyPreview(update.rawInput) ?? prev?.argsPreview;
    const outputPreview =
      stringifyPreview(update.rawOutput) ??
      (update.content !== undefined ? extractTextContent(update.content) || prev?.outputPreview : prev?.outputPreview);

    const payload: ToolCallPayload = {
      id,
      name,
      summary,
      ...(argsPreview !== undefined ? { argsPreview } : {}),
      ...(outputPreview !== undefined ? { outputPreview } : {}),
      status,
    };
    state.toolMeta.set(id, payload);

    if (name === 'edit') {
      const candidatePaths = extractArtifactPaths(update);
      if (candidatePaths.length > 0) {
        const merged = new Set([...(state.editArtifactPaths.get(id) ?? []), ...candidatePaths]);
        state.editArtifactPaths.set(id, [...merged]);
      }
    }

    if (kind === 'tool_call' && status === 'running') {
      events.push({ type: 'tool_start', itemId: id, tool: payload });
    } else if (status === 'done' || status === 'error') {
      events.push({ type: 'tool_end', itemId: id, tool: payload });
      if (status === 'done' && name === 'edit') {
        for (const filePath of state.editArtifactPaths.get(id) ?? []) {
          events.push({ type: 'artifact_candidate', filePath });
        }
      }
      state.editArtifactPaths.delete(id);
    } else if (!prev) {
      events.push({ type: 'tool_start', itemId: id, tool: payload });
    } else {
      events.push({ type: 'tool_update', itemId: id, tool: payload });
    }
    return events;
  }

  return events;
}
