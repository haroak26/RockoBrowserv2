# Rocko Design System

The definitive design language for all Rocko UI (everything under
`client/src/pages/chat/` and any component a Rocko surface imports). It was
extracted from the surfaces that already felt right — the prompt box, its
attached dropdown, the chat landing, the sidebar, the routines pages, the
project/routine cards, and the account page — and codified so every new page
looks like it was made by the same hand.

**Preview every token and component live at the `/design` route.**

---

## 1. The seven principles (the DNA)

1. **Concentric radii.** Inner controls derive from their container:
   panel radius caps at 17px, controls are `panel − 7px`, nested fields are
   `panel − 10px`. Never pick a radius by feel — use the ladder in §3.
2. **One motion signature.** Everything that moves uses
   `cubic-bezier(0.22, 1, 0.36, 1)` (`ease-spring` in CSS,
   `ROCKO_EASE` in framer-motion) at 150–500ms. No other easing in chrome.
3. **Hairlines, not shadows.** 1px borders define surfaces; shadows are
   near-invisible ambient lifts. Only floating layers get big shadows.
4. **Monochrome chrome, one accent.** Ink buttons, toggles, and focus rings
   are foreground-colored. The accent green appears only on the send action,
   selection tint, and small status dots — never as page decoration.
5. **Micro-typography.** Uppercase 9.5px `tracking-[0.04em]` labels,
   `tabular-nums` metadata, `text-balance` display headings with
   `-0.02em` tracking, 12.5–13.5px body. Inter everywhere.
6. **State choreography.** Plus→X 45° spring morphs, icon crossfades,
   90° more-button spins, hover-reveal row actions
   (`opacity-0 → group-hover:opacity-100`), two-step danger confirms, and a
   140ms-minimum press feedback with `active:scale-[0.97]`.
7. **Attached, not floating.** Menus that belong to a composer fuse to it
   (border-b-0, top-only radius, 8px overlap). Cards are border-defined,
   grids are two-up with 10px gutters, empty states are dashed.

---

## 2. Token architecture

Tokens are CSS custom properties with **two layers**:

- **Live values** — `customizationCssVars(customization)` in
  `client/src/pages/chat/customize-data.ts`. The chat shell applies them
  inline via `style={THEME_VARS}` on the `.rocko-theme` root, so every
  surface follows the user's theme (Rocko/Paper/Midnight/Forest/Rose/Ocean).
- **Fallbacks** — `:root` block at the end of `client/src/index.css`,
  mirroring the default Rocko theme exactly, so chrome mounted outside the
  shell still resolves.

Every grey in the system is a **mix of `background` + `foreground`**, which
is what makes custom themes work: change two colors and the whole ink ramp,
hairline set, and fill ladder follow automatically.

### Ink ramp (text and icons)

| Token | Mix weight | Default | Role |
| --- | --- | --- | --- |
| `--rocko-fg` | — | `#0d0d0d` | strongest text, ink buttons |
| `--rocko-ink-soft` | 0.86 | `#2f2f2f` | card titles, row labels |
| `--rocko-mid` | 0.68 | `#5a5a5a` | placeholder text, secondary labels |
| `--rocko-mid-soft` | 0.595 | `#6f6f6f` | form labels, count pills, meta |
| `--rocko-muted` | — | `#8a8a93` | descriptions, placeholder icons |
| `--rocko-faint` | 0.42 | `#999999` | micro labels, kbd, ghost remove buttons |
| `--rocko-ghost` | 0.26 | `#c0c0c0` | idle trailing icons, idle dots |

### Surfaces and fills

| Token | Weight | Default | Role |
| --- | --- | --- | --- |
| `--rocko-bg` | — | `#ffffff` | page canvas |
| `--rocko-surface` | — | `#ffffff` | composer shell, cards, menus |
| `--rocko-hover-fill` | 0.02 | `#fafafa` | row hover, outlined chips, kbd bg |
| `--rocko-hover` | 0.03 | `#f8f8f8` | suggestion-row hover |
| `--rocko-soft` | 0.05 | `#f3f3f3` | user bubbles, active tool tint |
| `--rocko-fill` | 0.045 | `#f4f4f4` | file chips, icon tiles, count pills |
| `--rocko-sidebar` | 0.015 | `#fbfbfb` | subtle neutral sidebar wash |
| `--rocko-sidebar-line` | 0.06 | `#f0f0f0` | sidebar hairlines |
| `--rocko-sidebar-deep` | 0.05 | `#f3f3f3` | active sidebar tabs/rows |

### Lines

| Token | Weight | Default | Role |
| --- | --- | --- | --- |
| `--rocko-line` | 0.075 | `#ededed` | inner hairlines, kbd borders |
| `--rocko-hairline` | 0.065 | `#efefef` | subtle separators |
| `--rocko-border` | 0.09 | `#e9e9e9` | composer/cards/menus outer border |
| `--rocko-line-strong` | 0.10 | `#e7e7e7` | outlined chips, dashed empty states |

