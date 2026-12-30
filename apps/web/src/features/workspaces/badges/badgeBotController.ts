import {
  BOT_GREET_DURATION_MS,
  BOT_TRANSITION_DURATION_MS,
  evaluateBotGreetPose,
  evaluateBotSettlePose,
  evaluateBotUnreadAlertPose,
  evaluateBotUnreadNudgePose,
  evaluateBotWorkingPose,
  lerpBotPose,
  NEUTRAL_BOT_POSE,
  UNREAD_REST_BOT_POSE,
  type BotPose,
} from './botMotion';

export type BotAnimMode =
  | 'idle'
  | 'greet'
  | 'working'
  | 'settling'
  | 'unread_alert'
  | 'unread_nudge'
  | 'unread_clear'
  | 'unread_rest';

export interface BotAnimState {
  mode: BotAnimMode;
  startTs: number;
  pose: BotPose;
  blendFrom: BotPose | null;
  blendStartTs: number;
  working: boolean;
  unread: boolean;
}

function applyBlend(bs: BotAnimState, target: BotPose, ts: number): BotPose {
  if (!bs.blendFrom) return target;
  const elapsed = ts - bs.blendStartTs;
  if (elapsed >= BOT_TRANSITION_DURATION_MS) {
    bs.blendFrom = null;
    return target;
  }
  const p = Math.max(0, Math.min(1, elapsed / BOT_TRANSITION_DURATION_MS));
  const eased = p * p * (3 - 2 * p);
  return lerpBotPose(bs.blendFrom, target, eased);
}

export function createInitialBotAnimState(working = false, unread = false): BotAnimState {
  if (working) {
    return {
      mode: 'working',
      startTs: 0,
      pose: NEUTRAL_BOT_POSE,
      blendFrom: null,
      blendStartTs: 0,
      working: true,
      unread,
    };
  }
  if (unread) {
    return {
      mode: 'unread_rest',
      startTs: 0,
      pose: UNREAD_REST_BOT_POSE,
      blendFrom: null,
      blendStartTs: 0,
      working: false,
      unread,
    };
  }
  return {
    mode: 'idle',
    startTs: 0,
    pose: NEUTRAL_BOT_POSE,
    blendFrom: null,
    blendStartTs: 0,
    working: false,
    unread: false,
  };
}

export interface BotWebGLUniforms {
  readonly aPos: number;
  readonly uHeadYaw: WebGLUniformLocation | null;
  readonly uHeadPitch: WebGLUniformLocation | null;
  readonly uHeadRoll: WebGLUniformLocation | null;
  readonly uBobY: WebGLUniformLocation | null;
  readonly uScaleX: WebGLUniformLocation | null;
  readonly uScaleY: WebGLUniformLocation | null;
  readonly uLookX: WebGLUniformLocation | null;
  readonly uLookY: WebGLUniformLocation | null;
  readonly uBlink: WebGLUniformLocation | null;
  readonly uGlowPulse: WebGLUniformLocation | null;
  readonly uSmile: WebGLUniformLocation | null;
  readonly uUnreadTint: WebGLUniformLocation | null;
  readonly uPxSize: WebGLUniformLocation | null;
}

export function getBotWebGLUniforms(
  gl: WebGLRenderingContext,
  prog: WebGLProgram,
): BotWebGLUniforms {
  return {
    aPos: gl.getAttribLocation(prog, 'aPos'),
    uHeadYaw: gl.getUniformLocation(prog, 'uHeadYaw'),
    uHeadPitch: gl.getUniformLocation(prog, 'uHeadPitch'),
    uHeadRoll: gl.getUniformLocation(prog, 'uHeadRoll'),
    uBobY: gl.getUniformLocation(prog, 'uBobY'),
    uScaleX: gl.getUniformLocation(prog, 'uScaleX'),
    uScaleY: gl.getUniformLocation(prog, 'uScaleY'),
    uLookX: gl.getUniformLocation(prog, 'uLookX'),
    uLookY: gl.getUniformLocation(prog, 'uLookY'),
    uBlink: gl.getUniformLocation(prog, 'uBlink'),
    uGlowPulse: gl.getUniformLocation(prog, 'uGlowPulse'),
    uSmile: gl.getUniformLocation(prog, 'uSmile'),
    uUnreadTint: gl.getUniformLocation(prog, 'uUnreadTint'),
    uPxSize: gl.getUniformLocation(prog, 'uPxSize'),
  };
}

