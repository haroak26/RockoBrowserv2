/**
 * Waitlist editor panels.
 *
 * The waitlist editor is a live preview with a floating toolbar. Most tools
 * open a panel on the right; Publish opens as a full page inside the editor
 * while the toolbar stays visible. This module owns the tool ids, labels and
 * order. The `?tab=` query parameter is kept for deep links into a tool.
 */

export const WAITLIST_EDITOR_PANEL_IDS = [
  "template",
  "colors",
  "sections",
  "content",
  "flow",
  "form",
  "publish",
] as const;

export type WaitlistEditorPanel = (typeof WAITLIST_EDITOR_PANEL_IDS)[number];

export type WaitlistEditorPanelMeta = {
  id: WaitlistEditorPanel;
  label: string;
};

export const WAITLIST_EDITOR_PANELS: WaitlistEditorPanelMeta[] = [
  { id: "template", label: "Design" },
  { id: "colors", label: "Colours" },
  { id: "sections", label: "Sections" },
  { id: "content", label: "Content" },
  { id: "flow", label: "Pages" },
  { id: "form", label: "Form" },
  { id: "publish", label: "Publish" },
];

/** Flat lookup for a panel's label. */
export const WAITLIST_EDITOR_PANEL_META = Object.fromEntries(
  WAITLIST_EDITOR_PANELS.map((panel) => [panel.id, panel]),
) as Record<WaitlistEditorPanel, WaitlistEditorPanelMeta>;

export function isWaitlistEditorPath(path: string): boolean {
  return /^\/workspaces\/waitlists\/[^/]+$/.test(path);
}

/** No panel is open for an empty value, `preview` or an unknown tab. */
export function readWaitlistEditorPanel(
  value: string | null | undefined,
): WaitlistEditorPanel | null {
  if (!value || value === "preview") return null;
  return (WAITLIST_EDITOR_PANEL_IDS as readonly string[]).includes(value)
    ? (value as WaitlistEditorPanel)
    : null;
}
