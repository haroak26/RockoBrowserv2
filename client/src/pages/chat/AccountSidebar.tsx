import { useEffect } from "react";
import { useLocation } from "wouter";
import {
  Activity,
  AlertTriangle,
  Database,
  MonitorSmartphone,
  Palette,
  Plug,
  Shield,
  User,
} from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { defaultAvatarUrl } from "@shared/avatar";
import { IconButton } from "@/components/button";
import { useUser } from "@/hooks/use-user";
import { cn } from "@/lib/utils";

interface AccountSidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const TAB_ROW =
  "group flex h-[34px] w-full select-none items-center gap-[9px] rounded-[10px] px-[9px] text-left font-sans text-[13.5px] font-normal leading-[16px] tracking-[-0.01em] transition-colors duration-150 max-md:h-[40px]";
const TAB_IDLE =
  "text-[var(--rocko-muted)] hover:bg-[var(--rocko-sidebar-deep)] hover:text-[var(--rocko-fg)] active:bg-[var(--rocko-sidebar-deep)] active:text-[var(--rocko-fg)]";
const TAB_ACTIVE = "bg-[var(--rocko-sidebar-deep)] text-[var(--rocko-fg)]";

const NAV = [
  { href: "/account/profile", label: "Profile", icon: User },
  { href: "/account/sessions", label: "Sessions", icon: MonitorSmartphone },
  { href: "/account/security", label: "Security", icon: Shield },
  { href: "/build/connectors", label: "Connectors", icon: Plug, dividerBefore: true },
  { href: "/build/customize", label: "Customize", icon: Palette },
  { href: "/account/data", label: "Data & privacy", icon: Database, dividerBefore: true },
  { href: "/account/audit", label: "Activity", icon: Activity },
  { href: "/account/actions", label: "Danger zone", icon: AlertTriangle, dividerBefore: true },
] as const;

function NavRow({
  label,
  icon: Icon,
  active,
  onClick,
}: {
  label: string;
  icon: typeof User;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(TAB_ROW, active ? TAB_ACTIVE : TAB_IDLE)}
    >
      <span
        className={cn(
          "grid size-[16px] shrink-0 place-items-center transition-colors",
          active
            ? "text-[var(--rocko-fg)]"
            : "text-[var(--rocko-muted)] group-hover:text-[var(--rocko-fg)]",
        )}
      >
        <Icon size={16} strokeWidth={1.8} />
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

function AccountSidebarContent({ onCloseMobile }: { onCloseMobile?: () => void }) {
  const [location, navigate] = useLocation();
  const { data: user } = useUser();
  const accountName =
    user?.displayName?.trim() || user?.username || user?.email?.split("@")[0] || "Account";
  const accountHandle = user?.username ? `@${user.username}` : user?.email ?? "";
  const avatar = user
    ? user.avatarUrl || defaultAvatarUrl(user.username || user.email || accountName)
    : null;

  const go = (href: string) => {
    onCloseMobile?.();
    navigate(href);
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-[var(--rocko-sidebar)]">
      <div className="flex h-[52px] shrink-0 items-center gap-2 pl-4 pr-2.5">
        <button
          type="button"
          onClick={() => go("/build")}
          aria-label="New chat"
          className="flex min-w-0 flex-1 cursor-pointer items-center text-left"
        >
          <img
            src="/brand/rocko-logo-full.png"
            alt="Rocko"
            draggable={false}
            className="h-[18px] w-auto shrink-0 select-none"
          />
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          {onCloseMobile ? (
            <IconButton
              design="ghost"
              size="sm"
              aria-label="Close account menu"
              title="Close account menu"
              className="rounded-[8px] text-[var(--rocko-muted)] hover:bg-[var(--rocko-sidebar-deep)] hover:text-[var(--rocko-fg)] max-md:h-10 max-md:w-10"
              onClick={onCloseMobile}
            >
              <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.8} />
            </IconButton>
          ) : null}
        </div>
      </div>

      <div
        aria-hidden
        className="mx-2.5 h-px shrink-0 rounded-full bg-[var(--rocko-sidebar-line)]"
      />

      <nav aria-label="Account" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 pt-2">
        <div className="flex flex-col gap-2.5">
          {NAV.map((item) => {
            const active =
              item.href === "/build/connectors"
                ? location === "/build/connectors" ||
                  location.startsWith("/build/connectors/") ||
                  location === "/build/skills" ||
                  location.startsWith("/build/skills/")
                : location === item.href || location.startsWith(`${item.href}/`);
            return (
              <div key={item.href} className="contents">
                {"dividerBefore" in item && item.dividerBefore ? (
                  <div
                    aria-hidden
                    className="mx-1 h-px bg-[var(--rocko-sidebar-line)]"
                  />
                ) : null}
                <NavRow
                  label={item.label}
                  icon={item.icon}
                  active={active}
                  onClick={() => go(item.href)}
                />
              </div>
            );
          })}
        </div>
      </nav>

      <div
        aria-hidden
        className="mx-2.5 mt-auto h-px shrink-0 rounded-full bg-[var(--rocko-sidebar-line)]"
      />
      <div className="shrink-0 p-2">
        <button
          type="button"
          onClick={() => go("/account/profile")}
          className="flex w-full select-none items-center gap-2.5 rounded-[10px] px-2 py-2 text-left transition-colors duration-150 hover:bg-[var(--rocko-sidebar-deep)]"
        >
          {avatar ? (
            <img src={avatar} alt="" className="size-[30px] shrink-0 rounded-[8px] object-cover" />
          ) : (
            <span className="grid size-[30px] shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-sidebar-deep)] text-[var(--rocko-muted)]">
              <User size={15} strokeWidth={1.8} />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-semibold leading-[15px] text-[var(--rocko-fg)]">
              {accountName}
            </span>
            {accountHandle ? (
              <span className="mt-px block truncate text-[10.5px] font-medium leading-[14px] text-[var(--rocko-muted)]">
                {accountHandle}
              </span>
            ) : null}
          </span>
        </button>
      </div>
    </div>
  );
}

export function AccountSidebar({ mobileOpen, onCloseMobile }: AccountSidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseMobile();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      <aside className="relative hidden w-[280px] shrink-0 overflow-hidden md:block">
        <div className="absolute inset-y-0 left-0 w-[280px]">
          <AccountSidebarContent />
        </div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            aria-label="Close account menu"
            className="rocko-scrim-in absolute inset-0 bg-black/30 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Account menu"
            className="rocko-drawer-in absolute inset-y-0 left-0 flex w-[min(292px,86vw)] flex-col bg-[var(--rocko-sidebar)] pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-xl"
          >
            <AccountSidebarContent onCloseMobile={onCloseMobile} />
          </aside>
        </div>
      )}
    </>
  );
}
