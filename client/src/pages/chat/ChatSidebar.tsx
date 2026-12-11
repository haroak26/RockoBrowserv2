import { memo, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  Add01Icon,
  ArrowLeftFromLineIcon,
  Cancel01Icon,
  ChevronDownIcon,
  Delete02Icon,
  PencilLineIcon,
  Folder02Icon,
  Folder03Icon,
  Globe02Icon,
  Home03Icon,
  LogInIcon,
  MessageSquareIcon,
  MoreVerticalIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  Search01Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { defaultAvatarUrl } from "@shared/avatar";
import { Button, IconButton } from "@/components/button";
import { TextInput } from "@/components/text-input";
import {
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { useUser } from "@/hooks/use-user";
import { cn } from "@/lib/utils";
import { chatPreview, groupChats, type Chat } from "./chat-data";
import { loadConnectedApps } from "./workspace/apps-data";

type SidebarProject = {
  key: string;
  name: string;
  meta: string;
  href: string;
  at: number;
  kind: "repo" | "app";
};

function editedLabel(value: number | string): string {
  const time = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const diff = Date.now() - time;
  if (diff < 60_000) return "Edited just now";
  if (diff < 3_600_000) return `Edited ${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `Edited ${Math.floor(diff / 3_600_000)}h ago`;
  return `Edited ${new Date(time).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })}`;
}

interface ChatSidebarProps {
  chats: Chat[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
  onDelete: (id: string) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  collapsed?: boolean;
  onCollapse?: () => void;
  onSignIn?: () => void;
  /** Desktop expanded state slides above the page instead of pushing it. */
  overlay?: boolean;
}

interface SidebarContentProps
  extends Omit<
    ChatSidebarProps,
    "mobileOpen" | "onCloseMobile" | "collapsed" | "overlay"
  > {
  onCloseMobile?: () => void;
  searchOpen: boolean;
  onSearchOpen: () => void;
  onSearchClose: () => void;
  white?: boolean;
}

const TAB_ROW =
  "group flex h-[34px] w-full select-none items-center gap-[9px] rounded-[10px] px-[9px] text-left font-sans text-[13.5px] font-normal leading-[16px] tracking-[-0.01em] transition-colors duration-150 max-md:h-[40px]";
const TAB_IDLE =
  "text-[var(--rocko-muted)] hover:bg-[var(--rocko-sidebar-deep)] hover:text-[var(--rocko-fg)] active:bg-[var(--rocko-sidebar-deep)] active:text-[var(--rocko-fg)]";
const TAB_ACTIVE = "bg-[var(--rocko-sidebar-deep)] text-[var(--rocko-fg)]";

function TabButton({
  icon,
  activeIcon,
  label,
  active,
  rotateWhenActive,
  activeIconClassName,
  onClick,
  expanded,
  trailing,
}: {
  icon: IconSvgElement;
  activeIcon?: IconSvgElement;
  label: string;
  active?: boolean;
  rotateWhenActive?: boolean;
  activeIconClassName?: string;
  onClick: () => void;
  expanded?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-expanded={expanded}
      className={cn(TAB_ROW, active ? TAB_ACTIVE : TAB_IDLE)}
    >
      <span
        className={cn(
          "relative grid size-[16px] shrink-0 place-items-center transition-[color,transform] duration-300 ease-out",
          active
            ? "text-[var(--rocko-fg)]"
            : "text-[var(--rocko-muted)] group-hover:text-[var(--rocko-fg)]",
          active && rotateWhenActive && "rotate-180",
          active && activeIconClassName,
        )}
      >
        <HugeiconsIcon
          icon={icon}
          size={16}
          strokeWidth={1.8}
          className={cn(
            "col-start-1 row-start-1 transition-[opacity,transform] duration-300 ease-spring",
            active && activeIcon
              ? "scale-90 opacity-0"
              : "scale-100 opacity-100",
          )}
        />
        {activeIcon ? (
          <HugeiconsIcon
            icon={activeIcon}
            size={16}
            strokeWidth={1.8}
            className={cn(
              "absolute inset-0 transition-[opacity,transform] duration-300 ease-spring",
              active ? "scale-100 opacity-100" : "scale-90 opacity-0",
            )}
          />
        ) : null}
      </span>
      <span className="truncate">{label}</span>
      {trailing}
    </button>
  );
}

function SidebarContent({
  chats,
  activeId,
  onSelect,
  onNewChat,
  onRename,
  onTogglePin,
  onDelete,
  onCloseMobile,
  onCollapse,
  onSignIn,
  searchOpen,
  onSearchOpen,
  onSearchClose,
  white = false,
}: SidebarContentProps) {
  const [query, setQuery] = useState("");
  const [location, navigate] = useLocation();
  const homeActive =
    location === "/" ||
    location === "/build" ||
    location === "/build/" ||
    location === "/build/new" ||
    location === "/build/new/";
  const appsActive =
    location.startsWith("/build/apps") || location.startsWith("/build/projects");
  const inviteActive = location.startsWith("/build/invite");
  const browserActive =
    location.startsWith("/browser") || location.startsWith("/build/browser");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const { data: user, isLoading: userLoading } = useUser();
  const accountName =
    user?.displayName?.trim() || user?.username || user?.email?.split("@")[0] || "Account";
  const accountHandle = user?.username ? `@${user.username}` : user?.email ?? "";
  const accountAvatar = user
    ? user.avatarUrl || defaultAvatarUrl(user.username || user.email || accountName)
    : null;

  useEffect(() => {
    if (!searchOpen) return;
    const frame = window.requestAnimationFrame(() => searchRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [searchOpen]);

  const closeSearch = () => {
    onSearchClose();
    setQuery("");
  };

  const startChat = () => {
    closeSearch();
    onNewChat();
  };

  const openHome = () => {
    closeSearch();
    onCloseMobile?.();
    navigate("/");
  };

  const openApps = () => {
    closeSearch();
    onCloseMobile?.();
    navigate("/build/apps");
  };

  const openBrowser = () => {
    closeSearch();
    onCloseMobile?.();
    navigate("/browser");
  };

  const openNewApp = () => {
    closeSearch();
    onCloseMobile?.();
    navigate("/browser");
  };

  const openInvite = () => {
    closeSearch();
    onCloseMobile?.();
    navigate("/build/invite");
  };

  const { pinned, groups } = useMemo(
    () => ({
      pinned: chats
        .filter((chat) => chat.pinned)
        .sort((a, b) => b.updatedAt - a.updatedAt),
      groups: groupChats(chats.filter((chat) => !chat.pinned)),
    }),
    [chats],
  );
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(["Yesterday", "This Week", "This Month", "Earlier"]),
  );
  const toggleGroup = (label: string) => {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const [projects, setProjects] = useState<SidebarProject[]>(() =>
    loadConnectedApps()
      .map((app) => ({
        key: `app:${app.id}`,
        name: app.name,
        meta: editedLabel(app.updatedAt),
        href: `/build/apps/${app.id}`,
        at: app.updatedAt,
        kind: "app" as const,
      }))
      .sort((left, right) => right.at - left.at),
  );
  useEffect(() => {
    setProjects(
      loadConnectedApps()
        .map((app) => ({
          key: `app:${app.id}`,
          name: app.name,
          meta: editedLabel(app.updatedAt),
          href: `/build/apps/${app.id}`,
          at: app.updatedAt,
          kind: "app" as const,
        }))
        .sort((left, right) => right.at - left.at),
    );
  }, [location]);

  const searchResults = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? chats.filter(
          (chat) =>
            chat.title.toLowerCase().includes(needle) ||
            chatPreview(chat).toLowerCase().includes(needle),
        )
      : chats;
    return [...matches].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
  }, [chats, query]);

  const menuChat = menuId ? chats.find((chat) => chat.id === menuId) ?? null : null;

  const closeMenu = () => {
    setMenuId(null);
    setMenuPos(null);
    setConfirmId(null);
  };

  const openMenu = (event: MouseEvent<HTMLButtonElement>, id: string) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 148;
    const height = 128;
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportHeight = viewport?.height ?? window.innerHeight;
    const top = Math.max(
      viewportTop + 8,
      Math.min(rect.top, viewportTop + viewportHeight - height - 8),
    );
    const opensRight = rect.right + 8 + width <= window.innerWidth - 8;
    setMenuId(id);
    setMenuPos({
      top,
      left: opensRight
        ? rect.right + 8
        : Math.max(8, rect.left - width - 8),
    });
    setConfirmId(null);
  };

  const beginRename = (chat: Chat) => {
    closeMenu();
    setEditingId(chat.id);
    setEditValue(chat.title);
  };

  const commitRename = () => {
    if (!editingId) return;
    const title = editValue.trim();
    if (title) onRename(editingId, title);
    setEditingId(null);
    setEditValue("");
  };

  const renderRow = (chat: Chat) => {
    const active = chat.id === activeId;
    if (editingId === chat.id) {
      return (
        <li key={chat.id}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              commitRename();
            }}
            className="flex h-[34px] items-center rounded-[8px] bg-[var(--rocko-sidebar-deep)] px-2.5"
          >
            <TextInput
              value={editValue}
              onChange={(event) => setEditValue(event.target.value)}
              autoFocus
              onBlur={commitRename}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setEditingId(null);
                  setEditValue("");
                }
              }}
              aria-label="Chat title"
              size="sm"
              variant="ghost"
              className="h-[34px] w-auto min-w-0 flex-1 px-0 text-[16px] md:text-[13px]"
            />
          </form>
        </li>
      );
    }

    return (
      <li key={chat.id} className="relative">
        <div
          className={cn(
            "group relative flex h-[34px] items-center transition-colors max-md:h-[40px]",
            active || menuId === chat.id
              ? "text-[var(--rocko-fg)]"
              : "text-[var(--rocko-mid)] hover:text-[var(--rocko-fg)]",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-x-0 inset-y-[2px] rounded-[6px] transition-colors",
              active || menuId === chat.id
                ? "bg-[var(--rocko-sidebar-deep)]"
                : "bg-transparent group-hover:bg-[var(--rocko-sidebar-deep)]",
            )}
          />
          <button
            type="button"
            onClick={() => onSelect(chat.id)}
            aria-current={active ? "page" : undefined}
            className="relative z-10 flex h-full min-w-0 flex-1 items-center px-2.5 text-left"
          >
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[13px] leading-tight",
                active && "font-medium",
              )}
            >
              {chat.title}
            </span>
          </button>
          <button
            type="button"
            onClick={(event) => {
              if (menuId === chat.id) {
                closeMenu();
              } else {
                openMenu(event, chat.id);
              }
            }}
            aria-label={`Chat options for ${chat.title}`}
            aria-expanded={menuId === chat.id}
            className={cn(
              "relative z-10 mr-[3px] flex size-7 shrink-0 items-center justify-center rounded-[7px] transition-[opacity,background-color,color] duration-200 max-md:mr-[6px]",
              active
                ? "text-[var(--rocko-fg)] hover:bg-[var(--rocko-sidebar-deep)]"
                : "text-[var(--rocko-mid)] hover:bg-[var(--rocko-sidebar-deep)] group-hover:text-[var(--rocko-fg)]",
              active || menuId === chat.id
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100",
            )}
          >
            <HugeiconsIcon
              icon={MoreVerticalIcon}
              size={13}
              strokeWidth={2}
              className={cn(
                "transition-transform duration-300 ease-spring",
                menuId === chat.id && "rotate-90",
              )}
            />
          </button>
        </div>

      </li>
    );
  };

  return (
    <div
      className={cn(
        "relative flex h-full flex-col overflow-hidden",
        white ? "bg-[var(--rocko-bg)]" : "bg-[var(--rocko-sidebar)]",
      )}
    >
      <div className="flex h-[52px] shrink-0 items-center gap-2 pl-4 pr-2.5">
        <div className="flex min-w-0 flex-1 items-center">
          <img
            src="/brand/rocko-logo-full.png"
            alt="Rocko"
            draggable={false}
            className="h-[18px] w-auto shrink-0 select-none"
          />
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {onCollapse && (
            <IconButton
              design="ghost"
              size="sm"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="rounded-[8px] text-[var(--rocko-muted)] hover:bg-[var(--rocko-sidebar-deep)] hover:text-[var(--rocko-fg)]"
              onClick={onCollapse}
            >
              <HugeiconsIcon icon={ArrowLeftFromLineIcon} size={16} strokeWidth={1.8} />
            </IconButton>
          )}
          {onCloseMobile && (
            <IconButton
              design="ghost"
              size="sm"
              aria-label="Close chats"
              title="Close chats"
              className="rounded-[8px] text-[var(--rocko-muted)] hover:bg-[var(--rocko-sidebar-deep)] hover:text-[var(--rocko-fg)] max-md:h-10 max-md:w-10"
              onClick={onCloseMobile}
            >
              <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.8} />
            </IconButton>
          )}
        </div>
      </div>

      <div
        aria-hidden
        className="mx-2.5 h-px shrink-0 rounded-full bg-[var(--rocko-sidebar-line)]"
      />

      {searchOpen && (
        <>
          <button
            type="button"
            aria-label="Close search"
            className="fixed inset-0 z-[60] cursor-default bg-transparent backdrop-blur-[2px]"
            onClick={closeSearch}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search chats"
            className="fixed left-1/2 top-[12vh] z-[70] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-[14px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] shadow-rocko-modal"
          >
            <div className="flex h-12 items-center gap-2.5 border-b border-[var(--rocko-border)] px-4">
              <HugeiconsIcon
                icon={Search01Icon}
                size={16}
                strokeWidth={1.8}
                className="shrink-0 text-[var(--rocko-muted)]"
              />
              <TextInput
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") closeSearch();
                }}
                placeholder="Search chats"
                aria-label="Search chats"
                size="md"
                variant="ghost"
                className="h-full w-auto min-w-0 flex-1 px-0 text-[16px] placeholder:text-[var(--rocko-muted)] md:text-[14px]"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="grid size-6 shrink-0 place-items-center rounded-[6px] text-[var(--rocko-muted)] transition-colors hover:bg-[var(--rocko-fill)] hover:text-[var(--rocko-fg)]"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={1.8} />
                </button>
              ) : (
                <kbd className="shrink-0 rounded-[4px] border border-[var(--rocko-line)] px-1.5 py-0.5 text-[9.5px] font-medium leading-none text-[var(--rocko-muted)]">
                  Esc
                </kbd>
              )}
            </div>
            <div className="max-h-[min(420px,58dvh)] overflow-y-auto overscroll-contain p-1.5">
              {searchResults.length === 0 ? (
                <p className="px-3 py-8 text-center text-[12.5px] text-[var(--rocko-muted)]">
                  No chats found
                </p>
              ) : (
                searchResults.map((chat) => (
                  <button
                    key={chat.id}
                    type="button"
                    onClick={() => {
                      closeSearch();
                      onSelect(chat.id);
                    }}
                    className={cn(
                      "block w-full rounded-[8px] px-2.5 py-2 text-left transition-colors",
                      chat.id === activeId
                        ? "bg-[var(--rocko-sidebar-deep)]"
                        : "hover:bg-[var(--rocko-sidebar-deep)]",
                    )}
                  >
                    <span className="block truncate text-[13px] font-medium leading-[1.35] text-[var(--rocko-fg)]">
                      {chat.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
                      {chatPreview(chat)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </>
      )}

      <div className="px-2 pt-2">
        <Button
          type="button"
          size="sm"
          design="outline"
          onClick={openNewApp}
          className="group h-[34px] w-full justify-start gap-[9px] rounded-[10px] border-[var(--rocko-border)] bg-white px-[9px] text-[13.5px] font-medium text-[var(--rocko-ink-soft)] hover:bg-white/90 active:bg-white/80"
        >
          <HugeiconsIcon
            icon={Add01Icon}
            size={14}
            strokeWidth={2}
            className="origin-center transition-transform duration-500 ease-spring group-hover:rotate-90"
          />
          New project
        </Button>
      </div>

      <div className="flex flex-col gap-2.5 px-2 pt-2.5">
        <TabButton
          icon={Home03Icon}
          label="Home"
          active={homeActive}
          onClick={openHome}
        />
        <TabButton
          icon={Folder02Icon}
          activeIcon={Folder03Icon}
          label="Projects"
          active={appsActive}
          onClick={openApps}
        />
        <TabButton
          icon={Globe02Icon}
          label="Browser"
          active={browserActive}
          onClick={openBrowser}
        />
        <TabButton
          icon={UserAdd01Icon}
          label="Invite"
          active={inviteActive}
          onClick={openInvite}
        />
      </div>

      <nav aria-label="Projects" className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden px-2 pb-2">
        <div className="flex items-center justify-between px-2 pb-1.5">
          <span className="text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]">
            Projects
          </span>
          {projects.length > 0 ? (
            <span className="text-[10px] tabular-nums leading-none text-[var(--rocko-faint)]">
              {projects.length}
            </span>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {projects.length === 0 ? (
            <div className="mt-1 flex flex-col items-center px-3 py-6 text-center">
              <span className="grid size-8 place-items-center rounded-[8px] bg-[var(--rocko-sidebar-deep)] text-[var(--rocko-muted)]">
                <HugeiconsIcon icon={Folder02Icon} size={15} strokeWidth={1.8} />
              </span>
              <p className="mt-3 text-[12px] font-medium text-[var(--rocko-fg)]">
                No apps yet
              </p>
              <p className="mt-1 text-[11px] leading-[1.5] text-[var(--rocko-muted)]">
                Open the browser to get started.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {projects.slice(0, 12).map((project) => {
                const active =
                  location === project.href ||
                  location.startsWith(`${project.href}/`);
                return (
                  <button
                    key={project.key}
                    type="button"
                    onClick={() => {
                      onCloseMobile?.();
                      navigate(project.href);
                    }}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-[7px] text-left transition-colors duration-150",
                      active
                        ? "bg-[var(--rocko-sidebar-deep)]"
                        : "hover:bg-[var(--rocko-sidebar-deep)]",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium leading-[1.3] text-[var(--rocko-ink-soft)] group-hover:text-[var(--rocko-fg)]">
                        {project.name}
                      </span>
                      <span className="mt-0.5 block truncate text-[10.5px] leading-[1.3] text-[var(--rocko-faint)]">
                        {project.meta}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </nav>

      <div
        aria-hidden
        className="mx-2.5 mt-auto h-px shrink-0 rounded-full bg-[var(--rocko-sidebar-line)]"
      />

      <div className="shrink-0 p-2">
        {userLoading ? (
          <div className="flex h-9 items-center gap-2 px-2.5">
            <span className="size-4 animate-pulse rounded bg-[var(--rocko-fill)]" />
            <span className="h-3 w-20 animate-pulse rounded bg-[var(--rocko-fill)]" />
          </div>
        ) : user ? (
          <button
            type="button"
            onClick={() => {
              onCloseMobile?.();
              navigate("/account/profile");
            }}
            aria-current={location.startsWith("/account") ? "page" : undefined}
            className={cn(
              "flex w-full select-none items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left transition-colors duration-150",
              location.startsWith("/account")
                ? "bg-[var(--rocko-sidebar-deep)]"
                : "hover:bg-[var(--rocko-sidebar-deep)]",
            )}
          >
            <img
              src={accountAvatar ?? defaultAvatarUrl(accountName)}
              alt=""
              className="size-[30px] shrink-0 rounded-[8px] object-cover"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] font-semibold leading-[15px] text-[var(--rocko-fg)]">
                {accountName}
              </span>
              <span className="mt-px block truncate text-[10.5px] font-medium leading-[14px] text-[var(--rocko-muted)]">
                {accountHandle}
              </span>
            </span>
          </button>
        ) : (
          <TabButton
            icon={LogInIcon}
            label="Sign in"
            onClick={() => {
              onCloseMobile?.();
              if (onSignIn) onSignIn();
              else navigate("/auth/login");
            }}
          />
        )}
      </div>

      {menuChat && menuPos && (
        <>
          <OpenDropdownBackdrop onClick={closeMenu} className="z-[60]" />
          <OpenDropdownMenu
            fixed
            className="w-[148px] shadow-none"
            style={{ top: menuPos.top, left: menuPos.left, zIndex: 70 }}
          >
            <OpenDropdownItem
              className={cn(
                "text-[var(--rocko-danger-text)] hover:bg-[color-mix(in_srgb,var(--rocko-danger)_16%,transparent)] max-md:py-2.5",
                confirmId === menuChat.id &&
                  "bg-[color-mix(in_srgb,var(--rocko-danger)_16%,transparent)]",
              )}
              onClick={() => {
                if (confirmId === menuChat.id) {
                  onDelete(menuChat.id);
                  closeMenu();
                } else {
                  setConfirmId(menuChat.id);
                }
              }}
            >
              <span className="flex items-center gap-2">
                <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.8} />
                {confirmId === menuChat.id ? "Confirm Delete" : "Delete"}
              </span>
            </OpenDropdownItem>
            <div className="my-0.5 h-px bg-[hsl(var(--sidebar-hairline))]" />
            <OpenDropdownItem
              className="max-md:py-2.5"
              onClick={() => beginRename(menuChat)}
            >
              <span className="flex items-center gap-2">
                <HugeiconsIcon icon={PencilIcon} size={14} strokeWidth={1.8} />
                Rename
              </span>
            </OpenDropdownItem>
            <OpenDropdownItem
              className="max-md:py-2.5"
              onClick={() => {
                onTogglePin(menuChat.id);
                closeMenu();
              }}
            >
              <span className="flex items-center gap-2">
                {menuChat.pinned ? (
                  <HugeiconsIcon icon={PinOffIcon} size={14} strokeWidth={1.8} />
                ) : (
                  <HugeiconsIcon icon={PinIcon} size={14} strokeWidth={1.8} />
                )}
                {menuChat.pinned ? "Unpin" : "Pin"}
              </span>
            </OpenDropdownItem>
          </OpenDropdownMenu>
        </>
      )}
    </div>
  );
}

function RailButton({
  icon,
  activeIcon,
  label,
  active,
  rotateWhenActive,
  activeIconClassName,
  iconHoverClassName,
  outlined,
  onClick,
}: {
  icon: IconSvgElement;
  activeIcon?: IconSvgElement;
  label: string;
  active?: boolean;
  rotateWhenActive?: boolean;
  activeIconClassName?: string;
  iconHoverClassName?: string;
  outlined?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "group grid size-[34px] shrink-0 place-items-center overflow-hidden rounded-[10px] transition-colors duration-150",
        outlined && "border border-[var(--rocko-line-strong)] bg-white hover:bg-white active:bg-white",
        active
          ? "bg-[var(--rocko-sidebar-deep)] text-[var(--rocko-fg)]"
          : "text-[var(--rocko-muted)] hover:bg-[var(--rocko-sidebar-deep)] hover:text-[var(--rocko-fg)]",
      )}
    >
      <span
        className={cn(
          "relative grid size-[16px] place-items-center transition-transform duration-300 ease-out",
          active && rotateWhenActive && "rotate-180",
          active && activeIconClassName,
        )}
      >
        <HugeiconsIcon
          icon={icon}
          size={16}
          strokeWidth={1.8}
          className={cn(
            "col-start-1 row-start-1 transition-[opacity,transform] duration-500 ease-spring",
            active && activeIcon
              ? "scale-90 opacity-0"
              : "scale-100 opacity-100",
            iconHoverClassName,
          )}
        />
        {activeIcon ? (
          <HugeiconsIcon
            icon={activeIcon}
            size={16}
            strokeWidth={1.8}
            className={cn(
              "absolute inset-0 transition-[opacity,transform] duration-300 ease-spring",
              active ? "scale-100 opacity-100" : "scale-90 opacity-0",
            )}
          />
        ) : null}
      </span>
    </button>
  );
}

function SidebarRail({
  activeId,
  onNewChat,
  onExpand,
  white = false,
}: {
  activeId: string | null;
  onNewChat: () => void;
  onExpand: () => void;
  white?: boolean;
}) {
  const [location, navigate] = useLocation();
  const homeActive =
    location === "/" ||
    location === "/build" ||
    location === "/build/" ||
    location === "/build/new" ||
    location === "/build/new/";
  const appsActive =
    location.startsWith("/build/apps") || location.startsWith("/build/projects");
  const inviteActive = location.startsWith("/build/invite");
  const browserActive =
    location.startsWith("/browser") || location.startsWith("/build/browser");
  return (
    <div
      className={cn(
        "flex h-full flex-col items-center",
        white ? "bg-[var(--rocko-bg)]" : "bg-[var(--rocko-sidebar)]",
      )}
    >
      <div className="flex h-[52px] w-full shrink-0 items-center justify-center">
        <button
          type="button"
          onClick={onExpand}
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="relative flex size-[34px] shrink-0 items-center justify-center rounded-[8px] transition-colors hover:bg-[var(--rocko-sidebar-deep)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
        >
          <img
            src="/brand/rocko-logo-symbol.png"
            alt="Rocko"
            draggable={false}
            className="h-[18px] w-auto select-none"
          />
        </button>
      </div>
      <div
        aria-hidden
        className="mx-2.5 h-px w-[calc(100%-1.25rem)] shrink-0 rounded-full bg-[var(--rocko-sidebar-line)]"
      />
      <div className="flex w-full flex-col items-center gap-2.5 pt-2">
        <RailButton
          icon={Add01Icon}
          label="New project"
          outlined
          iconHoverClassName="origin-center group-hover:rotate-90"
          onClick={() => navigate("/browser")}
        />
        <RailButton
          icon={Home03Icon}
          label="Home"
          active={homeActive}
          onClick={() => navigate("/")}
        />
        <RailButton
          icon={Folder02Icon}
          activeIcon={Folder03Icon}
          label="Projects"
          active={appsActive}
          onClick={() => navigate("/build/apps")}
        />
        <RailButton
          icon={Globe02Icon}
          label="Browser"
          active={browserActive}
          onClick={() => navigate("/browser")}
        />
        <RailButton
          icon={UserAdd01Icon}
          label="Invite"
          active={inviteActive}
          onClick={() => navigate("/build/invite")}
        />
      </div>
    </div>
  );
}

export const ChatSidebar = memo(function ChatSidebar({
  mobileOpen,
  onCloseMobile,
  collapsed = false,
  onCollapse,
  overlay = false,
  ...props
}: ChatSidebarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [hoverExpanded, setHoverExpanded] = useState(false);
  const expanded = !collapsed || hoverExpanded;
  const searchOpenRef = useRef(searchOpen);
  searchOpenRef.current = searchOpen;
  useEffect(() => {
    if (collapsed) setSearchOpen(false);
  }, [collapsed]);

  useEffect(() => {
    if (!collapsed) setHoverExpanded(false);
  }, [collapsed]);

  useEffect(() => {
    if (!mobileOpen) {
      setSearchOpen(false);
      return;
    }
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (searchOpenRef.current) setSearchOpen(false);
      else onCloseMobile();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      <aside
        onMouseEnter={() => {
          if (collapsed) setHoverExpanded(true);
        }}
        onMouseLeave={() => setHoverExpanded(false)}
        className={cn(
          "relative hidden shrink-0 transition-[width] ease-spring will-change-[width] motion-reduce:transition-none md:block",
          expanded ? "duration-500" : "duration-200",
          overlay ? "z-50 overflow-visible" : "overflow-hidden",
          expanded ? "w-[248px]" : "w-[50px]",
        )}
      >
        <div
          className={cn(
            "absolute inset-y-0 left-0 overflow-hidden transition-[width,box-shadow] ease-spring will-change-[width] motion-reduce:transition-none",
            expanded ? "duration-500" : "duration-200",
            overlay ? (expanded ? "w-[248px]" : "w-[50px]") : "w-full",
            "border-r border-[var(--rocko-border)]",
            overlay && expanded && "shadow-rocko-ambient",
          )}
        >
          <div
            className={cn(
              "absolute inset-y-0 left-0 w-[248px] transition-opacity ease-spring motion-reduce:transition-none",
              expanded ? "duration-500 opacity-100" : "pointer-events-none duration-150 opacity-0",
            )}
          >
            <SidebarContent
              {...props}
              white={overlay}
              onCollapse={onCollapse}
              searchOpen={searchOpen}
              onSearchOpen={() => setSearchOpen(true)}
              onSearchClose={() => setSearchOpen(false)}
            />
          </div>
          <div
            className={cn(
              "absolute inset-y-0 left-0 z-10 w-[50px] transition-opacity ease-spring motion-reduce:transition-none",
              expanded ? "pointer-events-none duration-500 opacity-0" : "duration-150 opacity-100",
            )}
          >
            <SidebarRail
              activeId={props.activeId}
              onNewChat={props.onNewChat}
              onExpand={() => onCollapse?.()}
              white={overlay}
            />
          </div>
        </div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            aria-label="Close chats"
            className="rocko-scrim-in absolute inset-0 bg-black/30 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Chats"
            className={cn(
              "rocko-drawer-in absolute inset-y-0 left-0 flex w-[min(292px,86vw)] flex-col pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-xl",
              overlay ? "bg-[var(--rocko-bg)]" : "bg-[var(--rocko-sidebar)]",
            )}
          >
            <SidebarContent
              {...props}
              white={overlay}
              onCloseMobile={onCloseMobile}
              searchOpen={searchOpen}
              onSearchOpen={() => setSearchOpen(true)}
              onSearchClose={() => setSearchOpen(false)}
            />
          </aside>
        </div>
      )}
    </>
  );
});
