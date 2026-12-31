# shadcn/ui Primitives & Override Registry

All L1 UI components live in `apps/web/src/components/ui/` and are generated via the official `shadcn` CLI (`style: "radix-nova"`, `radix-ui` unified package, Tailwind v4 CSS variables).

## CLI Workflow

Always inspect upstream status or preview diffs before upgrading primitives:

```bash
cd apps/web
pnpm ui:info
pnpm ui:preview button
pnpm ui:add <component>
```

## Installed Components

`alert-dialog`, `badge`, `button`, `calendar`, `collapsible`, `dialog`, `input`, `popover`, `radio-group`, `select`, `separator`, `sonner`, `textarea`, `tooltip`

## Documented Intentional Customizations

When upgrading with `shadcn add --overwrite`, preserve these documented deviations:

1. **`cn` utility import path (All UI primitives)**
   - Upstream template resolved `from "cn"`; replaced with `from '@/lib/utils'` across `button.tsx`, `input.tsx`, `textarea.tsx`, `dialog.tsx`, `alert-dialog.tsx`, `popover.tsx`, `separator.tsx`, `tooltip.tsx`, and `badge.tsx` (matching `components.json` alias `@/lib/utils`), and removed unused `"cn"` npm package.
2. **Removed `"use client"` Next.js RSC directives**
   - Stripped `"use client"` from `dialog.tsx`, `collapsible.tsx`, and `separator.tsx` (`rsc: false` Vite app).
3. **`button.tsx`**
   - Replaced inline `color-mix` hover rule in `secondary` with semantic `hover:bg-accent hover:text-accent-foreground`.
   - Scoped `ghost` expanded background (`aria-[haspopup]:aria-expanded:bg-accent ...`) so popup triggers stay highlighted when open without staining expanded `CollapsibleTrigger` rows.
   - Added semantic product variants: `soft` (`bg-primary-soft text-primary-text hover:bg-primary/20`), `surface` (`border-border bg-card text-foreground shadow-card hover:border-border-strong hover:bg-muted ...`), `destructive-soft`, and `warning`.
   - Added size `'icon-circle': 'size-8 rounded-full'` for the circular Send/Stop action button.
   - Removed `bg-clip-padding` from base `buttonVariants` (and `ComposerDirectoryBar`) so translucent 1px borders render cleanly against the button surface instead of looking fuzzy/hollow on blurred backdrops.
   - Stripped `dark:border-input dark:bg-input/30 dark:hover:bg-input/50` from `outline` so it stays visually consistent across light and dark modes, matching override #10.
4. **`dialog.tsx` & `alert-dialog.tsx`**
   - Replaced raw overlay `bg-black/10` with semantic `bg-media-scrim/60 backdrop-blur-xs`.
   - Upgraded content panel corners & elevation to `rounded-2xl border border-border ... shadow-popover` (`rounded-b-2xl` footer).
   - Added explicit `grid-cols-1 *:min-w-0` on `DialogContent` and `AlertDialogContent`, `grid-cols-1` + `sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-cols-[auto_minmax(0,1fr)]` + `*:min-w-0 *:max-w-full` on `AlertDialogHeader`, `min-w-0` on `DialogHeader`, and `min-w-0 break-words` on dialog/alert titles and descriptions so long children cannot stretch implicit grid tracks past the dialog box.
   - Aligned `DialogTitle` (`leading-6`) with the default `DialogContent` close button (`absolute top-3.5 right-3 text-muted-foreground hover:text-foreground`, `size="icon-sm"`) so title and close button share the exact `28px` vertical center on `p-4` dialogs; added optional `closeButtonClassName` prop on `DialogContent` for custom-padded dialogs.
5. **`popover.tsx`**
   - Upgraded `PopoverContent` container to `rounded-2xl border border-border bg-popover text-popover-foreground shadow-popover`, defaulted `collisionPadding = 12`, and clamped height to `max-h-(--radix-popover-content-available-height) overflow-hidden`.
   - Added optional `container?: HTMLElement | null` prop forwarded to `PopoverPrimitive.Portal` so popovers mounted inside Fullscreen containers stay visible in the browser top layer.
