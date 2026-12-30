import type {
  AnnotatorHostCommand,
  AnnotatorPageEvent,
  CapturedRegionImage,
  CaptureRectInput,
  PagePickStackInfo,
  WebAnnotationSource,
  WebElementAnchor,
  WebElementRect,
} from '@izzy/shared';
import type { DraftWebScreenshot } from '@/store/webAnnotationStoreTypes';

export interface WebAnnotatorTransport {
  readonly supported: boolean;
  sendCommand(command: AnnotatorHostCommand): void;
  subscribe(listener: (event: AnnotatorPageEvent) => void): () => void;
  getViewportElement(): HTMLElement | null;
  readonly captureRegion?: (
    rect: CaptureRectInput,
    opts?: { readonly maxWidth?: number; readonly quality?: number },
  ) => Promise<CapturedRegionImage | null>;
  readonly captureElementSnapshot?: (opts: {
    readonly elementKey: string;
    readonly rect: WebElementRect;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly accentColor: string;
  }) => Promise<DraftWebScreenshot | undefined>;
}

export interface PendingWebAnnotationPick {
  readonly pickId: number;
  readonly source: WebAnnotationSource;
  readonly anchor: WebElementAnchor;
  readonly hostRect: WebElementRect;
  readonly pickStack?: PagePickStackInfo;
  readonly screenshot?: DraftWebScreenshot;
  readonly reusedExistingScreenshot: boolean;
}

export interface HoveredWebAnnotationPin {
  readonly elementKey: string;
  readonly hostRect: WebElementRect;
}
