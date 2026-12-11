import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import {
  ArrowUpRight,
  LogOut,
  Rocket,
  Settings,
} from "lucide-react";
import { useUser, useLogout } from "@/hooks/use-user";
import { useToast } from "@/hooks/use-toast";
import { isDevbaseAccount } from "@shared/accounts";
import { cn } from "@/lib/utils";
import { UpgradeToRockoDialog } from "@/components/account/UpgradeToRockoDialog";

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "D"
  );
}

/**
 * WaitBase header account menu. This is the only account surface on the board:
 * signed-in members can see their account kind, upgrade once, manage settings
 * or sign out.
 */
export function StackAccountMenu() {
  const { data: user } = useUser();
  const logout = useLogout();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const updatePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenuPosition({
      top: rect.bottom + 6,
      right: Math.max(16, window.innerWidth - rect.right),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onReflow = () => updatePosition();
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!user) return null;

  const devbase = isDevbaseAccount(user);
  const name = user.displayName?.trim() || user.username;
  const close = () => setOpen(false);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="Account menu"
        aria-expanded={open}
        aria-haspopup="menu"
        className={cn(
          "grid h-9 w-9 cursor-pointer place-items-center overflow-hidden rounded-full border border-border bg-surface-subtle text-[11.5px] font-semibold text-foreground transition-colors hover:bg-surface-hover",
          open && "bg-surface-hover",
        )}
      >
        {user.avatarUrl ? (
          <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          initials(name)
        )}
      </button>

      {open &&
        menuPosition &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={close} aria-hidden="true" />
            <div
              className="fixed z-50 w-[264px]"
              style={{ top: menuPosition.top, right: menuPosition.right }}
              role="menu"
              aria-label="Account"
            >
              <div className="overflow-hidden rounded-[14px] border border-border bg-background shadow-md">
                <div className="border-b border-border px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-[12.5px] font-semibold text-foreground">
                      {name}
                    </p>
                    <span className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-surface-hover px-2 text-[10.5px] font-semibold text-fg-muted">
                      {devbase ? "WaitBase" : "Rocko"}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11.5px] text-fg-subtle">{user.email}</p>
                </div>

                <div className="flex flex-col gap-1 p-1">
                  {devbase ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        close();
                        setUpgradeOpen(true);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium text-foreground transition-colors hover:bg-surface-hover"
                    >
                      <ArrowUpRight size={13} className="shrink-0 text-fg-muted" />
                      <span className="flex-1">Upgrade to Rocko</span>
                    </button>
                  ) : (
                    <Link
                      href="/workspaces/home"
                      role="menuitem"
                      onClick={close}
                      className="flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium text-foreground no-underline transition-colors hover:bg-surface-hover"
                    >
                      <Rocket size={13} className="shrink-0 text-fg-muted" />
                      <span className="flex-1">Submit a launch</span>
                    </Link>
                  )}

                  <Link
                    href="/account/profile"
                    role="menuitem"
                    onClick={close}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium text-foreground no-underline transition-colors hover:bg-surface-hover"
                  >
                    <Settings size={13} className="shrink-0 text-fg-muted" />
                    <span className="flex-1">Account settings</span>
                  </Link>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      close();
                      logout.mutate(undefined, {
                        onError: () =>
                          toast({
                            title: "Couldn't sign out",
                            description: "Try again in a moment.",
                            variant: "destructive",
                          }),
                      });
                    }}
                    disabled={logout.isPending}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium text-foreground transition-colors hover:bg-surface-hover disabled:cursor-default disabled:opacity-60"
                  >
                    <LogOut size={13} className="shrink-0 text-fg-muted" />
                    <span className="flex-1">Sign out</span>
                  </button>
                </div>
              </div>
            </div>
          </>,
          document.body,
        )}

      <UpgradeToRockoDialog open={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
    </div>
  );
}
