import React, { useState } from "react";
import { useLocation } from "wouter";
import { HugeiconsIcon } from "@hugeicons/react";
import { Logout01Icon } from "@hugeicons/core-free-icons";
import { RockoLogoMark } from "@/components/RockoLogo";
import { ADMIN_NAV_SECTIONS } from "@/components/internal/admin-nav";
import { useLogout } from "@/hooks/use-user";
import { useIdleTimeout } from "@/hooks/use-idle-timeout";
import { useIsMobile } from "@/hooks/use-mobile";
import type { InternalSession } from "@/hooks/use-internal";
import { cn } from "@/lib/utils";

const SIDEBAR_W = 240;
const ADMIN_IDLE_MS = 5 * 60 * 1000;

function activeNavId(location: string): string {
  if (location.startsWith("/private/admin/users/new")) return "create";
  if (location.startsWith("/private/admin/users")) return "users";
  if (location.startsWith("/private/admin/access-codes")) return "access-codes";
  if (location.startsWith("/private/admin/workspaces")) return "projects";
  if (location.startsWith("/private/admin/signins")) return "signins";
  if (location.startsWith("/private/admin/audit")) return "audit";
  if (location === "/private/admin" || location === "/private/admin/") return "overview";
  return "";
}

function SidebarNav({ session, onNavigate }: { session: InternalSession; onNavigate?: () => void }) {
  const [location, navigate] = useLocation();
  const active = activeNavId(location);
  const logout = useLogout();

  return (
    <div className="flex h-full flex-col bg-background">
      <div className="flex h-[52px] shrink-0 items-center gap-2 px-4">
        <RockoLogoMark size={20} />
        <span className="truncate text-[12.5px] font-semibold tracking-[0.02em] text-foreground">Rocko Admin</span>
      </div>
      <div className="shrink-0 h-px bg-[hsl(var(--surface-hover))]" />

      <nav className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">
        {ADMIN_NAV_SECTIONS.map((section, sectionIndex) => (
          <div key={section.id} className={sectionIndex > 0 ? "mt-3" : undefined}>
            {sectionIndex > 0 && <div className="h-px bg-[hsl(var(--surface-hover))] -mx-2" />}
            <div className="pt-3">
              <div className="flex flex-col space-y-1">
                {section.items.map((item) => {
                  const isActive = active === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => {
                        onNavigate?.();
                        navigate(item.href);
                      }}
                      className={cn(
                        "group flex h-[32px] w-full items-center gap-2 rounded-[10px] border-none px-2.5 text-left text-[13px] font-medium transition-colors duration-100",
                        isActive ? "bg-surface-hover text-fg-strong" : "text-fg-muted hover:bg-surface-hover hover:text-foreground",
                      )}
                    >
                      <HugeiconsIcon
                        icon={item.icon}
                        size={16}
                        strokeWidth={2}
                        className={cn("shrink-0", isActive ? "text-fg-strong" : "text-fg-muted group-hover:text-foreground")}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ))}
      </nav>

      <div className="shrink-0 px-2 pb-3">
        <div className="h-px bg-[hsl(var(--surface-hover))] -mx-2" />
        <div className="mt-2 flex items-center gap-2.5 rounded-[10px] px-2.5 py-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground text-[12px] font-bold text-background">
            {(session.user.displayName || session.user.email || "?").slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold text-foreground">
              {session.user.displayName || session.user.username}
            </span>
            <span className="block truncate text-[11px] font-medium text-fg-muted">{session.admin.email ?? "email not set"}</span>
          </span>
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            disabled={logout.isPending}
            onClick={() => {
              logout.mutate(undefined, {
                onSettled: () => {
                  onNavigate?.();
                  navigate("/auth/login");
                },
              });
            }}
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none text-fg-muted transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            <HugeiconsIcon icon={Logout01Icon} size={15} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function InternalShell({ session, children }: { session: InternalSession; children: React.ReactNode }) {
  const isMobile = useIsMobile();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [, navigate] = useLocation();
  const logout = useLogout();

  useIdleTimeout(ADMIN_IDLE_MS, () => {
    logout.mutate(undefined, {
      onSettled: () => navigate("/auth/login"),
    });
  });

  return (
    <div className="lds-app-shell flex h-dvh flex-col overflow-hidden bg-background">
      <div className="flex min-h-0 flex-1 mobile-body-row">
        {!isMobile && (
          <aside className="h-full shrink-0" style={{ width: SIDEBAR_W, minWidth: SIDEBAR_W }}>
            <SidebarNav session={session} />
          </aside>
        )}

        <div className="flex min-h-0 flex-1 flex-col">
          {isMobile && (
            <div className="flex h-[48px] shrink-0 items-center gap-3 px-5">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open menu"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none text-foreground transition-colors hover:bg-surface-hover"
              >
                <div className="flex h-[10px] w-4 flex-col justify-between">
                  <span className="block h-[2px] w-4 rounded-full bg-current" />
                  <span className="block h-[2px] w-4 rounded-full bg-current" />
                </div>
              </button>
              <RockoLogoMark size={18} />
              <span className="text-[12.5px] font-semibold tracking-[0.02em] text-foreground">Rocko Admin</span>
            </div>
          )}

          <main className="flex-1 min-w-0 min-h-0 md:overflow-hidden flex flex-col bg-page">
            {children}
          </main>
        </div>
      </div>

      {isMobile && mobileOpen && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-transparent backdrop-blur-sm animate-fade-in" onClick={() => setMobileOpen(false)} />
          <div className="relative flex h-full w-[240px] animate-slide-in-left flex-col bg-background">
            <div className="min-h-0 flex-1 overflow-hidden">
              <SidebarNav session={session} onNavigate={() => setMobileOpen(false)} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
