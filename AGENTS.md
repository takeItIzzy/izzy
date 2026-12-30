# AGENTS.md — AI-Friendly Engineering & Design System Handbook

This repository uses an engineered **L0–L3 + Q Design System** inside a pnpm Monorepo designed for fast human + AI iteration without style drift or component sprawl.

## Monorepo Layout

- `packages/shared/src/` — Shared domain & protocol schemas (`WorkDirectory`, `Workspace`, `Session`, `Turn`, `QueueBatch`, `Artifact`, `FileAttachment`, HTTP/WS contracts)
- `apps/daemon/src/` — Local Node 22 + Hono + `node:sqlite` daemon (`providers/codex/`, `providers/antigravity/`, `sessions/`, `worktree/`, `artifacts/`, `attachments/`, `mcp/`, `http/`, `db/`)
- `apps/desktop/src/` — Thin Electron 35 shell (`main.ts`, `daemonSupervisor.ts`, `browserView.ts`, `ipc.ts`, `preload.ts`)
- `apps/web/src/` — React 19 + TypeScript + Tailwind v4 desktop workbench web app
  - `src/styles/` (**L0 Tokens & Base**): `globals.css`, `tokens.css`, `base.css`
  - `src/components/ui/` (**L1 Primitives**): official `shadcn` (`radix-nova`) components customized only per `docs/shadcn-overrides.md`
  - `src/components/layout/` & `src/components/patterns/` (**L2 Layout & Patterns**): `WorkbenchShell`, `SegmentedTabs`, `notifyToast`, `ResourceState`, `MediaLightbox`, `MarkdownProse`, `ArtifactTypeIcon`, `SandboxedHtmlFrame`, `MediaArtifactViews`
  - `src/features/` (**L3 Domain Vertical Slices**): `workspaces/`, `chat/`, `artifacts/`, `browser/`
  - `src/store/` — Zustand state slices (`storeTypes.ts`, `entitiesSlice.ts`, `turnLruCache.ts`, `workspaceStoreActions.ts`, `sessionStoreActions.ts`, `useWorkbenchStore.ts`)
  - `src/lib/` — Browser helpers (`utils.ts`, `attachments.ts`, `providers.ts`, `pickDirectory.ts`)
  - `scripts/` (**Q Quality Gates**): `check-design-system.mjs`, `style-policy.mjs`, `dialog-lifecycle.mjs`, `dialog-lifecycle.node.mjs`

## Standard Verification Commands

Run from repo root:

- `pnpm dev:desktop` — Launch Electron desktop app with managed local daemon
- `pnpm dev` — Start Vite dev server on `http://localhost:5173`
- `pnpm format` — Auto-format `apps/web` with Oxfmt
- `pnpm check` — Run full CI verification (`typecheck`, `format:check`, `lint`, `check:ds`, `build`)
- `pnpm test` — Run all unit tests across packages (`shared`, `web`, `daemon`)
- `pnpm test:e2e` — Run Playwright full-stack smoke test

Inside `apps/web`:

- `pnpm ui:info` / `pnpm ui:search <q>` / `pnpm ui:docs <name>` / `pnpm ui:preview <name>` / `pnpm ui:add <name>`

## Browser & Runtime Support Policy

- **Target Runtime**: **Electron 35 (Chromium 134, Node 22.16+)** and modern evergreen desktop browsers (latest Chrome, Edge, Safari, and Firefox).
- **Prefer Native Modern APIs**: Use native Baseline Newly Available and Chromium 134+ / ES2024 APIs directly (`field-sizing: content`, `scrollbar-width`/`scrollbar-color`, `<meta name="color-scheme">` with `:has()`, `Array.prototype.findLast`, `Promise.withResolvers`, etc.) without adding heavy polyfills or legacy vendor workarounds.

## Non-Negotiable Engineering Rules

1. **Single Token Source (L0)**: Define colors, typography, radii, shadows, and motion only in `apps/web/src/styles/tokens.css`. Keep `globals.css` strictly import-only.
2. **Layer Dependency Direction (`L0 -> L1 -> L2 -> L3`)**:
   - L1 (`components/ui/*`) may never import L2, L3, `store/`, or `mock/`.
   - L2 (`components/patterns/*`, `components/layout/*`) may never import L3, `store/`, or `mock/`. Pass callbacks/state via props.
3. **Reuse L1 Primitives**: Never write raw `<button>`, `<input>`, `<select>`, or `<textarea>` in product components (`L2`/`L3`). Always import from `@/components/ui/*`.
4. **No Raw Palette Colors or `space-*`**: Never use `bg-white`, `bg-slate-*`, `text-blue-*`, `text-emerald-*`, `bg-amber-*`, etc. Use semantic utilities (`bg-card`, `text-foreground`, `bg-primary-soft`, `text-warning`, `bg-provider-codex`, etc.). Use `flex`/`grid` with `gap-*` instead of `space-x-*`/`space-y-*`.
5. **No Inline `<svg>`**: Use `lucide-react` icons only.
6. **Toast Isolation**: Never import `sonner` outside `src/components/ui/sonner.tsx` and `src/components/patterns/notifyToast.ts`. Call `notifyToast(tone, message)`.
7. **Always-Mounted Dialogs**: Keep `<Dialog>` and `<AlertDialog>` mounted in JSX and control visibility via `open={...}` rather than `{open && <Dialog ... />}` or ternary unmounting.
8. **File Length Cap**: Keep every source/script file `<= 500` lines. Split growing modules cleanly along domain boundaries.

## UI Copy

- Make the interface understandable through layout, visual hierarchy, and grouping. Do not add visible explanatory copy unless the user requests it.
- Before adding any new UI copy, share the proposed wording with the user and get their confirmation.
