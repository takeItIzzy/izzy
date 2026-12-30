import type {
  ButlerConfirmationStatus,
  ButlerEntityRef,
  ButlerEntry,
  ButlerEntryStatus,
} from '@izzy/shared';
import { z } from 'zod';
import {
  buildButlerMatchSnippet,
  matchButlerSearchText,
  parseButlerSearchQuery,
} from './butlerHistorySearch';
import { PositiveIntCursorSchema } from './butlerMcpCatalog';
import type { ButlerEntryOutlineRow, ButlerEntryRepo } from './repos/butlerEntryRepo';

export const BUTLER_HISTORY_DEFAULT_LIMIT = 20;
export const BUTLER_HISTORY_MAX_LIMIT = 50;
export const BUTLER_HISTORY_PREVIEW_MAX_CHARS = 200;
export const BUTLER_HISTORY_SNIPPET_RADIUS_CHARS = 80;
export const BUTLER_HISTORY_SEARCH_BATCH_SIZE = 200;
export const BUTLER_HISTORY_SEARCH_MAX_SCAN_ROWS = 1_000;
export const BUTLER_HISTORY_DETAIL_DEFAULT_TAIL = 4;
export const BUTLER_HISTORY_DETAIL_MAX_SEQS = 10;
export const BUTLER_HISTORY_DETAIL_DEFAULT_MAX_CHARS = 16_000;
export const BUTLER_HISTORY_DETAIL_MAX_CHARS = 32_000;

export const ButlerHistoryFilterSchema = z
  .object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(BUTLER_HISTORY_MAX_LIMIT)
      .default(BUTLER_HISTORY_DEFAULT_LIMIT),
    query: z.string().trim().min(1).max(120).optional(),
    role: z.enum(['user', 'assistant']).optional(),
  })
  .strict();

export const ButlerHistoryDetailFilterSchema = z
  .object({
    seqs: z
      .array(z.number().int().positive())
      .min(1)
      .max(BUTLER_HISTORY_DETAIL_MAX_SEQS)
      .optional(),
    tailEntries: z.number().int().min(1).max(20).optional(),
    maxCharsPerEntry: z
      .number()
      .int()
      .min(500)
      .max(BUTLER_HISTORY_DETAIL_MAX_CHARS)
      .default(BUTLER_HISTORY_DETAIL_DEFAULT_MAX_CHARS),
    charOffset: z.number().int().min(0).default(0),
  })
  .strict();

export interface ButlerHistoryEntityRefBrief {
  readonly kind: ButlerEntityRef['kind'];
  readonly id: string;
  readonly title: string;
}

export interface ButlerHistoryOutlineItem {
  readonly seq: number;
  readonly role: 'user' | 'assistant';
  readonly status?: ButlerEntryStatus;
  readonly createdAt: number;
  readonly totalChars: number;
  readonly preview: string;
  readonly matchSnippet?: string;
  readonly entityRefs: readonly ButlerHistoryEntityRefBrief[];
}

export interface ButlerHistoryListResult {
  readonly entries: readonly ButlerHistoryOutlineItem[];
  readonly hasMore: boolean;
  readonly nextCursor?: number;
  readonly scannedCount?: number;
}

export interface ButlerHistoryDetailItem {
  readonly seq: number;
  readonly role: 'user' | 'assistant';
  readonly status?: ButlerEntryStatus;
  readonly createdAt: number;
  readonly text: string;
  readonly truncated: boolean;
  readonly totalChars: number;
  readonly charOffset?: number;
  readonly nextCharOffset?: number;
  readonly entityRefs: readonly ButlerHistoryEntityRefBrief[];
  readonly confirmations?: readonly {
    readonly id: string;
    readonly title: string;
    readonly status: ButlerConfirmationStatus;
    readonly resolvedNote?: string;
  }[];
}

export interface ButlerHistoryDetailResult {
  readonly entries: readonly ButlerHistoryDetailItem[];
}

export interface ButlerHistoryReaderDeps {
  readonly entryRepo: ButlerEntryRepo;
}

export interface ButlerHistoryReadContext {
  /** Excludes the active in-flight assistant entry while reading self history. */
  readonly excludeEntryId?: string;
}

export function extractButlerEntryText(
  entry: Pick<ButlerEntryOutlineRow, 'role' | 'userText' | 'bubbles'> | ButlerEntry,
): string {
  if (entry.role === 'user') {
    const raw = 'text' in entry ? entry.text : entry.userText;
    return (raw ?? '').trim();
  }
  return entry.bubbles
    .map((b) => b.text.trim())
    .filter((t) => t.length > 0)
    .join('\n\n');
}

