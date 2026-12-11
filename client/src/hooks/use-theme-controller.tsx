import { useEffect } from "react";
import { useLocation } from "wouter";
import { useUser } from "@/hooks/use-user";
import {
  applyStackTheme,
  getStackTheme,
  isStackSurface,
  onStackThemeChange,
} from "@/lib/stack-theme";

function isAuthRoute(path: string): boolean {
  return path.startsWith("/auth/");
}

function isMarketingRoute(path: string): boolean {
  if (path.startsWith("/workspace") || path.startsWith("/project")) return false;
  if (path.startsWith("/review")) return false;
  if (path.startsWith("/bot")) return false;
  if (path.startsWith("/account")) return false;
  if (path.startsWith("/create/")) return false;
  if (path.startsWith("/private")) return false;
  // The board editor, feedback, roadmap, changelog and analytics pages all
  // live in the app shell. The visitor-facing member sign-in lives under
  // /c/:slug/auth and stays on the branded light page.
  if (path.startsWith("/boards") || path.startsWith("/community")) return false;
  if (path === "/admin" || path.startsWith("/admin/") && path !== "/admin/login") return false;
  if (isAuthRoute(path)) return false;
  return true;
}

export function ThemeController() {
  const [location] = useLocation();
  const { data: user, isLoading } = useUser();

  useEffect(() => {
    const root = document.documentElement;
    const isMarketing = isMarketingRoute(location);

    if (isAuthRoute(location)) {
      root.classList.remove("dark", "marketing-dark");
      return;
    }

    if (isMarketing) {
      if (isStackSurface(location)) {
        applyStackTheme(getStackTheme());
        const mq = window.matchMedia("(prefers-color-scheme: dark)");
        const onSystemChange = () => {
          if (getStackTheme() === "system") applyStackTheme("system");
        };
        mq.addEventListener("change", onSystemChange);
        const unsubscribe = onStackThemeChange((next) => applyStackTheme(next));
        return () => {
          unsubscribe();
          mq.removeEventListener("change", onSystemChange);
        };
      }
      root.classList.remove("dark", "marketing-dark");
      return;
    }

    root.classList.remove("marketing-dark");

    if (isLoading) return;

    const theme = user?.theme || "system";

    if (theme === "dark") {
      root.classList.add("dark");
    } else if (theme === "light") {
      root.classList.remove("dark");
    } else {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.matches) {
        root.classList.add("dark");
      } else {
        root.classList.remove("dark");
      }
      const handler = (e: MediaQueryListEvent) => {
        if (e.matches) root.classList.add("dark");
        else root.classList.remove("dark");
      };
      mq.addEventListener("change", handler);
      return () => mq.removeEventListener("change", handler);
    }
  }, [location, user?.theme, isLoading]);

  return null;
}
