import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { parseMentionSegments, type MentionKind } from '@izzy/shared';
import { cn } from '@/lib/utils';
import {
  detectMentionTriggerBeforeText,
  findPreviousSlotForBackspace,
  getTextNodeCaret,
  normalizeEmptyEditable,
  placeCaretAfterNode,
  serializeEditorToMentionText,
} from './mentionDom';
import { MentionPopover } from './MentionPopover';
import type { MentionCandidateItem, MentionEditorHandle, MentionEditorProps } from './mentionTypes';

interface SlotEntry {
  readonly slotId: string;
  readonly kind: MentionKind;
  readonly id: string;
  readonly host: HTMLSpanElement;
}

interface MentionRangeSnapshot {
  readonly node: Text;
  readonly startOffset: number;
  readonly endOffset: number;
}

function createSlotHost(slotId: string, kind: MentionKind, id: string): HTMLSpanElement {
  const host = document.createElement('span');
  host.setAttribute('contenteditable', 'false');
  host.setAttribute('data-mention-slot', slotId);
  host.setAttribute('data-mention-kind', kind);
  host.setAttribute('data-mention-id', id);
  host.className = 'inline-flex align-baseline';
  return host;
}

function MentionSlotPortal({
  slot,
  renderPill,
  onRemove,
}: {
  readonly slot: SlotEntry;
  readonly renderPill: MentionEditorProps['renderPill'];
  readonly onRemove: (slotId: string) => void;
}) {
  return createPortal(
    renderPill(
      { kind: slot.kind, id: slot.id },
      { removable: true, onRemove: () => onRemove(slot.slotId) },
    ),
    slot.host,
    slot.slotId,
  );
}

