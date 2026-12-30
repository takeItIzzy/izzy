import type { WebElementAnchor, WebElementRect } from '../domain/webAnnotation';

export interface PagePinDescriptor {
  readonly elementKey: string;
  readonly selector: string;
  readonly count: number;
  readonly pinAnchorRatio: { readonly rx: number; readonly ry: number };
  readonly badgeNumber?: number;
  readonly variant?: 'draft' | 'external';
  readonly label?: string;
  readonly color?: string;
  readonly expectedTagName?: string;
  readonly expectedTextExcerpt?: string;
}

export interface PageThemeColors {
  readonly accent: string;
  readonly accentForeground: string;
  readonly accentSoft: string;
}

export interface PagePickStackCandidate {
  readonly index: number;
  readonly tagName: string;
  readonly label: string;
}

export interface PagePickStackInfo {
  readonly index: number;
  readonly total: number;
  readonly items: readonly PagePickStackCandidate[];
}

/** Host -> injected page annotator runtime command. */
export type AnnotatorHostCommand =
  | { readonly type: 'set_mode'; readonly enabled: boolean }
  | { readonly type: 'sync_pins'; readonly pins: readonly PagePinDescriptor[] }
  | { readonly type: 'set_locked'; readonly elementKey: string | null }
  | { readonly type: 'step_pick_layer'; readonly delta: 1 | -1 }
  | { readonly type: 'select_pick_layer'; readonly index: number }
  | {
      readonly type: 'focus_pin';
      readonly elementKey: string;
      readonly selector?: string;
      readonly expectedTagName?: string;
      readonly expectedTextExcerpt?: string;
    }
  | { readonly type: 'set_theme'; readonly colors: PageThemeColors }
  | { readonly type: 'prepare_capture'; readonly elementKey: string }
  | { readonly type: 'finish_capture' }
  | {
      readonly type: 'capture_in_page';
      readonly requestId: string;
      readonly elementKey: string;
      readonly rect: WebElementRect;
      readonly viewport: { readonly width: number; readonly height: number };
      readonly accentColor: string;
      readonly helperUrl: string;
    }
  | { readonly type: 'destroy' };

/** Injected page annotator runtime -> host event. */
export type AnnotatorPageEvent =
  | { readonly type: 'ready'; readonly url: string; readonly title: string }
  | {
      readonly type: 'element_picked';
      readonly anchor: WebElementAnchor;
      readonly url: string;
      readonly title: string;
      readonly pickStack?: PagePickStackInfo;
      readonly isLayerStep?: boolean;
    }
  | { readonly type: 'location_changed'; readonly url: string; readonly title: string }
  | {
      readonly type: 'in_page_capture_result';
      readonly requestId: string;
      readonly mimeType?: string;
      readonly dataBase64?: string;
      readonly width?: number;
      readonly height?: number;
    }
  | {
      readonly type: 'pin_hover_enter';
      readonly elementKey: string;
      readonly pinRect: WebElementRect;
    }
  | { readonly type: 'pin_hover_leave'; readonly elementKey: string }
  | { readonly type: 'pin_clicked'; readonly elementKey: string; readonly pinRect: WebElementRect }
  | { readonly type: 'pins_match_state'; readonly matchedElementKeys: readonly string[] }
  | { readonly type: 'escape_pressed' }
  | { readonly type: 'capture_ready'; readonly elementKey: string; readonly rect: WebElementRect }
  | { readonly type: 'scroll_or_resize' };