`--rocko-sheen` is the white highlight used only by the active-task text
pulse. It stays white across themes so the pulse reads as a sheen through
the task label; it is never used as a border color.

### Status (token triples, theme-aware)

Each tone has `--rocko-{tone}`, `--rocko-{tone}-text`,
`--rocko-{tone}-tint`, `--rocko-{tone}-border`:

| Tone | Base | Text (light) | Tint (light) | Border (light) |
| --- | --- | --- | --- | --- |
| success | `#12b76a` | `#067647` | `#ecfdf3` | `#abefc6` |
| warning | `#f79009` | `#b54708` | `#fffcf5` | `#fedf89` |
| danger | `#f04438` | `#b42318` | `#fffbfa` | `#fecdca` |
| info | `#2e90fa` | `#175cd3` | `#eff8ff` | `#b2ddff` |

Dark themes swap to brighter text with translucent tints automatically
(`STATUS_DARK` in customize-data.ts).

### Radii (the concentric ladder)

| Token | Formula | Default | Role |
| --- | --- | --- | --- |
| `--rocko-radius` | user setting, 8–32 | `25px` | the theme's base |
| `--rocko-radius-panel` | `min(radius, 17px)` | `17px` | composer shells, hero surfaces |
| `--rocko-radius-control` | `panel − 7px` | `10px` | buttons, inputs, tabs, sidebar rows |
| `--rocko-radius-field` | `panel − 10px` | `7px` | fields nested inside shells |

Fixed radii (not theme-derived): menu items `10px`, chips `8px`, cards
`16px`, dropdowns `14px`, modals `16px`, micro buttons `5–6px`, pills full.

### Shadows (Tailwind utilities, static by design)

| Utility | Value | Role |
| --- | --- | --- |
| `shadow-rocko-ambient` | `0 2px 10px rgba(0,0,0,0.05)` | composer shells, hero cards |
| `shadow-rocko-float` | `0 16px 40px rgba(0,0,0,0.14)` | search palettes, anchored sheets |
| `shadow-rocko-modal` | `0 18px 60px rgba(0,0,0,0.16)` | dialogs |
| `shadow-xs` | `0 1px 2px rgba(0,0,0,0.04)` | settings cards, inline tiles |

### Motion

| Name | Value |
| --- | --- |
| `ease-spring` (CSS) / `ROCKO_EASE` (framer) | `cubic-bezier(0.22, 1, 0.36, 1)` |
| Active task text pulse (`rockoTaskPulse`) | 1.8s linear loop, disabled for reduced motion |
| State transitions | 150ms |
| Morphs (plus→X, collapse) | 300ms |
| Layout docking (composer, sidebar) | 500ms |
| Card list settling | 250ms (`ROCKO_TRANSITION`, `exit: scale 0.98`) |
| Menu entrances | `animate-dropdown-in` / `.marco-composer-menu` (180ms) |
| Modal entrances | `animate-rocko-modal-in` (220ms) |

---

## 3. The kit — `client/src/components/rocko/`

Import from `@/components/rocko`. Build pages from these plus the shared app
primitives: `Button`/`IconButton` (`@/components/button`), `TextInput`/
`Textarea` (`@/components/text-input`), `OpenDropdown*`
(`@/components/open-dropdown`), `SettingsSection`/`SettingsCard`/row family
(`@/components/settings-ui`).

| Export | Role |
| --- | --- |
| `PageShell` | page column; `width="narrow"` 720px (forms/detail), `"wide"` 820px (lists) |
| `PageTitle` | 15px medium heading + optional trailing slot |
| `SectionHeading` | settings idiom heading + optional action |
| `HeroHeading` | chat-landing 24/27px balanced hero |
| `ComposerBox` | the prompt-box shell generalized (auto-grow, `actions`/`footer` slots, `design="filled"` variant, `above` chips) |
| `OpenDropdown`, `OpenDropdownMenu`, `OpenDropdownItem`, `OpenDropdownBackdrop` | dropdown grammar; menus animate in by default |
| `Kbd`, `MenuDivider`, `MenuLabel` | menu micro-pieces |
| `Chip`, `FileChip`, `ChipRemoveButton` | value/file chips with ghost remove |
| `CountPill`, `TagChip`, `StatusPill` | pills; StatusPill tones map the status triples |
| `ListRow` | hover-fill row, hover-reveal `actions`, optional `onClick` |
| `DangerRowAction` | hover-reveal destructive action |
| `Card`, `CardGrid`, `EmptyState` | border-defined cards, 2-up grid, dashed empty states |
| `RockoModal` | scrim + blur + 16px panel + spring entrance |
| `RockoToggle` | the one ink switch (re-exports TinyToggle) |
| `MotionItem`, `ROCKO_EASE`, `ROCKO_TRANSITION` | framer-motion presets for lists |
| `RADIUS_PANEL`, `RADIUS_CONTROL`, `RADIUS_FIELD`, `SHADOW_*`, `MICRO_LABEL`, `META_TEXT`, `FIELD_LABEL`, `GHOST_HOVER`, `DANGER_HOVER`, `EASE_SPRING` | shared class recipes |

