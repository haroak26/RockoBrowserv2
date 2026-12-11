/**
 * Rocko design system — shared class recipes.
 *
 * Every reusable class string lives here so pages compose constants instead
 * of hand-rolling utilities. Values mirror the loved surfaces exactly:
 * concentric radii derive from --rocko-radius, motion uses ease-spring,
 * micro-labels are the 9.5px uppercase idiom. Full spec:
 * docs/rocko-design-system.md
 */

/* ── Concentric radii ── */
export const RADIUS_PANEL = "rounded-[var(--rocko-radius-panel)]";
export const RADIUS_CONTROL = "rounded-[var(--rocko-radius-control)]";
export const RADIUS_FIELD = "rounded-[var(--rocko-radius-field)]";

/* ── Composer controls ── */
/** 36px square actions so the composer's 6px inset reads evenly on all sides. */
export const COMPOSER_CONTROL = "h-[36px] w-[36px] max-md:h-10 max-md:w-10";

/* ── Shadows ── */
export const SHADOW_AMBIENT = "shadow-rocko-ambient";
export const SHADOW_FLOAT = "shadow-rocko-float";
export const SHADOW_MODAL = "shadow-rocko-modal";

/* ── Motion ── */
export const EASE_SPRING = "ease-spring";
export const EASE_TURN = "ease-turn";

/* ── Micro-typography ── */
export const MICRO_LABEL =
  "text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]";
export const META_TEXT = "text-[11px] font-medium leading-none text-[var(--rocko-muted)]";
export const FIELD_LABEL = "mb-1.5 block text-[12px] font-medium text-[var(--rocko-muted)]";

/* ── Ghost / danger hovers (translucent ink, theme-adaptive) ── */
export const GHOST_HOVER =
  "hover:bg-[color-mix(in_srgb,var(--rocko-fg)_6%,transparent)] hover:text-[var(--rocko-fg)]";
export const DANGER_HOVER =
  "hover:bg-[color-mix(in_srgb,var(--rocko-danger)_10%,transparent)] hover:text-[var(--rocko-danger)]";
