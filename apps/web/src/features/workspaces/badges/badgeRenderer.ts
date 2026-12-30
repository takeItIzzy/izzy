import {
  applyBotTargetFlags,
  createInitialBotAnimState,
  resetBotPoseForVisibility,
  shouldScheduleUnreadNudge,
  stepBotAnimation,
  triggerBotGreetState,
  triggerBotUnreadNudgeState,
  type BotAnimState,
} from './badgeBotController';
import {
  createBadgeWebglRuntime,
  paintBadgeFallback2D,
  type BadgeWebglRuntime,
} from './badgeWebglRuntime';
import { BOT_UNREAD_NUDGE_INTERVAL_MS } from './botMotion';

export type BadgeKind = 'workspace' | 'tasks' | 'workflows' | 'bot';

interface BadgeController {
  readonly kind: BadgeKind;
  readonly canvas: HTMLCanvasElement;
  readonly ctx2d: CanvasRenderingContext2D | null;
  cssSize: number;
  visible: boolean;
  spinning: boolean;
  spinStartTs: number;
  spinAngle: number;
  scale: number;
  tiltX: number;
  tiltZ: number;
  botState: BotAnimState;
  contextLost: boolean;
  render: () => void;
}

const ALL_BADGE_KINDS: readonly BadgeKind[] = ['workspace', 'tasks', 'workflows', 'bot'];
const BADGE_CSS_SIZE = 74;
const MAX_BADGE_DPR = 2;
const TAU = Math.PI * 2;
const SPIN_DURATION = 580;
const SPIN_NORM = 1 - Math.pow(2, -9);

const controllers: Partial<Record<BadgeKind, BadgeController>> = {};
const contextLostListeners = new Set<(kind: BadgeKind) => void>();
const contextRestoredListeners = new Set<(kind: BadgeKind) => void>();
let sharedRuntime: BadgeWebglRuntime | null = null;
let rafId: number | null = null;
let unreadNudgeTimerId: number | null = null;
let visibilityBound = false;
let desiredBotWorking = false;
let desiredBotUnread = false;

function isReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function cancelLoop(): void {
  if (rafId !== null) {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function cancelUnreadNudgeTimer(): void {
  if (unreadNudgeTimerId !== null) {
    window.clearTimeout(unreadNudgeTimerId);
    unreadNudgeTimerId = null;
  }
}

function ensureRuntime(): BadgeWebglRuntime {
  if (sharedRuntime) return sharedRuntime;
  sharedRuntime = createBadgeWebglRuntime({
    onContextLost: handleSharedContextLost,
    onContextRestored: handleSharedContextRestored,
  });
  return sharedRuntime;
}

function paintBadge2D(ctrl: BadgeController): void {
  if (!ctrl.ctx2d) return;
  paintBadgeFallback2D(ctrl.kind, ctrl.ctx2d, ctrl.canvas.width, {
    scale: ctrl.scale,
    spinAngle: ctrl.spinAngle,
    botPose: ctrl.botState.pose,
  });
}

function syncUnreadNudgeTimer(): void {
  if (typeof window === 'undefined') return;
  const ctrl = controllers.bot;
  if (
    !ctrl ||
    !ctrl.visible ||
    ctrl.contextLost ||
    document.hidden ||
    isReducedMotion() ||
    !shouldScheduleUnreadNudge(ctrl.botState)
  ) {
    cancelUnreadNudgeTimer();
    return;
  }
  if (unreadNudgeTimerId !== null) return;
  unreadNudgeTimerId = window.setTimeout(() => {
    unreadNudgeTimerId = null;
    const botCtrl = controllers.bot;
    if (
      !botCtrl ||
      !botCtrl.visible ||
      botCtrl.contextLost ||
      document.hidden ||
      isReducedMotion()
    ) {
      return;
    }
    if (triggerBotUnreadNudgeState(botCtrl.botState, performance.now())) {
      ensureLoop();
    }
  }, BOT_UNREAD_NUDGE_INTERVAL_MS);
}

function ensureLoop(): void {
  if (rafId === null && typeof window !== 'undefined' && !document.hidden) {
    rafId = window.requestAnimationFrame(stepAnimations);
  }
}

function resetControllerPose(ctrl: BadgeController): void {
  ctrl.spinning = false;
  ctrl.spinAngle = 0;
  ctrl.scale = 1;
  ctrl.tiltX = 0;
  ctrl.tiltZ = 0;
  if (ctrl.kind === 'bot') {
    resetBotPoseForVisibility(ctrl.botState);
  }
  if (!ctrl.contextLost) {
    ctrl.render();
  }
}

function handleSharedContextLost(): void {
  cancelLoop();
  cancelUnreadNudgeTimer();
  for (const kind of ALL_BADGE_KINDS) {
    const ctrl = controllers[kind];
    if (!ctrl) continue;
    ctrl.contextLost = true;
    resetControllerPose(ctrl);
    paintBadge2D(ctrl);
  }
  for (const kind of ALL_BADGE_KINDS) {
    for (const listener of contextLostListeners) {
      listener(kind);
    }
  }
}

function handleSharedContextRestored(): void {
  for (const kind of ALL_BADGE_KINDS) {
    const ctrl = controllers[kind];
    if (!ctrl) continue;
    ctrl.contextLost = false;
    ctrl.render();
  }
  const botCtrl = controllers.bot;
  if (botCtrl && botCtrl.visible && !document.hidden) {
    if (botCtrl.botState.mode === 'working' && !isReducedMotion()) {
      ensureLoop();
    } else {
      syncUnreadNudgeTimer();
    }
  }
  for (const kind of ALL_BADGE_KINDS) {
    for (const listener of contextRestoredListeners) {
      listener(kind);
    }
  }
}

function ensureVisibilityListener(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', handleDocumentVisibilityChange);
}

function handleDocumentVisibilityChange(): void {
  if (document.hidden) {
    cancelLoop();
    cancelUnreadNudgeTimer();
    for (const kind of ALL_BADGE_KINDS) {
      const ctrl = controllers[kind];
      if (!ctrl) continue;
      if (kind === 'bot') {
        if (
          ctrl.botState.mode === 'greet' ||
          ctrl.botState.mode === 'settling' ||
          ctrl.botState.mode === 'unread_alert' ||
          ctrl.botState.mode === 'unread_nudge' ||
          ctrl.botState.mode === 'unread_clear'
        ) {
          resetControllerPose(ctrl);
        }
      } else if (ctrl.spinning) {
        resetControllerPose(ctrl);
      }
    }
    return;
  }
  const botCtrl = controllers.bot;
  if (
    botCtrl &&
    botCtrl.visible &&
    botCtrl.botState.mode === 'working' &&
    !botCtrl.contextLost &&
    !isReducedMotion()
  ) {
    ensureLoop();
  } else {
    syncUnreadNudgeTimer();
  }
}

function createBadgeController(kind: BadgeKind, cssSize: number): BadgeController {
  const runtime = ensureRuntime();
  const canvas = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_BADGE_DPR);
  const pxSize = Math.round(cssSize * dpr);
  canvas.width = pxSize;
  canvas.height = pxSize;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx2d = canvas.getContext('2d');

  const ctrl: BadgeController = {
    kind,
    canvas,
    ctx2d,
    cssSize,
    visible: true,
    spinning: false,
    spinStartTs: 0,
    spinAngle: 0,
    scale: 1,
    tiltX: 0,
    tiltZ: 0,
    botState: createInitialBotAnimState(
      kind === 'bot' ? desiredBotWorking : false,
      kind === 'bot' ? desiredBotUnread : false,
    ),
    contextLost: runtime.isContextLost(),
    render: () => {},
  };

  ctrl.render = () => {
    if (!ctrl.ctx2d) return;
    if (
      !ctrl.contextLost &&
      runtime.renderTo2D(ctrl.kind, ctrl.ctx2d, ctrl.canvas.width, {
        spinAngle: ctrl.spinAngle,
        tiltX: ctrl.tiltX,
        tiltZ: ctrl.tiltZ,
        scale: ctrl.scale,
        botPose: ctrl.botState.pose,
      })
    ) {
      return;
    }
    paintBadge2D(ctrl);
  };

  ctrl.render();
  return ctrl;
}

function getBadgeController(kind: BadgeKind, cssSize?: number): BadgeController {
  const existing = controllers[kind];
  if (existing) {
    if (cssSize !== undefined && !existing.contextLost && existing.cssSize !== cssSize) {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_BADGE_DPR);
      const pxSize = Math.round(cssSize * dpr);
      existing.cssSize = cssSize;
      existing.canvas.width = pxSize;
      existing.canvas.height = pxSize;
      existing.render();
    }
    return existing;
  }
  const created = createBadgeController(kind, cssSize ?? BADGE_CSS_SIZE);
  controllers[kind] = created;
  if (kind === 'bot') {
    if (desiredBotWorking && !isReducedMotion() && !document.hidden) {
      created.botState.startTs = performance.now();
      ensureLoop();
    } else {
      syncUnreadNudgeTimer();
    }
  }
  return created;
}