### Canonical recipes

Composer shell (use `ComposerBox`, or this exact grammar when composing):

```
relative z-40 flex w-full items-end gap-1.5 border border-[var(--rocko-border)]
bg-[var(--rocko-surface)] p-1.5 rounded-[var(--rocko-radius-panel)] shadow-rocko-ambient
```

Filled prompt box (`design="filled"`, dock chips in `footer`):

```
relative z-40 flex w-full flex-col bg-[var(--rocko-fill)] p-1.5
rounded-[var(--rocko-radius-panel)]
```

Brand send button:

```
IconButton design="brand" size="md" className={RADIUS_CONTROL}   // ArrowUp strokeWidth={2.5}
```

Plus-trigger morph:

```
className={cn("origin-center transition-transform duration-300 ease-spring", open && "rotate-45")}
```

Row label / description:

```
text-[13px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]
text-[12px] text-[var(--rocko-muted)]
```

Micro label / kbd:

```
text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]
rounded-[4px] border border-[var(--rocko-line)] bg-[var(--rocko-hover-fill)] px-1.5 py-0.5
text-[10px] font-medium leading-none text-[var(--rocko-faint)]
```

Card footer bar:

```
flex items-center justify-between gap-3 border-t border-[var(--rocko-border)]
py-2.5 pl-3.5 pr-2.5
```

---

## 4. Page recipes

**List page** (projects/routines/connectors):
`PageShell width="wide"` → title row (`PageTitle` + count pill) →
`CardGrid` of `Card`s wrapped in `<AnimatePresence initial={false}>` +
`MotionItem` → dashed `EmptyState` when empty.

**Detail/form page** (routine detail, project detail):
`PageShell width="narrow"` → `SectionHeading`s → `SettingsCard` rows or
`FIELD_LABEL` + `TextInput` → `SettingsSaveBar` for sticky save →
context composer via `ComposerBox`.

**Landing/composer page** (chat new, routines landing):
centered column, `HeroHeading` at the optical center, `ComposerBox` docked
under it, suggestion `ListRow`s below, `marco-step-in` entrance for status
lines.

**Settings page** (account):
`mx-auto max-w-[720px] px-4 py-5 sm:px-6 sm:py-6 md:px-8 md:py-8` →
`SettingsSection` + `SettingsCard` + row family → `SettingsSaveBar`.

---

## 5. Rules — do / don't

**Do**

- Use the kit and `--rocko-*` tokens for every color, radius, and shadow.
- Derive radii with `RADIUS_*` / `rounded-[var(--rocko-radius-*)]`.
- Animate with `ease-spring` / `ROCKO_EASE`; menus and modals use the
  built-in entrance animations.
- Reveal row actions on hover/focus; confirm destructive actions in two
  steps (`confirming` pattern in CollectionCard).
- Keep ink chrome (foreground-colored buttons, toggles, focus rings) and
  spend the accent only on send/selection/dots.
- Support 44px touch targets on mobile (`max-md:` bumps in the shared
  primitives already do this).

**Don't**

- Never hardcode hex greys in chrome. If a color has no token, add one to
  `customizationCssVars()` + the `:root` fallback — don't invent local values.
- Never pick a radius outside the ladder; never add box shadows to resting
  cards.
- Never introduce a second easing curve, a second toggle style, or a second
  dropdown grammar.
- Never build a composer-like input by hand — use `ComposerBox`.
- Never leave a list without `AnimatePresence`/`MotionItem` settling when
  items can be added or removed.

**Hex allowlist** (the only places raw colors may appear):

- `customize-data.ts` — preset definitions and mix helpers (the token
  source itself).
- Content-layer rendering: the code-block terminal palette in ChatPage, the
  categorical callout hue map, connector directory tints, avatars.
- User-selectable values (color swatches, `accentColor`) and file previews.

---

## 6. Enforcement

- Root `AGENTS.md` binds every coding agent (opencode included) to this
  spec: new Rocko UI must import the kit and use tokens.
- The `/design` route is the visual regression reference — after touching
  tokens or kit components, open it and check all six theme presets.
- Audit command for chrome drift (should list only the allowlist files):

  ```
  rg -n "#[0-9a-fA-F]{3,8}\b" client/src/pages/chat/ -g '!customize-data.ts'
  ```
