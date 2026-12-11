import {
  Audit01Icon,
  Building03Icon,
  Home09Icon,
  Key01Icon,
  Login01Icon,
  UserAdd01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";

// Sidebar tabs for the internal panel. Names here are intentionally neutral;
// nothing in this module is reachable without a staff session.

export type AdminNavItem = {
  id: string;
  label: string;
  href: string;
  icon: typeof Home09Icon;
};

export type AdminNavSection = {
  id: string;
  label: string;
  items: AdminNavItem[];
};

export const ADMIN_NAV_SECTIONS: AdminNavSection[] = [
  {
    id: "general",
    label: "General",
    items: [
      { id: "overview", label: "Overview", href: "/private/admin", icon: Home09Icon },
    ],
  },
  {
    id: "accounts",
    label: "Accounts",
    items: [
      { id: "users", label: "Users", href: "/private/admin/users", icon: UserGroupIcon },
      { id: "create", label: "Create user", href: "/private/admin/users/new", icon: UserAdd01Icon },
      { id: "access-codes", label: "Access codes", href: "/private/admin/access-codes", icon: Key01Icon },
      { id: "projects", label: "Workspaces", href: "/private/admin/workspaces", icon: Building03Icon },
    ],
  },
  {
    id: "activity",
    label: "Activity",
    items: [
      { id: "signins", label: "Sign-ins", href: "/private/admin/signins", icon: Login01Icon },
      { id: "audit", label: "Audit log", href: "/private/admin/audit", icon: Audit01Icon },
    ],
  },
];
