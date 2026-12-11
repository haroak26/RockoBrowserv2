/**
 * Community navigation.
 *
 * While the community area is open (the editor, the widget) the sidebar swaps
 * the main nav for these tabs; the community nav holds every control for the
 * board product. Both the sidebar and the editor read this module so ids and
 * labels stay in sync.
 */

export const COMMUNITY_EDITOR_TAB_IDS = [
  "preview",
  "tags",
  "connect",
  "publish",
] as const;

export type CommunityEditorTab = (typeof COMMUNITY_EDITOR_TAB_IDS)[number];

export type CommunityEditorTabMeta = { id: CommunityEditorTab; label: string };

export const COMMUNITY_NAV_GROUPS: {
  id: "preview" | "editor" | "publish";
  label: string;
  tabs: CommunityEditorTabMeta[];
}[] = [
  {
    id: "preview",
    label: "Preview",
    tabs: [{ id: "preview", label: "Preview" }],
  },
  {
    id: "editor",
    label: "Board",
    tabs: [
      { id: "tags", label: "Tags" },
    ],
  },
  {
    id: "publish",
    label: "Publish",
    tabs: [
      { id: "connect", label: "Connect" },
      { id: "publish", label: "Publish" },
    ],
  },
];

/** Flat lookup for the active tab's label. */
export const COMMUNITY_EDITOR_TAB_META = Object.fromEntries(
  COMMUNITY_NAV_GROUPS.flatMap((group) => group.tabs).map((tab) => [tab.id, tab]),
) as Record<CommunityEditorTab, CommunityEditorTabMeta>;

/**
 * Community editor panels. The editor itself is a live preview with a floating
 * toolbar, so every tool opens a panel on the right rather than a new page.
 */
export const COMMUNITY_EDITOR_PANEL_IDS = ["connect", "publish"] as const;

export type CommunityEditorPanel = (typeof COMMUNITY_EDITOR_PANEL_IDS)[number];

export const COMMUNITY_EDITOR_PANELS: { id: CommunityEditorPanel; label: string }[] = [
  { id: "connect", label: "Connect" },
  { id: "publish", label: "Publish" },
];

export const COMMUNITY_EDITOR_PANEL_META = Object.fromEntries(
  COMMUNITY_EDITOR_PANELS.map((panel) => [panel.id, panel]),
) as Record<CommunityEditorPanel, { id: CommunityEditorPanel; label: string }>;

export const COMMUNITY_EDITOR_PATH = "/boards/edit";

export function communityEditorHref(tab: CommunityEditorTab): string {
  return `${COMMUNITY_EDITOR_PATH}?tab=${tab}`;
}

/**
 * Community pages that live in the main nav rather than the editor's nav.
 * They keep the main sidebar so their nav item stays highlighted.
 */
export const COMMUNITY_MAIN_NAV_PATHS = [
  "/boards/feedback",
  "/boards/roadmap",
  "/boards/changelog",
  "/boards/widget",
  "/boards/updates",
] as const;

export function isCommunityArea(path: string): boolean {
  if (
    COMMUNITY_MAIN_NAV_PATHS.some((base) => path === base || path.startsWith(`${base}/`))
  ) {
    return false;
  }
  return path === "/boards" || path.startsWith("/boards/");
}

export function isCommunityEditorPath(path: string): boolean {
  return path === "/boards" || path === "/boards/edit";
}

export function readCommunityEditorTab(value: string | null | undefined): CommunityEditorTab {
  // Keep old links working: Integrations became Connect, Design was removed.
  if (value === "integrations") return "connect";
  if (value === "sections" || value === "brand") return "preview";
  // "stacks" was the old name of the Tags tab.
  if (value === "stacks") return "tags";
  return (COMMUNITY_EDITOR_TAB_IDS as readonly string[]).includes(value ?? "")
    ? (value as CommunityEditorTab)
    : "preview";
}

/** Panel lookup for the live preview editor; `preview` or unknown closes it. */
export function readCommunityEditorPanel(
  value: string | null | undefined,
): CommunityEditorPanel | null {
  if (value === "integrations") return "connect";
  if (value === "sections" || value === "brand") return null;
  return (COMMUNITY_EDITOR_PANEL_IDS as readonly string[]).includes(value ?? "")
    ? (value as CommunityEditorPanel)
    : null;
}
