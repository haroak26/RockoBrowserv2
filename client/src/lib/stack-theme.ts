import { isStackHost } from "./stack-url";

export type StackTheme = "light" | "dark" | "system";

const STACK_THEME_KEY = "stack:theme";
const STACK_THEME_EVENT = "stack:theme-change";

export function isStackSurface(pathname: string): boolean {
  if (typeof window !== "undefined" && isStackHost(window.location.hostname)) {
    return true;
  }
  return (
    pathname === "/devbase" ||
    pathname.startsWith("/devbase/") ||
    pathname === "/stack" ||
    pathname.startsWith("/stack/") ||
    /^\/(?:launchboard|waitline)(?:\/|$)/.test(pathname)
  );
}

export function getStackTheme(): StackTheme {
  if (typeof window === "undefined") return "system";
  const stored = window.localStorage.getItem(STACK_THEME_KEY);
  return stored === "light" || stored === "dark" || stored === "system"
    ? stored
    : "system";
}

function isDark(theme: StackTheme): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function applyStackTheme(theme: StackTheme): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", isDark(theme));
}

export function setStackTheme(theme: StackTheme): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STACK_THEME_KEY, theme);
  applyStackTheme(theme);
  window.dispatchEvent(new CustomEvent(STACK_THEME_EVENT, { detail: theme }));
}

export function onStackThemeChange(listener: (theme: StackTheme) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    listener((event as CustomEvent<StackTheme>).detail ?? getStackTheme());
  };
  window.addEventListener(STACK_THEME_EVENT, handler);
  return () => window.removeEventListener(STACK_THEME_EVENT, handler);
}
