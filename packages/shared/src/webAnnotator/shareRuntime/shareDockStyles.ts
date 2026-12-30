export const DOCK_MATCH_STATE_TOOLTIP = {
  stale_version: '页面已更新，原标注元素在当前版本未找到',
  hidden_state: '元素未在当前视图显示，可能处于弹窗或折叠等交互态中',
} as const;

export const DOCK_HISTORY_ICON_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>';

export const DOCK_EYE_OFF_ICON_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/></svg>';

export const DOCK_CSS = `
:host { all: initial; }
.root {
  --izzy-accent: #7287fd;
  --izzy-accent-strong: #5669d4;
  --izzy-accent-soft: rgba(114, 135, 253, 0.14);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
  font-size: 13px;
  color: #4c4f69;
}
.pill { position: fixed; right: 18px; bottom: 18px; z-index: 2147483646; display: inline-flex; align-items: center; gap: 4px; padding: 5px; border-radius: 999px; background: rgba(255,255,255,0.94); border: 1px solid rgba(76,79,105,0.14); box-shadow: 0 10px 28px rgba(76,79,105,0.16); backdrop-filter: blur(16px); }
.btn { appearance: none; border: 0; background: transparent; color: #5c5f77; font: inherit; font-size: 12px; font-weight: 500; height: 28px; padding: 0 10px; border-radius: 999px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; }
.btn:hover { background: rgba(76,79,105,0.08); color: #4c4f69; }
.btn.active { background: var(--izzy-accent); color: #ffffff; }
.btn.active:hover { background: var(--izzy-accent-strong); color: #ffffff; }
.btn.primary { background: var(--izzy-accent); color: #ffffff; padding: 0 12px; border-radius: 8px; }
.btn.primary:hover:not(:disabled) { background: var(--izzy-accent-strong); color: #ffffff; }
.btn.primary:disabled { opacity: 0.45; cursor: not-allowed; }
.btn.ghost { border-radius: 8px; }
.btn.danger { color: #d20f39; padding: 0 6px; height: 22px; font-size: 11px; border-radius: 6px; }
.badge { min-width: 17px; height: 17px; padding: 0 5px; border-radius: 999px; background: var(--izzy-accent-soft); color: var(--izzy-accent-strong); font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; }
.btn.active .badge { background: rgba(255,255,255,0.24); color: #ffffff; }
.popover { position: fixed; z-index: 2147483647; width: 316px; max-width: calc(100vw - 24px); background: rgba(255,255,255,0.97); border: 1px solid rgba(76,79,105,0.16); border-radius: 14px; padding: 12px; box-shadow: 0 16px 40px rgba(76,79,105,0.2); backdrop-filter: blur(18px); display: flex; flex-direction: column; gap: 8px; }
.meta { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #6c6f85; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.shot-frame { display: flex; align-items: center; justify-content: center; min-width: 0; overflow: hidden; padding: 6px; border-radius: 8px; border: 1px solid rgba(76,79,105,0.12); background: #eff1f5; }
.shot { display: block; width: auto; max-width: 100%; height: auto; max-height: 124px; margin: 0 auto; object-fit: contain; border-radius: 6px; }
.author-row { display: flex; align-items: center; gap: 8px; }
.author-dot { width: 10px; height: 10px; border-radius: 999px; background: var(--izzy-accent); flex-shrink: 0; }
.avatar { width: 18px; height: 18px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 700; color: #ffffff; flex-shrink: 0; line-height: 1; }
.input, .textarea { box-sizing: border-box; width: 100%; border: 1px solid rgba(76,79,105,0.19); border-radius: 8px; padding: 7px 9px; font: inherit; font-size: 12.5px; color: #4c4f69; background: #fff; outline: none; }
.input:focus, .textarea:focus { border-color: var(--izzy-accent); }
.textarea { min-height: 68px; max-height: 160px; resize: vertical; line-height: 1.45; }
.row { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
.err { font-size: 11.5px; color: #d20f39; }
.drawer { position: fixed; top: 16px; right: 16px; bottom: 64px; z-index: 2147483645; width: 320px; max-width: calc(100vw - 32px); display: flex; flex-direction: column; background: rgba(255,255,255,0.96); border: 1px solid rgba(76,79,105,0.14); border-radius: 16px; box-shadow: 0 18px 44px rgba(76,79,105,0.18); backdrop-filter: blur(18px); overflow: hidden; }
.dhead { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid rgba(76,79,105,0.1); font-weight: 600; font-size: 13px; color: #4c4f69; }
.dlist { flex: 1; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.card { min-width: 0; overflow: hidden; border: 1px solid rgba(76,79,105,0.12); border-left: 3px solid var(--card-accent, var(--izzy-accent)); border-radius: 10px; padding: 9px; background: #fff; display: flex; flex-direction: column; gap: 5px; cursor: pointer; }
.card:hover { border-color: var(--card-accent, var(--izzy-accent)); }
.ctop { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11.5px; color: #5c5f77; }
.cauthor-wrap { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.cauthor { font-weight: 600; color: #4c4f69; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.croute { font-family: ui-monospace, monospace; font-size: 10.5px; color: #6c6f85; background: #eff1f5; padding: 1px 5px; border-radius: 5px; max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cstate-icon { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 6px; color: #6c6f85; background: #eff1f5; flex-shrink: 0; cursor: default; outline: none; }
.cstate-icon:focus-visible { box-shadow: 0 0 0 2px rgba(114, 135, 253, 0.42); }
.cstate-icon.hidden-state { color: #9a5d07; background: rgba(223, 142, 29, 0.14); }
.cstate-tip { position: fixed; z-index: 2147483647; max-width: 240px; padding: 5px 9px; border-radius: 8px; border: 1px solid rgba(76,79,105,0.14); background: rgba(255,255,255,0.98); color: #4c4f69; font-size: 11.5px; font-weight: 500; line-height: 1.4; box-shadow: 0 10px 28px rgba(76,79,105,0.18); pointer-events: none; opacity: 0; transform: translateY(2px); transition: opacity 120ms ease, transform 120ms ease; }
.cstate-tip.open { opacity: 1; transform: translateY(0); }
.ctext { margin: 0; font-size: 12.5px; line-height: 1.45; color: #4c4f69; white-space: pre-wrap; word-break: break-word; }
.empty { text-align: center; color: #6c6f85; padding: 28px 12px; font-size: 12px; }
.notice { position: fixed; right: 18px; bottom: 64px; z-index: 2147483647; max-width: 300px; padding: 8px 12px; border-radius: 10px; background: rgba(30,30,46,0.92); color: #fff; font-size: 12px; box-shadow: 0 10px 24px rgba(17,17,27,0.24); pointer-events: none; }
.lightbox { position: fixed; inset: 0; z-index: 2147483647; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; background: rgba(17,17,27,0.72); backdrop-filter: blur(8px); }
.lightbox img { max-width: min(92vw, 960px); max-height: 78vh; object-fit: contain; border-radius: 10px; background: #fff; box-shadow: 0 18px 44px rgba(0,0,0,0.36); }
.lightbox-cap { color: rgba(255,255,255,0.92); font-size: 12.5px; max-width: 720px; text-align: center; }
.hidden { display: none !important; }
`;