function stepAnimations(ts: number): void {
  if (document.hidden) {
    cancelLoop();
    return;
  }
  const reduced = isReducedMotion();
  let anyActive = false;

  for (const kind of ALL_BADGE_KINDS) {
    const ctrl = controllers[kind];
    if (!ctrl || ctrl.contextLost || !ctrl.visible) continue;

    if (kind === 'bot') {
      const bs = ctrl.botState;
      if (bs.mode === 'idle' || bs.mode === 'unread_rest') continue;
      const more = stepBotAnimation(bs, ts, reduced);
      ctrl.render();
      if (more) {
        anyActive = true;
      } else {
        syncUnreadNudgeTimer();
      }
      continue;
    }

    if (!ctrl.spinning) continue;
    if (reduced) {
      resetControllerPose(ctrl);
      continue;
    }

    const p = Math.min(1, Math.max(0, (ts - ctrl.spinStartTs) / SPIN_DURATION));
    if (p >= 1) {
      resetControllerPose(ctrl);
    } else {
      const eased = (1 - Math.pow(2, -9 * p)) / SPIN_NORM;
      ctrl.spinAngle = eased * TAU;
      ctrl.tiltX = Math.sin(eased * TAU) * 0.12 * (1 - p);
      ctrl.tiltZ = (1 - Math.cos(eased * TAU)) * 0.08 * (1 - p);
      ctrl.scale = 1 + Math.sin(Math.PI * Math.pow(p, 0.7)) * 0.1;
      ctrl.render();
      anyActive = true;
    }
  }

  if (anyActive) {
    rafId = window.requestAnimationFrame(stepAnimations);
  } else {
    rafId = null;
  }
}

function syncBotFlags(): void {
  if (typeof window === 'undefined') return;
  const ctrl = controllers.bot;
  if (!ctrl || ctrl.contextLost) return;
  const res = applyBotTargetFlags(ctrl.botState, desiredBotWorking, desiredBotUnread, {
    now: performance.now(),
    reduced: isReducedMotion(),
    hidden: document.hidden,
  });
  if (res.needsRender) ctrl.render();
  if (res.needsLoop && ctrl.visible) ensureLoop();
  syncUnreadNudgeTimer();
}

export function onBadgeContextLost(listener: (kind: BadgeKind) => void): () => void {
  contextLostListeners.add(listener);
  return () => {
    contextLostListeners.delete(listener);
  };
}

export function onBadgeContextRestored(listener: (kind: BadgeKind) => void): () => void {
  contextRestoredListeners.add(listener);
  return () => {
    contextRestoredListeners.delete(listener);
  };
}

export function isBadgeContextLost(kind: BadgeKind): boolean {
  return Boolean(controllers[kind]?.contextLost || sharedRuntime?.isContextLost());
}

export function attachBadgeCanvas(
  kind: BadgeKind,
  slot: HTMLElement,
  options?: { readonly cssSize?: number },
): boolean {
  if (typeof document === 'undefined') return false;
  ensureVisibilityListener();
  const ctrl = getBadgeController(kind, options?.cssSize ?? BADGE_CSS_SIZE);
  if (ctrl.contextLost) return false;
  ctrl.visible = true;
  if (ctrl.canvas.parentElement !== slot) {
    slot.appendChild(ctrl.canvas);
  }
  return true;
}

export function detachBadgeCanvas(kind: BadgeKind, slot: HTMLElement): void {
  const ctrl = controllers[kind];
  if (ctrl && ctrl.canvas.parentElement === slot) {
    slot.removeChild(ctrl.canvas);
  }
}

export function setBadgeVisible(kind: BadgeKind, visible: boolean): void {
  const ctrl = controllers[kind];
  if (!ctrl || ctrl.visible === visible) return;
  ctrl.visible = visible;
  if (visible) {
    if (!ctrl.contextLost) {
      ctrl.render();
    }
    if (kind === 'bot' && !ctrl.contextLost && !document.hidden) {
      if (ctrl.botState.mode !== 'idle' && ctrl.botState.mode !== 'unread_rest') {
        ensureLoop();
      } else {
        syncUnreadNudgeTimer();
      }
    } else if (ctrl.spinning && !ctrl.contextLost && !document.hidden) {
      ensureLoop();
    }
  } else if (kind === 'bot') {
    cancelUnreadNudgeTimer();
  }
}

export function triggerBadgeSpin(kind: BadgeKind): void {
  if (typeof window === 'undefined' || document.hidden) return;
  const ctrl = getBadgeController(kind);
  if (ctrl.contextLost || !ctrl.visible || isReducedMotion()) return;
  const now = performance.now();

  if (kind === 'bot') {
    if (triggerBotGreetState(ctrl.botState, now)) {
      cancelUnreadNudgeTimer();
      ensureLoop();
    }
    return;
  }

  if (ctrl.spinning && now - ctrl.spinStartTs < SPIN_DURATION * 0.85) return;
  ctrl.spinning = true;
  ctrl.spinStartTs = now;
  ensureLoop();
}

export function setBotBadgeWorking(working: boolean): void {
  desiredBotWorking = working;
  syncBotFlags();
}

export function setBotBadgeUnread(unread: boolean): void {
  desiredBotUnread = unread;
  syncBotFlags();
}

export function resetBadgeRendererForTests(): void {
  cancelLoop();
  cancelUnreadNudgeTimer();
  if (visibilityBound && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleDocumentVisibilityChange);
    visibilityBound = false;
  }
  for (const kind of ALL_BADGE_KINDS) {
    delete controllers[kind];
  }
  sharedRuntime?.dispose();
  sharedRuntime = null;
  contextLostListeners.clear();
  contextRestoredListeners.clear();
  desiredBotWorking = false;
  desiredBotUnread = false;
}
