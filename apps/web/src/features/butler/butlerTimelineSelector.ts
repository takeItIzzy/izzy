import type { ButlerEntry } from '@izzy/shared';
import { isRenderableButlerEntry } from '@/store/butlerWsReducer';

export type ButlerVirtualItem =
  | { readonly kind: 'date_divider'; readonly key: string; readonly label: string }
  | { readonly kind: 'unread_divider'; readonly key: string }
  | {
      readonly kind: 'entry';
      readonly key: string;
      readonly entryId: string;
      readonly estimatedHeight: number;
    };

export function estimateButlerEntryHeight(entry: ButlerEntry): number {
  let height = 112;
  if (entry.role !== 'assistant') return height;
  for (const ref of entry.entityRefs) {
    if (ref.kind === 'artifact') {
      if (ref.artifactKind === 'html') {
        height += 360;
      } else if (ref.artifactKind === 'image' || ref.artifactKind === 'video') {
        height += 240;
      } else {
        height += 76;
      }
    } else if (ref.kind === 'workflow_run') {
      height += 140;
    } else {
      height += 92;
    }
  }
  return height;
}

function localDayKey(timestamp: number): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatButlerDateLabel(timestamp: number, nowMs = Date.now()): string {
  const now = new Date(nowMs);
  const target = new Date(timestamp);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000);
  if (dayDiff <= 0) return '今天';
  if (dayDiff === 1) return '昨天';
  if (target.getFullYear() === now.getFullYear()) {
    return `${target.getMonth() + 1} 月 ${target.getDate()} 日`;
  }
  return `${target.getFullYear()} 年 ${target.getMonth() + 1} 月 ${target.getDate()} 日`;
}

export function buildButlerVirtualItems(
  entryOrder: readonly string[],
  entriesById: Record<string, ButlerEntry>,
  nowMs = Date.now(),
  unreadDividerEntryId?: string | null,
): ButlerVirtualItem[] {
  const items: ButlerVirtualItem[] = [];
  let prevDayKey: string | null = null;
  for (const id of entryOrder) {
    const entry = entriesById[id];
    if (!entry || !isRenderableButlerEntry(entry)) continue;
    const dayKey = localDayKey(entry.createdAt);
    if (dayKey !== prevDayKey) {
      prevDayKey = dayKey;
      items.push({
        kind: 'date_divider',
        key: `day:${dayKey}`,
        label: formatButlerDateLabel(entry.createdAt, nowMs),
      });
    }
    if (unreadDividerEntryId && entry.id === unreadDividerEntryId) {
      items.push({ kind: 'unread_divider', key: `unread:${entry.id}` });
    }
    items.push({
      kind: 'entry',
      key: entry.id,
      entryId: entry.id,
      estimatedHeight: estimateButlerEntryHeight(entry),
    });
  }
  return items;
}
