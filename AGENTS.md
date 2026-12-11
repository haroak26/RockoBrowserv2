# Rocko / Rocko — agent rules

## Rocko UI (client/src/pages/chat/**) — MANDATORY design system

All Rocko chat UI is built on a fixed design system. Read
`docs/rocko-design-system.md` before creating or editing any UI in
`client/src/pages/chat/`, and follow it exactly:

1. **Compose from the kit.** Import components from `@/components/rocko`
   (PageShell, HeroHeading, ComposerBox, OpenDropdown*, Card, CardGrid,
   EmptyState, ListRow, chips, StatusPill, RockoModal, RockoToggle,
   MotionItem, …) plus the shared primitives (`Button`/`IconButton`,
   `TextInput`/`Textarea`, settings-ui). Do not hand-roll equivalents.
2. **Tokens only — never hardcoded hex, radii, or shadows.** Every color is
   a `--rocko-*` CSS var (see the token tables in the spec); every radius is
   the concentric ladder (`--rocko-radius-panel/control/field` or fixed
   8/10/12/14/16px per spec); every shadow is `shadow-rocko-ambient/float/
   modal` or `shadow-xs`. If a needed value has no token, add one to
   `customizationCssVars()` in `client/src/pages/chat/customize-data.ts`
   plus the `:root` fallback block in `client/src/index.css` — never a local
   literal.
3. **One motion signature.** `ease-spring` (CSS) / `ROCKO_EASE`
   (framer-motion) at 150–500ms. Menus/modals use their built-in entrance
   animations; add/remove lists use `AnimatePresence` + `MotionItem`.
4. **The loved grammar is law:** hairline borders + ambient shadows,
   monochrome ink chrome with the green accent reserved for send/selection/
   dots, 9.5px uppercase micro labels, hover-reveal row actions, two-step
   danger confirms, dashed empty states, two-up card grids.
5. **New pages follow the page recipes** in the spec (list / detail-form /
   landing / settings).
6. **Brand-filled buttons always use white ink.** Any button filled with the
   brand/accent green — `IconButton design="brand"`, the composer send/stop,
   brand CTAs — must use white text and icons (`text-white`, inherited
   `currentColor`). Keep `--brand-foreground` and `--primary-foreground` white
   in `customizationCssVars()`; never compute a dark contrast ink for a
   brand-filled control. Black-on-green reads as a bug.
7. **Verify with `/design`** (hidden showcase route) after touching tokens or
   kit components, and run
   `rg -n "#[0-9a-fA-F]{3,8}\b" client/src/pages/chat/ -g '!customize-data.ts'`
   before finishing — only allowlisted content-layer colors (callout hue
   map, terminal palette, connector tints) may remain.

## General

- Type checking: `npm run check` must pass before any work is considered done.
- Server tests: `npm run test` (node test runner, `server/tests/*.test.ts`).
- Never commit secrets; `.env*` is gitignored (except `.env.example`).
