export const SHARED_CSS = `
:root {
  color-scheme: light dark;
  --shell-bg: #c7cfe0;
  --shell-glow-1: #ffffff;
  --shell-glow-2: rgba(255, 255, 255, 0.96);
  --shell-glow-3: rgba(255, 255, 255, 0.56);
  --shell-glow-4: rgba(255, 255, 255, 0.14);
  --shell-shade: rgba(76, 79, 105, 0.22);
  --card-bg: rgba(255, 255, 255, 0.92);
  --card-border: rgba(76, 79, 105, 0.12);
  --card-shadow: 0 18px 44px -10px rgba(76, 79, 105, 0.18), 0 4px 14px -3px rgba(76, 79, 105, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.85);
  --veil-1: rgba(255, 255, 255, 0.08);
  --veil-2: rgba(255, 255, 255, 0);
  --veil-3: rgba(255, 255, 255, 0.04);
  --rim-1: rgba(255, 255, 255, 0.62);
  --rim-2: rgba(255, 255, 255, 0.14);
  --fg: #4c4f69;
  --muted: #6c6f85;
  --accent: #7287fd;
  --input-bg: rgba(255, 255, 255, 0.78);
  --input-border: rgba(76, 79, 105, 0.18);
  --input-hover: rgba(76, 79, 105, 0.3);
  --input-shadow: 0 1px 2px rgba(76, 79, 105, 0.05), 0 3px 8px -3px rgba(76, 79, 105, 0.07);
  --hover-bg: rgba(76, 79, 105, 0.08);
  --danger: #d20f39;
  --danger-border: rgba(210, 15, 57, 0.55);
  --aura-neutral-1: rgba(85, 124, 248, 0.24);
  --aura-neutral-2: rgba(139, 133, 252, 0.18);
  --aura-warning-1: rgba(230, 142, 40, 0.26);
  --aura-warning-2: rgba(247, 200, 118, 0.18);
  --aura-error-1: rgba(230, 80, 114, 0.24);
  --aura-error-2: rgba(247, 154, 164, 0.18);
  --cta-bg: linear-gradient(145deg, #7488ff 0%, #586be6 100%);
  --cta-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.42), inset 0 0 0 1px rgba(86, 105, 212, 0.22), 0 1px 3px rgba(86, 105, 212, 0.16), 0 5px 14px -4px rgba(95, 116, 242, 0.3);
}
@media (prefers-color-scheme: dark) {
  :root {
    --shell-bg: #181825;
    --shell-glow-1: rgba(205, 214, 244, 0.25);
    --shell-glow-2: rgba(205, 214, 244, 0.18);
    --shell-glow-3: rgba(205, 214, 244, 0.085);
    --shell-glow-4: rgba(205, 214, 244, 0.02);
    --shell-shade: rgba(0, 0, 0, 0.48);
    --card-bg: rgba(30, 30, 46, 0.9);
    --card-border: rgba(205, 214, 244, 0.11);
    --card-shadow: 0 20px 48px -10px rgba(0, 0, 0, 0.52), 0 6px 14px -4px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    --veil-1: rgba(44, 46, 72, 0.22);
    --veil-2: rgba(24, 26, 42, 0.1);
    --veil-3: rgba(18, 20, 34, 0.26);
    --rim-1: rgba(255, 255, 255, 0.1);
    --rim-2: rgba(255, 255, 255, 0.02);
    --fg: #cdd6f4;
    --muted: #9399b2;
    --accent: #b4befe;
    --input-bg: rgba(24, 24, 37, 0.72);
    --input-border: rgba(205, 214, 244, 0.18);
    --input-hover: rgba(205, 214, 244, 0.28);
    --input-shadow: 0 1px 2px rgba(0, 0, 0, 0.24);
    --hover-bg: rgba(205, 214, 244, 0.1);
    --danger: #f38ba8;
    --danger-border: rgba(243, 139, 168, 0.6);
    --aura-neutral-1: rgba(114, 135, 253, 0.28);
    --aura-neutral-2: rgba(146, 116, 255, 0.2);
    --aura-warning-1: rgba(249, 226, 175, 0.2);
    --aura-warning-2: rgba(201, 130, 38, 0.22);
    --aura-error-1: rgba(243, 139, 168, 0.24);
    --aura-error-2: rgba(207, 58, 94, 0.2);
  }
}
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body {
  min-height: 100dvh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Noto Sans SC", sans-serif;
  color: var(--fg);
  background-color: var(--shell-bg);
  background-image:
    radial-gradient(ellipse 78% 88% at 0% -2%, var(--shell-glow-1) 0%, var(--shell-glow-2) 28%, var(--shell-glow-3) 54%, var(--shell-glow-4) 74%, transparent 92%),
    linear-gradient(135deg, transparent 22%, var(--shell-shade) 100%);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
.card {
  position: relative;
  width: 100%;
  max-width: 388px;
  overflow: hidden;
  border-radius: 28px;
  border: 1px solid var(--card-border);
  background: var(--card-bg);
  box-shadow: var(--card-shadow);
  backdrop-filter: blur(24px);
  -webkit-backdrop-filter: blur(24px);
}
.aura {
  position: absolute;
  inset: -24px -16px auto -16px;
  height: 196px;
  pointer-events: none;
  filter: blur(28px);
  opacity: 0.9;
  background:
    radial-gradient(ellipse 56% 62% at 28% 12%, var(--aura-c1) 0%, transparent 72%),
    radial-gradient(ellipse 54% 60% at 76% 18%, var(--aura-c2) 0%, transparent 74%);
  animation: izzy-breathe 6s ease-in-out infinite alternate;
}
.tone-neutral { --aura-c1: var(--aura-neutral-1); --aura-c2: var(--aura-neutral-2); }
.tone-warning { --aura-c1: var(--aura-warning-1); --aura-c2: var(--aura-warning-2); }
.tone-error { --aura-c1: var(--aura-error-1); --aura-c2: var(--aura-error-2); }
.veil {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(155deg, var(--veil-1) 0%, var(--veil-2) 48%, var(--veil-3) 100%);
}
.rim {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(135deg, var(--rim-1) 0%, var(--rim-2) 22%, transparent 48%);
}
.inner {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20px;
  padding: 30px 24px 26px;
}
.head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  max-width: 100%;
}
.crest {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 13px;
  box-shadow: var(--cta-shadow);
}
.crest-svg { display: block; border-radius: 12px; }
h1 {
  margin: 0;
  max-width: 100%;
  font-size: 18px;
  line-height: 1.35;
  font-weight: 600;
  letter-spacing: -0.025em;
  overflow-wrap: anywhere;
}
.sub, .desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--muted);
}
.form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field-row {
  position: relative;
  width: 100%;
  display: flex;
  align-items: center;
}
.input {
  width: 100%;
  min-height: 46px;
  border: 1px solid var(--input-border);
  border-radius: 12px;
  background: var(--input-bg);
  box-shadow: var(--input-shadow);
  padding: 0 44px 0 14px;
  font-family: "SF Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: max(1rem, 1em);
  letter-spacing: 0.08em;
  color: var(--fg);
  outline: none;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.input::placeholder {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Noto Sans SC", sans-serif;
  letter-spacing: normal;
  color: var(--muted);
  opacity: 0.85;
}
.input:hover { border-color: var(--input-hover); }
.input:focus-visible {
  border-color: var(--accent);
  box-shadow: var(--input-shadow), 0 0 0 3px color-mix(in srgb, #7287fd 20%, transparent);
}
.input[aria-invalid="true"] { border-color: var(--danger-border); }
.eye-btn {
  position: absolute;
  right: 8px;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.eye-btn:hover { background: var(--hover-bg); color: var(--fg); }
.eye-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.eye-btn .eye-off { display: none; }
.eye-btn[aria-pressed="true"] .eye-open { display: none; }
.eye-btn[aria-pressed="true"] .eye-off { display: block; }
.err {
  margin: -4px 0 0;
  font-size: 12px;
  text-align: center;
  color: var(--danger);
}
.err[hidden] { display: none; }
.cta {
  width: 100%;
  min-height: 44px;
  border: 0;
  border-radius: 12px;
  background: var(--cta-bg);
  color: #ffffff;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.01em;
  box-shadow: var(--cta-shadow);
  cursor: pointer;
  transition: opacity 150ms ease, transform 120ms ease;
}
.cta:hover:not(:disabled) { opacity: 0.94; }
.cta:active:not(:disabled) { transform: translateY(1px); }
.cta:disabled { opacity: 0.72; cursor: wait; }
.cta:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.sr-only {
  position: absolute;
  clip-path: inset(50%);
  overflow: hidden;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  white-space: nowrap;
}
.shake { animation: izzy-shake 320ms ease-out; }
@keyframes izzy-breathe {
  from { transform: scale(1) translateY(0); opacity: 0.82; }
  to { transform: scale(1.06) translateY(4px); opacity: 1; }
}
@keyframes izzy-shake {
  0%, 100% { transform: translate3d(0, 0, 0); }
  20% { transform: translate3d(-7px, 0, 0); }
  40% { transform: translate3d(6px, 0, 0); }
  60% { transform: translate3d(-4px, 0, 0); }
  80% { transform: translate3d(2px, 0, 0); }
}
@media (prefers-reduced-motion: reduce) {
  .aura, .shake { animation: none !important; }
  .input, .eye-btn, .cta { transition: none !important; }
}
`;
