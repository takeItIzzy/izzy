import type { ToolCallPayload } from '@izzy/shared';
import type { ProviderTurnInput, ProviderTurnMessageSegment } from '../types';

function summarizeCommand(command: string): string {
  const firstLine = command.trim().split('\n')[0] ?? '';
  return firstLine.length > 72 ? `${firstLine.slice(0, 72)}...` : firstLine || 'exec command';
}

function appendCodexSegment(blocks: unknown[], segment: ProviderTurnMessageSegment): void {
  const fileNotes = segment.attachments.map((a) =>
    a.kind === 'image'
      ? `- [Attached image: ${a.name} (${a.mimeType}, ${a.sizeBytes} bytes)] path="${a.localPath}"`
      : `- [Attached file: ${a.name} (${a.mimeType}, ${a.sizeBytes} bytes)] path="${a.localPath}"`,
  );

  const textBody =
    fileNotes.length > 0
      ? `${segment.text}\n\nAttached local files:\n${fileNotes.join('\n')}`
      : segment.text;

  if (textBody) {
    blocks.push({ type: 'text', text: textBody, text_elements: [] });
  }
  for (const att of segment.attachments) {
    if (att.kind === 'image') {
      blocks.push({ type: 'localImage', path: att.localPath });
    }
  }
}

export function buildCodexUserInput(
  input: ProviderTurnInput,
  resumedExtraContext?: string,
): unknown[] {
  const blocks: unknown[] = [];
  const trimmedContext = resumedExtraContext?.trim();
  if (trimmedContext) {
    blocks.push({
      type: 'text',
      text: `[Updated Izzy Workflow Node Context — supersedes earlier host/workflow instructions]\n${trimmedContext}`,
      text_elements: [],
    });
  }
  const segments: readonly ProviderTurnMessageSegment[] =
    input.messages && input.messages.length > 0
      ? input.messages
      : [{ text: input.text, attachments: input.attachments }];

  for (const segment of segments) {
    appendCodexSegment(blocks, segment);
  }
  if (blocks.length === 0) {
    blocks.push({ type: 'text', text: input.text, text_elements: [] });
  }
  return blocks;
}

export function mapCodexItemToTool(
  item: Record<string, unknown>,
  phase: 'running' | 'done',
): ToolCallPayload | null {
  const id = String(item.id ?? '');
  const type = String(item.type ?? '');
  if (!id) return null;

  if (type === 'commandExecution') {
    const command = String(item.command ?? 'command');
    const rawStatus = String(item.status ?? '');
    const exitCode = typeof item.exitCode === 'number' ? item.exitCode : undefined;
    const status =
      phase === 'running'
        ? 'running'
        : rawStatus === 'failed' || (exitCode !== undefined && exitCode !== 0)
          ? 'error'
          : 'done';
    return {
      id,
      name: 'exec_command',
      summary: summarizeCommand(command),
      argsPreview: command,
      outputPreview: typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput : undefined,
      status,
      durationMs: typeof item.durationMs === 'number' ? item.durationMs : undefined,
    };
  }

  if (type === 'fileChange') {
    const changes = Array.isArray(item.changes) ? (item.changes as Array<{ path?: string }>) : [];
    const paths = changes.map((c) => c.path).filter((p): p is string => Boolean(p));
    const rawStatus = String(item.status ?? '');
    const status =
      phase === 'running'
        ? 'running'
        : rawStatus === 'failed' || rawStatus === 'declined'
          ? 'error'
          : 'done';
    return {
      id,
      name: 'apply_patch',
      summary:
        paths.length > 0
          ? `修改 ${paths.slice(0, 2).join(', ')}${paths.length > 2 ? ` 等 ${paths.length} 个文件` : ''}`
          : '修改文件',
      argsPreview: paths.join(', '),
      status,
    };
  }

  if (type === 'mcpToolCall') {
    const server = String(item.server ?? 'mcp');
    const tool = String(item.tool ?? 'call');
    const rawStatus = String(item.status ?? '');
    const status = phase === 'running' ? 'running' : rawStatus === 'failed' ? 'error' : 'done';
    return {
      id,
      name: `${server}:${tool}`,
      summary: `调用 MCP 工具 ${tool}`,
      argsPreview: item.arguments !== undefined ? JSON.stringify(item.arguments) : undefined,
      outputPreview:
        item.error !== null && item.error !== undefined
          ? JSON.stringify(item.error)
          : item.result !== null && item.result !== undefined
            ? JSON.stringify(item.result)
            : undefined,
      status,
      durationMs: typeof item.durationMs === 'number' ? item.durationMs : undefined,
    };
  }

  return null;
}