6. **`badge.tsx`**
   - Added semantic `soft` and `warning` variants.
7. **`sonner.tsx`**
   - Decoupled from `next-themes` (`useTheme`); accepts `theme?: 'light' | 'dark' | 'system'` prop directly from `App.tsx`, using semantic `--normal-bg`, `--normal-text`, `--normal-border`, and `--border-radius: var(--radius-xl)`.
8. **`radio-group.tsx` & `select.tsx`**
   - Built directly on the unified `radix-ui` (`^1.8.4`) package following `radix-nova` conventions, importing `cn` from `@/lib/utils`, with no `"use client"` directive and popover/surface semantic tokens (`rounded-2xl border border-border bg-popover text-popover-foreground shadow-popover`, `collisionPadding = 12`).
   - Added `grid-cols-1` to `RadioGroup`, constrained `SelectTrigger` with `min-w-0 max-w-full overflow-hidden` and replaced its conflicting `*:data-[slot=select-value]:line-clamp-1` + `flex` with `block min-w-0 truncate text-left` for reliable single-line ellipsis truncation, added `max-w-(--radix-select-content-available-width)` to `SelectContent`, and added `break-words *:[span]:last:min-w-0` to `SelectItem`.
9. **`tooltip.tsx`**
   - Replaced inverted `bg-foreground text-background` with surface-matched popover tokens (`rounded-lg border border-border bg-popover px-2.5 py-1 text-[11.5px] font-medium text-popover-foreground shadow-popover`), added `pointer-events-none` so non-interactive labels never intercept pointer events during open animations, defaulted `sideOffset = 6` and `collisionPadding = 12`, and removed `<TooltipPrimitive.Arrow />` to match the calm macOS-inspired bordered surface style.
10. **`input.tsx`, `textarea.tsx`, `select.tsx`**
   - Unified default form field surface to `border-input bg-card text-foreground hover:border-border-strong` (removing `bg-transparent dark:bg-input/30` dark-mode conflict so form controls match consistently across light and dark themes).
   - Added `size?: 'default' | 'sm'` to `Input` and aligned `SelectTrigger size="sm"` to the same compact scale (`h-7 rounded-md text-xs`).
11. **`badge.tsx`, `button.tsx`, `input.tsx`, `radio-group.tsx`, `select.tsx`, `textarea.tsx` (Focus & invalid rings)**
    - Globally removed shadcn's 3px translucent outer focus/invalid halos (`focus-visible:ring-3`, `focus-visible:ring-[3px]`, `aria-invalid:ring-3`, and variant `focus-visible:ring-*` classes) in favor of crisp 1px border feedback (`focus-visible:border-ring`, `aria-invalid:border-destructive`).
    - On solid `Button` variants (`default`, `destructive`), added `focus-visible:bg-primary/80` / `focus-visible:bg-destructive/90` so keyboard focus remains distinguishable without an outer ring; softened variants (`destructive-soft`, `warning`) and `Badge` `destructive` use `focus-visible:border-*`.
12. **`calendar.tsx`**
    - Added from official `radix-nova` shadcn template (`react-day-picker` v10), removing `"use client"`, importing `cn` from `@/lib/utils`, `Button`/`buttonVariants` from `@/components/ui/button`, and chevrons directly from `lucide-react`.
    - Replaced the 3px translucent focus ring on `CalendarDayButton` with crisp 1px border feedback (`border border-transparent group-data-[focused=true]/day:border-ring`) per override #11, added selected hover contrast (`data-[selected-single=true]:hover:bg-primary/90 data-[selected-single=true]:hover:text-primary-foreground`), and set `[--cell-size:--spacing(8)]` (`32px`) for desktop and touch ergonomics.
