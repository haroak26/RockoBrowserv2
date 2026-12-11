import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Settings01Icon } from "@hugeicons/core-free-icons";
import { useTranslation } from "react-i18next";
import { OpenDropdown } from "@/components/open-dropdown";
import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import {
  applyStackTheme,
  getStackTheme,
  onStackThemeChange,
  setStackTheme,
  type StackTheme,
} from "@/lib/stack-theme";
import { cn } from "@/lib/utils";

const THEME_VALUES: StackTheme[] = ["light", "dark", "system"];

export function StackPreferences() {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"appearance" | "language">("appearance");
  const [theme, setTheme] = useState<StackTheme>(() => getStackTheme());
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    applyStackTheme(theme);
    return onStackThemeChange((next) => setTheme(next));
  }, [theme]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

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

  const close = () => setOpen(false);

  const changeTheme = (next: StackTheme) => {
    setTheme(next);
    setStackTheme(next);
    close();
  };

  const changeLanguage = (language: string) => {
    void i18n.changeLanguage(language);
    close();
  };

  return (
    <div className="relative">
      <OpenDropdown
        ref={triggerRef}
        open={open}
        onClick={() => setOpen((value) => !value)}
        chevron={false}
        aria-label={t("preferences.title")}
        className="h-9 w-9 justify-center !rounded-none !bg-transparent p-0 text-fg-muted hover:!bg-transparent hover:text-foreground"
      >
        <HugeiconsIcon
          icon={Settings01Icon}
          size={16}
          strokeWidth={2}
          className="origin-center transition-transform duration-turn ease-turn"
          style={{ transform: `rotate(${open ? -90 : 0}deg)` }}
        />
      </OpenDropdown>

      {open &&
        menuPosition &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={close} aria-hidden="true" />
            <div
              className="fixed z-50 w-[240px]"
              style={{ top: menuPosition.top, right: menuPosition.right }}
            >
              <div className="rounded-[14px] border border-border bg-background p-1 shadow-md">
                <div className="grid grid-cols-2 gap-1 rounded-[10px] bg-surface-hover p-1">
                  {(["appearance", "language"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setTab(value)}
                      className={cn(
                        "h-7 rounded-[7px] text-[11.5px] font-medium transition-colors",
                        tab === value
                          ? "bg-background text-foreground shadow-sm"
                          : "text-fg-muted hover:text-foreground",
                      )}
                    >
                      {t(`preferences.${value}`)}
                    </button>
                  ))}
                </div>

                <div className="mt-1 flex flex-col gap-1">
                  {tab === "appearance" &&
                    THEME_VALUES.map((value) => (
                      <button
                        key={value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={theme === value}
                        onClick={() => changeTheme(value)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium transition-colors",
                          theme === value
                            ? "bg-surface-hover text-foreground"
                            : "text-fg-soft hover:bg-surface-hover",
                        )}
                      >
                        <span className="flex-1">{t(`preferences.${value}`)}</span>
                        {theme === value && (
                          <Check size={13} className="shrink-0 text-fg-muted" />
                        )}
                      </button>
                    ))}

                  {tab === "language" &&
                    SUPPORTED_LANGUAGES.map((language) => (
                      <button
                        key={language.code}
                        type="button"
                        role="menuitemradio"
                        aria-checked={i18n.language === language.code}
                        onClick={() => changeLanguage(language.code)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium transition-colors",
                          i18n.language === language.code
                            ? "bg-surface-hover text-foreground"
                            : "text-fg-soft hover:bg-surface-hover",
                        )}
                      >
                        <span className="flex-1">{language.label}</span>
                        {i18n.language === language.code && (
                          <Check size={13} className="shrink-0 text-fg-muted" />
                        )}
                      </button>
                    ))}
                </div>
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
