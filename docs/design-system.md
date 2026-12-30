# Design System Architecture (`L0–L3 + Q`)

Workbench adopts a layered, AI-friendly design system tailored specifically for a fast, uncluttered desktop AI engineering workbench.

## Visual Direction

- **Theme Palette**: **Catppuccin Latte** (Light) and **Catppuccin Mocha** (Dark) paired with **Lavender** primary accents (`#7287fd` / `#5669d4` light, `#b4befe` dark).
- **Surface Style**: Card + Soft Rounded (`rounded-2xl` main workspace panels and composer/popovers/dialogs, `rounded-xl` cards/rows, soft ambient shadows `shadow-panel`, `shadow-card`, `shadow-popover`).
- **Tactile Controls**: Soft primary buttons (`variant="soft"`), ghost composer metadata controls (`variant="ghost"`), and circular icon-only Send/Stop actions (`size="icon-circle"`).

## Layer Contract

| Layer | Directory | Responsibility | Constraints |
| :--- | :--- | :--- | :--- |
| **L0** | `apps/web/src/styles/` | Catppuccin primitives, semantic tokens, `@theme inline` radii/shadows, base resets | `globals.css` is import-only; product components never hardcode hex/palette classes |
| **L1** | `apps/web/src/components/ui/` | Official `shadcn` (`radix-nova`) accessible headless + styled primitives | Installed/inspected via `shadcn` CLI; overrides documented in `docs/shadcn-overrides.md`; zero upward imports |
| **L2** | `apps/web/src/components/layout/` & `patterns/` | Reusable desktop compositions (`WorkbenchShell`, `MarkdownProse`, `MediaLightbox`, `ResourceState`, `SandboxedHtmlFrame`, `MediaArtifactViews`, `ArtifactTypeIcon`, `notifyToast`) | Store-agnostic & props-driven; zero `features/`/`store/`/`mock/` imports |
| **L3** | `apps/web/src/features/` | Vertical feature slices (`workspaces/`, `chat/`, `artifacts/`, `browser/`) | Composes L1 + L2 + Zustand store; every file `<= 500` lines |
| **Q** | `apps/web/scripts/` + Oxlint + Oxfmt + TypeScript | Deterministic automated verification on every change | Runs via `pnpm check` |

## Q-Layer Automated Gates

Running `pnpm check` executes:

1. `pnpm -r typecheck` — Strict TypeScript check across `@izzy/shared` and `@izzy/web`.
2. `pnpm format:check` — Deterministic formatting check via Oxfmt.
3. `pnpm lint` — Type-aware Oxlint (`--type-aware --max-warnings 0`), including `no-restricted-imports` banning direct `sonner` usage outside L1/L2 toast wrappers.
4. `pnpm check:ds` (`check-design-system.mjs` + `dialog-lifecycle.node.mjs`):
   - Enforces `<= 500` lines per file across `apps/web/src`, `apps/web/scripts`, and `packages/shared/src`.
   - Enforces `style-policy.mjs` rules on `globals.css`, `tokens.css`, and allowlisted CSS Modules (`MarkdownProse.module.css`).
   - Enforces L1 & L2 layer isolation boundaries.
   - Bans raw `<button>`, `<input>`, `<select>`, `<textarea>` outside `src/components/ui/`.
   - Bans raw palette Tailwind utilities and `space-x-*`/`space-y-*`.
   - Bans inline `<svg>` in `.tsx` files.
   - AST-checks (`dialog-lifecycle.mjs`) that all `Dialog`/`AlertDialog` primitives stay always mounted.
5. `pnpm build` — Production Vite bundle verification.

## Intentional Non-Bloat Scope Exclusions

Following desktop-first performance principles, this design system intentionally omits heavy web-content machinery that does not serve the desktop agent workbench:

- No custom SVG Icon Studio or IR sprite pipeline (`lucide-react` is sufficient).
- Includes Mobile PWA shell (`MobileShell`, `MobileBottomSheet`) and touch viewport adaptation (`< 768px` mobile layout, `768px–1024px` compact desktop default collapsed sidebar, `> 1024px` standard desktop).
- No CDN image transformation proxy.
- No bilingual AST translation gate.