export const MentionEditor = forwardRef<MentionEditorHandle, MentionEditorProps>(
  function MentionEditor(
    {
      value,
      onChange,
      sources,
      renderPill,
      placeholder,
      disabled = false,
      onSubmit,
      onPasteFiles,
      className,
    },
    ref,
  ) {
    const listboxId = useId();
    const editorRef = useRef<HTMLDivElement>(null);
    const slotSeqRef = useRef(0);
    const lastEmittedRef = useRef<string | null>(null);
    const mentionRangeRef = useRef<MentionRangeSnapshot | null>(null);

    const [slots, setSlots] = useState<SlotEntry[]>([]);
    const [mentionOpen, setMentionOpen] = useState(false);
    const [mentionQuery, setMentionQuery] = useState('');
    const [activeIndex, setActiveIndex] = useState(0);

    const primarySource = sources[0];

    const candidates = useMemo(() => {
      if (!mentionOpen || sources.length === 0) return [];
      const merged: MentionCandidateItem[] = [];
      for (const source of sources) {
        const items = source.getCandidates(mentionQuery);
        for (const item of items) {
          merged.push(
            sources.length > 1 ? { ...item, groupLabel: item.groupLabel ?? source.label } : item,
          );
        }
      }
      return merged;
    }, [mentionOpen, sources, mentionQuery]);

    const selectedIds = useMemo(() => {
      const set = new Set<string>();
      for (const s of slots) set.add(s.id);
      return set;
    }, [slots]);

    const syncSlotsAndEmit = useCallback(() => {
      const editor = editorRef.current;
      if (!editor) return;
      normalizeEmptyEditable(editor);
      const nextSerialized = serializeEditorToMentionText(editor);
      lastEmittedRef.current = nextSerialized;
      setSlots((prev) => {
        const live = prev.filter((entry) => editor.contains(entry.host));
        return live.length === prev.length ? prev : live;
      });
      onChange(nextSerialized);
    }, [onChange]);

    const detectTrigger = useCallback(() => {
      const editor = editorRef.current;
      if (!editor || disabled) return;
      const caret = getTextNodeCaret(editor);
      if (!caret) {
        mentionRangeRef.current = null;
        setMentionOpen(false);
        return;
      }
      const before = caret.node.nodeValue?.slice(0, caret.offset) ?? '';
      const detected = detectMentionTriggerBeforeText(before);
      if (!detected) {
        mentionRangeRef.current = null;
        setMentionOpen(false);
        return;
      }
      mentionRangeRef.current = {
        node: caret.node,
        startOffset: detected.startOffset,
        endOffset: caret.offset,
      };
      setMentionOpen(true);
      setMentionQuery((prev) => {
        if (prev !== detected.query) setActiveIndex(0);
        return detected.query;
      });
    }, [disabled]);

    // External value sync (session switch, send clear, queue edit restore, rollback)
    useEffect(() => {
      const editor = editorRef.current;
      if (!editor) return;
      if (lastEmittedRef.current === value) return;
      lastEmittedRef.current = value;

      editor.innerHTML = '';
      const nextSlots: SlotEntry[] = [];
      const segments = parseMentionSegments(value);
      for (const seg of segments) {
        if (seg.type === 'text') {
          editor.appendChild(document.createTextNode(seg.value));
        } else {
          const slotId = `mslot_${(slotSeqRef.current += 1)}`;
          const host = createSlotHost(slotId, seg.kind, seg.id);
          editor.appendChild(host);
          nextSlots.push({ slotId, kind: seg.kind, id: seg.id, host });
        }
      }
      normalizeEmptyEditable(editor);
      setSlots(nextSlots);
      mentionRangeRef.current = null;
      setMentionOpen(false);
    }, [value]);

    const removeSlotById = useCallback(
      (slotId: string) => {
        const editor = editorRef.current;
        if (!editor) return;
        const target = editor.querySelector(`[data-mention-slot="${slotId}"]`);
        if (target) target.remove();
        syncSlotsAndEmit();
        editor.focus();
      },
      [syncSlotsAndEmit],
    );

    const selectCandidate = useCallback(
      (item: MentionCandidateItem) => {
        const editor = editorRef.current;
        if (!editor) return;
        const slotId = `mslot_${(slotSeqRef.current += 1)}`;
        const host = createSlotHost(slotId, item.kind, item.id);
        const trailingSpace = document.createTextNode(' ');

        const snap = mentionRangeRef.current;
        if (snap && snap.node.isConnected && editor.contains(snap.node)) {
          const range = document.createRange();
          const maxLen = snap.node.nodeValue?.length ?? 0;
          range.setStart(snap.node, Math.min(snap.startOffset, maxLen));
          range.setEnd(snap.node, Math.min(snap.endOffset, maxLen));
          range.deleteContents();
          range.insertNode(trailingSpace);
          range.insertNode(host);
          placeCaretAfterNode(trailingSpace);
        } else {
          editor.appendChild(host);
          editor.appendChild(trailingSpace);
          placeCaretAfterNode(trailingSpace);
        }

        mentionRangeRef.current = null;
        setMentionOpen(false);
        setMentionQuery('');
        setActiveIndex(0);
        setSlots((prev) => [
          ...prev.filter((s) => editor.contains(s.host)),
          { slotId, kind: item.kind, id: item.id, host },
        ]);
        const nextSerialized = serializeEditorToMentionText(editor);
        lastEmittedRef.current = nextSerialized;
        onChange(nextSerialized);
        editor.focus();
      },
      [onChange],
    );

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          const editor = editorRef.current;
          if (!editor || disabled) return;
          editor.focus();
          const sel = window.getSelection();
          if (!sel) return;
          if (editor.lastChild) {
            placeCaretAfterNode(editor.lastChild);
          } else {
            const range = document.createRange();
            range.setStart(editor, 0);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        },
        insertTriggerAtCaret: () => {
          const editor = editorRef.current;
          if (!editor || disabled) return;
          editor.focus();
          const caret = getTextNodeCaret(editor);
          if (caret) {
            const before = caret.node.nodeValue?.slice(0, caret.offset) ?? '';
            const needSpace = before.length > 0 && !/\s$/.test(before);
            const sel = window.getSelection();
            const range = sel?.getRangeAt(0);
            if (range) {
              const tn = document.createTextNode(`${needSpace ? ' ' : ''}@`);
              range.insertNode(tn);
              placeCaretAfterNode(tn);
              editor.normalize();
            }
          } else {
            const last = editor.lastChild;
            const needSpace = Boolean(
              last &&
              ((last.nodeType === Node.TEXT_NODE &&
                (last.nodeValue?.length ?? 0) > 0 &&
                !/\s$/.test(last.nodeValue ?? '')) ||
                last.nodeType === Node.ELEMENT_NODE),
            );
            const tn = document.createTextNode(`${needSpace ? ' ' : ''}@`);
            editor.appendChild(tn);
            placeCaretAfterNode(tn);
          }
          syncSlotsAndEmit();
          detectTrigger();
        },
      }),
      [disabled, detectTrigger, syncSlotsAndEmit],
    );

    const activeOptionId =
      mentionOpen && candidates[activeIndex]
        ? `${listboxId}-opt-${candidates[activeIndex]!.id}`
        : undefined;

    return (
      <>
        <div
          ref={editorRef}
          contentEditable={disabled ? false : 'plaintext-only'}
          suppressContentEditableWarning
          data-composer-input="true"
          data-placeholder={placeholder}
          role="combobox"
          aria-multiline="true"
          aria-autocomplete="list"
          aria-expanded={mentionOpen}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          onInput={() => {
            syncSlotsAndEmit();
            detectTrigger();
          }}
          onClick={() => detectTrigger()}
          onPaste={(e) => {
            const files: File[] = [];
            for (const item of Array.from(e.clipboardData.items)) {
              if (item.kind === 'file') {
                const file = item.getAsFile();
                if (file) files.push(file);
              }
            }
            if (files.length > 0) {
              e.preventDefault();
              onPasteFiles(files);
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (mentionOpen) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (candidates.length > 0) {
                  setActiveIndex((prev) => (prev + 1) % candidates.length);
                }
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (candidates.length > 0) {
                  setActiveIndex((prev) => (prev - 1 + candidates.length) % candidates.length);
                }
                return;
              }
              if ((e.key === 'Enter' || e.key === 'Tab') && candidates[activeIndex]) {
                e.preventDefault();
                selectCandidate(candidates[activeIndex]!);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                mentionRangeRef.current = null;
                setMentionOpen(false);
                return;
              }
            }
            if (e.key === 'Backspace') {
              const editor = editorRef.current;
              const sel = window.getSelection();
              if (editor && sel && sel.rangeCount > 0) {
                const slot = findPreviousSlotForBackspace(editor, sel.getRangeAt(0));
                if (slot) {
                  e.preventDefault();
                  slot.remove();
                  syncSlotsAndEmit();
                  return;
                }
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              if (e.repeat) return;
              onSubmit({ metaOrCtrl: e.metaKey || e.ctrlKey });
            }
          }}
          className={cn(
            'mention-editor block min-h-[56px] max-h-[192px] w-full overflow-y-auto bg-transparent px-3.5 pb-1 text-[13.5px] leading-[1.7] whitespace-pre-wrap break-words text-foreground outline-none cursor-text',
            className,
          )}
        />

        {slots.map((slot) => (
          <MentionSlotPortal
            key={slot.slotId}
            slot={slot}
            renderPill={renderPill}
            onRemove={removeSlotById}
          />
        ))}

        <MentionPopover
          anchorRef={editorRef}
          open={mentionOpen && sources.length > 0}
          listboxId={listboxId}
          headerLabel={sources.length > 1 ? '引用任务 / 工作流' : (primarySource?.label ?? '引用')}
          query={mentionQuery}
          items={candidates}
          activeIndex={activeIndex}
          selectedIds={selectedIds}
          onHoverIndex={setActiveIndex}
          onSelect={selectCandidate}
          onDismiss={() => {
            mentionRangeRef.current = null;
            setMentionOpen(false);
          }}
        />
      </>
    );
  },
);
