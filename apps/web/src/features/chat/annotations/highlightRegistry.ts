import type { AnnotationStatus } from '@izzy/shared';
import type { AnchorRectSnapshot } from '@/store/storeTypes';

interface HighlightInstance extends Set<AbstractRange> {
  priority: number;
}

type HighlightConstructor = new (...initialRanges: AbstractRange[]) => HighlightInstance;

interface RegisteredEntry {
  readonly annotationId: string;
  readonly status: AnnotationStatus;
  readonly range: Range;
  readonly quoteLen: number;
}

function getCssHighlightRegistry(): {
  registry: Map<string, HighlightInstance>;
  Ctor: HighlightConstructor;
} | null {
  if (typeof globalThis === 'undefined') return null;
  const cssObj = (globalThis as { CSS?: { highlights?: Map<string, HighlightInstance> } }).CSS;
  const ctor = (globalThis as { Highlight?: HighlightConstructor }).Highlight;
  if (!cssObj?.highlights || !ctor) return null;
  return { registry: cssObj.highlights, Ctor: ctor };
}

class AnnotationHighlightManager {
  private readonly entriesByItemKey = new Map<string, readonly RegisteredEntry[]>();
  private activeAnnotationId: string | null = null;
  private flashRangeRef: Range | null = null;
  private mobileSelectionRangeRef: Range | null = null;
  private flashTimer: number | null = null;

  supportsCssHighlights(): boolean {
    return getCssHighlightRegistry() !== null;
  }

  setMobileSelectionRange(range: Range | null): void {
    this.mobileSelectionRangeRef = range;
    const api = getCssHighlightRegistry();
    if (!api) return;
    this.applyBucket(api, 'izzy-mobile-selection', 4, range ? [range] : []);
  }

  setItemEntries(itemKey: string, entries: readonly RegisteredEntry[]): void {
    if (entries.length === 0) {
      this.entriesByItemKey.delete(itemKey);
    } else {
      this.entriesByItemKey.set(itemKey, entries);
    }
    this.syncBuckets();
  }

  removeItem(itemKey: string): void {
    if (!this.entriesByItemKey.has(itemKey)) return;
    this.entriesByItemKey.delete(itemKey);
    this.syncBuckets();
  }

  setActiveAnnotation(annotationId: string | null): void {
    if (this.activeAnnotationId === annotationId) return;
    this.activeAnnotationId = annotationId;
    this.syncBuckets();
  }

  flashRange(range: Range, durationMs = 1200): void {
    if (this.flashTimer !== null) {
      window.clearTimeout(this.flashTimer);
      this.flashTimer = null;
    }
    this.flashRangeRef = range;
    this.syncFlashBucket();
    this.flashTimer = window.setTimeout(() => {
      this.flashTimer = null;
      this.flashRangeRef = null;
      this.syncFlashBucket();
    }, durationMs);
  }

  hitTestItem(
    itemKey: string,
    clientX: number,
    clientY: number,
  ): { readonly annotationId: string; readonly rect: AnchorRectSnapshot } | null {
    const entries = this.entriesByItemKey.get(itemKey);
    if (!entries || entries.length === 0) return null;

    let best: {
      readonly entry: RegisteredEntry;
      readonly rect: DOMRect;
    } | null = null;

    for (const entry of entries) {
      const rects = entry.range.getClientRects();
      for (const rect of Array.from(rects)) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        const pad = 2;
        if (
          clientX >= rect.left - pad &&
          clientX <= rect.right + pad &&
          clientY >= rect.top - pad &&
          clientY <= rect.bottom + pad
        ) {
          if (!best || isHigherHitPriority(entry, best.entry)) {
            best = { entry, rect: entry.range.getBoundingClientRect() };
          }
          break;
        }
      }
    }

    if (!best) return null;
    return {
      annotationId: best.entry.annotationId,
      rect: {
        top: best.rect.top,
        left: best.rect.left,
        bottom: best.rect.bottom,
        width: best.rect.width,
        height: best.rect.height,
      },
    };
  }

  private syncBuckets(): void {
    const api = getCssHighlightRegistry();
    if (!api) return;

    const submittedRanges: Range[] = [];
    const pendingRanges: Range[] = [];
    const activeRanges: Range[] = [];

    for (const entries of this.entriesByItemKey.values()) {
      for (const entry of entries) {
        if (entry.annotationId === this.activeAnnotationId) {
          activeRanges.push(entry.range);
        } else if (entry.status === 'pending') {
          pendingRanges.push(entry.range);
        } else {
          submittedRanges.push(entry.range);
        }
      }
    }

    this.applyBucket(api, 'izzy-ann-submitted', 0, submittedRanges);
    this.applyBucket(api, 'izzy-ann-pending', 1, pendingRanges);
    this.applyBucket(api, 'izzy-ann-active', 2, activeRanges);
    this.syncFlashBucket();
  }

  private syncFlashBucket(): void {
    const api = getCssHighlightRegistry();
    if (!api) return;
    this.applyBucket(api, 'izzy-ann-flash', 3, this.flashRangeRef ? [this.flashRangeRef] : []);
    this.applyBucket(
      api,
      'izzy-mobile-selection',
      4,
      this.mobileSelectionRangeRef ? [this.mobileSelectionRangeRef] : [],
    );
  }

  private applyBucket(
    api: { registry: Map<string, HighlightInstance>; Ctor: HighlightConstructor },
    key: string,
    priority: number,
    ranges: readonly Range[],
  ): void {
    if (ranges.length === 0) {
      api.registry.delete(key);
      return;
    }
    const hl = new api.Ctor(...ranges);
    hl.priority = priority;
    api.registry.set(key, hl);
  }
}

function isHigherHitPriority(candidate: RegisteredEntry, current: RegisteredEntry): boolean {
  const rank = (s: AnnotationStatus) => (s === 'pending' ? 2 : s === 'queued' ? 1 : 0);
  const cRank = rank(candidate.status);
  const curRank = rank(current.status);
  if (cRank !== curRank) return cRank > curRank;
  return candidate.quoteLen < current.quoteLen;
}

export const highlightRegistry = new AnnotationHighlightManager();