export function truncateSingleLine(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1))}…`;
}

function projectEntityRefs(
  refs: readonly ButlerEntityRef[],
): readonly ButlerHistoryEntityRefBrief[] {
  return refs.map((r) => ({ kind: r.kind, id: r.id, title: r.title }));
}

function formatZodIssues(error: z.ZodError, fallbackPath = 'filter'): string {
  return error.issues
    .slice(0, 4)
    .map((issue) => `${issue.path.join('.') || fallbackPath}: ${issue.message}`)
    .join('; ');
}

function resolveHistoryTimestamp(entry: {
  readonly role: 'user' | 'assistant';
  readonly createdAt: number;
  readonly completedAt?: number | null;
}): number {
  return entry.role === 'assistant' ? (entry.completedAt ?? entry.createdAt) : entry.createdAt;
}

function buildOutlineItem(
  row: ButlerEntryOutlineRow,
  fullText: string,
  matchSnippet?: string,
): ButlerHistoryOutlineItem {
  return {
    seq: row.seq,
    role: row.role,
    ...(row.status !== null ? { status: row.status } : {}),
    createdAt: resolveHistoryTimestamp(row),
    totalChars: fullText.length,
    preview: truncateSingleLine(fullText, BUTLER_HISTORY_PREVIEW_MAX_CHARS),
    ...(matchSnippet !== undefined ? { matchSnippet } : {}),
    entityRefs: projectEntityRefs(row.entityRefs),
  };
}

export function listButlerHistory(
  deps: ButlerHistoryReaderDeps,
  args: { readonly cursor?: number | string; readonly filter?: Record<string, unknown> },
  ctx?: ButlerHistoryReadContext,
): ButlerHistoryListResult {
  const parsed = ButlerHistoryFilterSchema.safeParse(args.filter ?? {});
  if (!parsed.success) {
    throw new Error(
      `Invalid filter for izzy_query(scope="butler_history"): ${formatZodIssues(parsed.error)}. Allowed filter keys: limit, query, role.`,
    );
  }
  const filter = parsed.data;

  let resolvedCursor: number | undefined;
  if (args.cursor !== undefined) {
    const parsedCursor = PositiveIntCursorSchema.safeParse(args.cursor);
    if (!parsedCursor.success) {
      throw new Error(
        `Invalid cursor for izzy_query(scope="butler_history"): ${formatZodIssues(parsedCursor.error, 'cursor')}.`,
      );
    }
    resolvedCursor = parsedCursor.data;
  }

  if (!filter.query) {
    const result = deps.entryRepo.listOutlineRows({
      beforeSeq: resolvedCursor,
      limit: filter.limit,
      role: filter.role,
      excludeEntryId: ctx?.excludeEntryId,
    });
    const entries = [...result.rows]
      .reverse()
      .map((row) => buildOutlineItem(row, extractButlerEntryText(row)));
    return {
      entries,
      hasMore: result.hasMore,
      ...(result.hasMore && entries[0] ? { nextCursor: entries[0].seq } : {}),
    };
  }

  const parsedQuery = parseButlerSearchQuery(filter.query);
  const maxRelaxedBuffer = parsedQuery.hasExpandableTerms ? filter.limit + 1 : 0;

  let scanCursor = resolvedCursor;
  let scannedCount = 0;
  let oldestScannedSeq: number | undefined;
  let hasOlderRows = false;
  const exactMatches: ButlerHistoryOutlineItem[] = [];
  const relaxedMatches: ButlerHistoryOutlineItem[] = [];

  while (
    exactMatches.length < filter.limit &&
    scannedCount < BUTLER_HISTORY_SEARCH_MAX_SCAN_ROWS
  ) {
    const batchLimit = Math.min(
      BUTLER_HISTORY_SEARCH_BATCH_SIZE,
      BUTLER_HISTORY_SEARCH_MAX_SCAN_ROWS - scannedCount,
    );
    const batch = deps.entryRepo.listOutlineRows({
      beforeSeq: scanCursor,
      limit: batchLimit,
      role: filter.role,
      excludeEntryId: ctx?.excludeEntryId,
    });
    if (batch.rows.length === 0) {
      hasOlderRows = false;
      break;
    }

    for (let i = 0; i < batch.rows.length; i += 1) {
      const row = batch.rows[i]!;
      scannedCount += 1;
      oldestScannedSeq = row.seq;
      const fullText = extractButlerEntryText(row);
      const entityTitles = row.entityRefs.map((r) => r.title).join('\n');
      const searchableText = entityTitles ? `${fullText}\n${entityTitles}` : fullText;
      const matchKind = matchButlerSearchText(searchableText.toLowerCase(), parsedQuery);
      if (!matchKind) continue;

      if (matchKind === 'exact') {
        exactMatches.push(
          buildOutlineItem(
            row,
            fullText,
            buildButlerMatchSnippet(fullText, searchableText, parsedQuery, {
              radiusChars: BUTLER_HISTORY_SNIPPET_RADIUS_CHARS,
              previewMaxChars: BUTLER_HISTORY_PREVIEW_MAX_CHARS,
            }),
          ),
        );
        if (exactMatches.length >= filter.limit) {
          hasOlderRows = i < batch.rows.length - 1 || batch.hasMore;
          break;
        }
      } else if (relaxedMatches.length < maxRelaxedBuffer) {
        relaxedMatches.push(
          buildOutlineItem(
            row,
            fullText,
            buildButlerMatchSnippet(fullText, searchableText, parsedQuery, {
              radiusChars: BUTLER_HISTORY_SNIPPET_RADIUS_CHARS,
              previewMaxChars: BUTLER_HISTORY_PREVIEW_MAX_CHARS,
            }),
          ),
        );
      }
    }

    if (exactMatches.length >= filter.limit) break;
    hasOlderRows = batch.hasMore;
    if (!batch.hasMore) break;
    scanCursor = batch.rows[batch.rows.length - 1]!.seq;
  }

  let entries: ButlerHistoryOutlineItem[];
  let hasMore = hasOlderRows;
  let nextCursor = hasOlderRows && oldestScannedSeq !== undefined ? oldestScannedSeq : undefined;

  if (exactMatches.length >= filter.limit) {
    entries = exactMatches.reverse();
  } else if (exactMatches.length === 0) {
    const hasTruncatedRelaxed = relaxedMatches.length > filter.limit;
    const takenRelaxed = relaxedMatches.slice(0, filter.limit).reverse();
    entries = takenRelaxed;
    if (hasTruncatedRelaxed && takenRelaxed[0]) {
      hasMore = true;
      nextCursor = takenRelaxed[0].seq;
    }
  } else {
    const remainingSlots = filter.limit - exactMatches.length;
    const takenRelaxed = relaxedMatches.slice(0, remainingSlots).reverse();
    entries = [...exactMatches.reverse(), ...takenRelaxed];
  }

  return {
    entries,
    hasMore,
    ...(hasMore && nextCursor !== undefined ? { nextCursor } : {}),
    scannedCount,
  };
}

export function readButlerHistoryDetail(
  deps: ButlerHistoryReaderDeps,
  args: { readonly filter?: Record<string, unknown> },
  ctx?: ButlerHistoryReadContext,
): ButlerHistoryDetailResult {
  const parsed = ButlerHistoryDetailFilterSchema.safeParse(args.filter ?? {});
  if (!parsed.success) {
    throw new Error(
      `Invalid filter for izzy_query(scope="butler_history_detail"): ${formatZodIssues(parsed.error)}. Allowed filter keys: seqs, tailEntries, maxCharsPerEntry, charOffset.`,
    );
  }
  const filter = parsed.data;

  let rawEntries: ButlerEntry[];
  if (filter.seqs) {
    rawEntries = deps.entryRepo
      .listBySeqs(filter.seqs)
      .filter((entry) => !ctx?.excludeEntryId || entry.id !== ctx.excludeEntryId);
  } else {
    const tail = deps.entryRepo.listOutlineRows({
      limit: filter.tailEntries ?? BUTLER_HISTORY_DETAIL_DEFAULT_TAIL,
      excludeEntryId: ctx?.excludeEntryId,
    });
    rawEntries = deps.entryRepo.listBySeqs(tail.rows.map((r) => r.seq));
  }

  const entries: ButlerHistoryDetailItem[] = rawEntries.map((entry) => {
    const fullText = extractButlerEntryText(entry);
    const totalChars = fullText.length;
    const start = Math.min(filter.charOffset, totalChars);
    const end = Math.min(start + filter.maxCharsPerEntry, totalChars);
    const truncated = end < totalChars;
    const text = fullText.slice(start, end);
    const isAssistant = entry.role === 'assistant';
    return {
      seq: entry.seq,
      role: entry.role,
      ...(isAssistant ? { status: entry.status } : {}),
      createdAt: resolveHistoryTimestamp({
        role: entry.role,
        createdAt: entry.createdAt,
        completedAt: isAssistant ? entry.completedAt : null,
      }),
      text,
      truncated,
      totalChars,
      ...(start > 0 ? { charOffset: start } : {}),
      ...(truncated ? { nextCharOffset: end } : {}),
      entityRefs: isAssistant ? projectEntityRefs(entry.entityRefs) : [],
      ...(isAssistant && entry.confirmations.length > 0
        ? {
            confirmations: entry.confirmations.map((c) => ({
              id: c.id,
              title: c.title,
              status: c.status,
              ...(c.resolvedNote ? { resolvedNote: c.resolvedNote } : {}),
            })),
          }
        : {}),
    };
  });

  return { entries };
}
