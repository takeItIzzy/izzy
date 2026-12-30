import { serializeMentionToken, type MentionKind } from '@izzy/shared';

export interface DetectedMentionTrigger {
  readonly startOffset: number;
  readonly query: string;
}

/**
 * Matches `@query` when preceded by start-of-string or whitespace (ignoring emails like `a@b.com`).
 */
export function detectMentionTriggerBeforeText(
  textBeforeCaret: string,
): DetectedMentionTrigger | null {
  const match = textBeforeCaret.match(/(^|\s)@([^\s@]*)$/);
  if (!match) return null;
  const query = match[2] ?? '';
  return {
    startOffset: textBeforeCaret.length - query.length - 1,
    query,
  };
}

export function normalizeEmptyEditable(editor: HTMLElement): void {
  const hasSlot = editor.querySelector('[data-mention-slot]') !== null;
  if (!hasSlot && editor.textContent === '' && editor.childNodes.length > 0) {
    editor.innerHTML = '';
  }
}

export function serializeEditorToMentionText(editor: HTMLElement): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue) parts.push(node.nodeValue);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.hasAttribute('data-mention-slot')) {
      const kind = el.dataset.mentionKind as MentionKind | undefined;
      const id = el.dataset.mentionId;
      if (kind && id) {
        parts.push(serializeMentionToken(kind, id));
      }
      return;
    }
    if (el.tagName === 'BR') {
      parts.push('\n');
      return;
    }
    const isBlock = el.tagName === 'DIV' || el.tagName === 'P';
    if (isBlock && parts.length > 0) {
      const last = parts[parts.length - 1] ?? '';
      if (!last.endsWith('\n')) parts.push('\n');
    }
    el.childNodes.forEach(walk);
  };
  editor.childNodes.forEach(walk);
  return parts.join('');
}

export function findPreviousSlotForBackspace(
  editor: HTMLElement,
  range: Range,
): HTMLElement | null {
  if (!range.collapsed || !editor.contains(range.startContainer)) return null;
  const { startContainer, startOffset } = range;

  if (startContainer.nodeType === Node.TEXT_NODE && startOffset === 0) {
    const prev = startContainer.previousSibling;
    if (prev instanceof HTMLElement && prev.hasAttribute('data-mention-slot')) {
      return prev;
    }
    return null;
  }

  if (startContainer === editor && startOffset > 0) {
    const prev = editor.childNodes[startOffset - 1];
    if (prev instanceof HTMLElement && prev.hasAttribute('data-mention-slot')) {
      return prev;
    }
  }
  return null;
}

export function placeCaretAfterNode(node: Node): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  if (node.nodeType === Node.TEXT_NODE) {
    range.setStart(node, node.nodeValue?.length ?? 0);
  } else {
    range.setStartAfter(node);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

export function getTextNodeCaret(editor: HTMLElement): { node: Text; offset: number } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!editor.contains(range.startContainer)) return null;
  if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;
  return { node: range.startContainer as Text, offset: range.startOffset };
}