export function drawBotWebGL(
  gl: WebGLRenderingContext,
  prog: WebGLProgram,
  uniforms: BotWebGLUniforms,
  buf: WebGLBuffer | null,
  pxSize: number,
  pose: BotPose,
): void {
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.enableVertexAttribArray(uniforms.aPos);
  gl.vertexAttribPointer(uniforms.aPos, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1f(uniforms.uHeadYaw, pose.headYaw);
  gl.uniform1f(uniforms.uHeadPitch, pose.headPitch);
  gl.uniform1f(uniforms.uHeadRoll, pose.headRoll);
  gl.uniform1f(uniforms.uBobY, pose.bobY);
  gl.uniform1f(uniforms.uScaleX, pose.scaleX);
  gl.uniform1f(uniforms.uScaleY, pose.scaleY);
  gl.uniform1f(uniforms.uLookX, pose.lookX);
  gl.uniform1f(uniforms.uLookY, pose.lookY);
  gl.uniform1f(uniforms.uBlink, pose.blink);
  gl.uniform1f(uniforms.uGlowPulse, pose.glowPulse);
  gl.uniform1f(uniforms.uSmile, pose.smile);
  gl.uniform1f(uniforms.uUnreadTint, pose.unreadTint);
  gl.uniform1f(uniforms.uPxSize, pxSize);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}

export function resetBotPoseForVisibility(bs: BotAnimState): void {
  bs.blendFrom = null;
  bs.blendStartTs = 0;
  if (bs.working) {
    bs.mode = 'working';
    bs.pose = NEUTRAL_BOT_POSE;
    return;
  }
  if (bs.unread) {
    bs.mode = 'unread_rest';
    bs.pose = UNREAD_REST_BOT_POSE;
    return;
  }
  bs.mode = 'idle';
  bs.pose = NEUTRAL_BOT_POSE;
}

export function shouldScheduleUnreadNudge(bs: BotAnimState): boolean {
  return bs.unread && !bs.working && bs.mode === 'unread_rest';
}

export function triggerBotUnreadNudgeState(bs: BotAnimState, now: number): boolean {
  if (!shouldScheduleUnreadNudge(bs)) return false;
  bs.mode = 'unread_nudge';
  bs.startTs = now;
  return true;
}

export function triggerBotGreetState(bs: BotAnimState, now: number): boolean {
  if (bs.working || bs.mode === 'working') return false;
  if (bs.mode === 'greet' && now - bs.startTs < BOT_GREET_DURATION_MS * 0.7) {
    return false;
  }
  bs.mode = 'greet';
  bs.startTs = now;
  return true;
}

/**
 * Transitions bot anim state when working/unread flags change.
 * Returns whether RAF loop should start or an immediate static render is needed.
 */
export function applyBotTargetFlags(
  bs: BotAnimState,
  working: boolean,
  unread: boolean,
  opts: { readonly now: number; readonly reduced: boolean; readonly hidden: boolean },
): { readonly needsLoop: boolean; readonly needsRender: boolean } {
  const prevWorking = bs.working;
  const prevUnread = bs.unread;
  bs.working = working;
  bs.unread = unread;

  if (working) {
    if (bs.mode === 'working' && prevWorking) return { needsLoop: false, needsRender: false };
    bs.mode = 'working';
    bs.startTs = opts.now;
    if (opts.reduced) {
      bs.blendFrom = null;
      bs.pose = { ...NEUTRAL_BOT_POSE, glowPulse: 0.65 };
      return { needsLoop: false, needsRender: true };
    }
    bs.blendFrom = { ...bs.pose };
    bs.blendStartTs = opts.now;
    return { needsLoop: !opts.hidden, needsRender: false };
  }

  if (unread) {
    if (
      !prevWorking &&
      prevUnread &&
      (bs.mode === 'unread_rest' ||
        bs.mode === 'unread_alert' ||
        bs.mode === 'unread_nudge' ||
        bs.mode === 'greet')
    ) {
      return { needsLoop: false, needsRender: false };
    }
    if (opts.reduced || opts.hidden) {
      bs.blendFrom = null;
      bs.mode = 'unread_rest';
      bs.pose = UNREAD_REST_BOT_POSE;
      return { needsLoop: false, needsRender: true };
    }
    bs.blendFrom = { ...bs.pose };
    bs.blendStartTs = opts.now;
    bs.mode = 'unread_alert';
    bs.startTs = opts.now;
    return { needsLoop: true, needsRender: false };
  }

  if (prevWorking && bs.mode === 'working') {
    if (opts.reduced || opts.hidden) {
      bs.blendFrom = null;
      bs.mode = 'idle';
      bs.pose = NEUTRAL_BOT_POSE;
      return { needsLoop: false, needsRender: true };
    }
    bs.blendFrom = { ...bs.pose };
    bs.blendStartTs = opts.now;
    bs.mode = 'settling';
    bs.startTs = opts.now;
    return { needsLoop: true, needsRender: false };
  }

  if (
    prevUnread ||
    bs.mode === 'unread_rest' ||
    bs.mode === 'unread_alert' ||
    bs.mode === 'unread_nudge'
  ) {
    if (opts.reduced || opts.hidden) {
      bs.blendFrom = null;
      bs.mode = 'idle';
      bs.pose = NEUTRAL_BOT_POSE;
      return { needsLoop: false, needsRender: true };
    }
    bs.blendFrom = { ...bs.pose };
    bs.blendStartTs = opts.now;
    if (prevUnread && bs.mode === 'greet') {
      return { needsLoop: true, needsRender: false };
    }
    bs.mode = 'unread_clear';
    bs.startTs = opts.now;
    return { needsLoop: true, needsRender: false };
  }

  return { needsLoop: false, needsRender: false };
}

/** Advances one animation frame for the bot badge. Returns true when more frames are needed. */
export function stepBotAnimation(bs: BotAnimState, ts: number, reduced: boolean): boolean {
  if (bs.mode === 'idle' || bs.mode === 'unread_rest') return false;

  if (reduced) {
    bs.blendFrom = null;
    if (bs.working) {
      bs.mode = 'working';
      bs.pose = { ...NEUTRAL_BOT_POSE, glowPulse: 0.65 };
    } else if (bs.unread) {
      bs.mode = 'unread_rest';
      bs.pose = UNREAD_REST_BOT_POSE;
    } else {
      bs.mode = 'idle';
      bs.pose = NEUTRAL_BOT_POSE;
    }
    return false;
  }

  if (bs.mode === 'unread_clear') {
    const elapsed = ts - bs.blendStartTs;
    if (!bs.blendFrom || elapsed >= BOT_TRANSITION_DURATION_MS) {
      bs.blendFrom = null;
      bs.pose = NEUTRAL_BOT_POSE;
      bs.mode = 'idle';
      return false;
    }
    const p = Math.max(0, Math.min(1, elapsed / BOT_TRANSITION_DURATION_MS));
    const eased = 1 - Math.pow(1 - p, 3);
    bs.pose = lerpBotPose(bs.blendFrom, NEUTRAL_BOT_POSE, eased);
    return true;
  }

  const elapsed = ts - bs.startTs;
  if (bs.mode === 'greet') {
    const res = evaluateBotGreetPose(elapsed, bs.unread);
    bs.pose = applyBlend(bs, res.pose, ts);
    if (res.done && !bs.blendFrom) {
      bs.mode = bs.unread ? 'unread_rest' : 'idle';
      return false;
    }
    return true;
  }

  if (bs.mode === 'working') {
    bs.pose = applyBlend(bs, evaluateBotWorkingPose(elapsed), ts);
    return true;
  }

  if (bs.mode === 'unread_alert') {
    const res = evaluateBotUnreadAlertPose(elapsed);
    bs.pose = applyBlend(bs, res.pose, ts);
    if (res.done && !bs.blendFrom) {
      bs.mode = 'unread_rest';
      return false;
    }
    return true;
  }

  if (bs.mode === 'unread_nudge') {
    const res = evaluateBotUnreadNudgePose(elapsed);
    bs.pose = applyBlend(bs, res.pose, ts);
    if (res.done && !bs.blendFrom) {
      bs.mode = 'unread_rest';
      return false;
    }
    return true;
  }

  const res = evaluateBotSettlePose(elapsed);
  bs.pose = applyBlend(bs, res.pose, ts);
  if (res.done && !bs.blendFrom) {
    bs.mode = 'idle';
    return false;
  }
  return true;
}
