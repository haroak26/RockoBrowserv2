/**
 * Rocko design system — the only kit used to build Rocko UI.
 *
 * Rules (full spec in docs/rocko-design-system.md):
 *   1. Compose pages from these primitives plus the shared app primitives
 *      (Button, IconButton, TextInput, Textarea, OpenDropdown, settings-ui).
 *   2. Never hardcode hex colors, px radii, or shadow values — use the
 *      --rocko-* tokens; radii via RADIUS_* / rounded-[var(--rocko-radius-*)].
 *   3. Motion is ease-spring (CSS) / ROCKO_EASE (framer) at 150-500ms.
 *   4. Surfaces are hairline-bordered with ambient shadows; only floating
 *      layers get rocko-float / rocko-modal shadows.
 */
export * from "./tokens";
export * from "./page";
export * from "./composer";
export * from "./menu";
export * from "./chips";
export * from "./rows";
export * from "./card";
export * from "./modal";
export * from "./motion";
export { TinyToggle as RockoToggle } from "@/components/ui/tiny-toggle";
