import { parseMentionSegments } from '@izzy/shared';
import { InlineTaskMentionPill } from '@/features/tasks/InlineTaskMentionPill';
import { InlineWorkflowMentionPill } from '@/features/workflows/InlineWorkflowMentionPill';

export interface InlineMentionTextProps {
  readonly text: string;
}

/**
 * Renders persisted user text with inline clickable mention pills, taking a fast path for plain text.
 */
export function InlineMentionText({ text }: InlineMentionTextProps) {
  if (!text.includes('@[')) {
    return <>{text}</>;
  }
  const segments = parseMentionSegments(text);
  if (segments.every((seg) => seg.type === 'text')) {
    return <>{text}</>;
  }
  return (
    <>
      {segments.map((seg, idx) =>
        seg.type === 'text' ? (
          <span key={`t_${idx}`}>{seg.value}</span>
        ) : seg.kind === 'task' ? (
          <InlineTaskMentionPill key={`m_${idx}_${seg.id}`} taskId={seg.id} removable={false} />
        ) : (
          <InlineWorkflowMentionPill
            key={`m_${idx}_${seg.id}`}
            kind={seg.kind}
            id={seg.id}
            removable={false}
          />
        ),
      )}
    </>
  );
}
