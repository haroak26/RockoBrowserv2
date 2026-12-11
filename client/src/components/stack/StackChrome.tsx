import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export type LaunchTab = "home" | "browse" | "top" | "newsletter" | "search";

export const LAUNCH_TABS: { id: LaunchTab; labelKey: string }[] = [
  { id: "home", labelKey: "tabs.home" },
  { id: "browse", labelKey: "tabs.browse" },
  { id: "top", labelKey: "tabs.top" },
  { id: "newsletter", labelKey: "tabs.newsletter" },
  { id: "search", labelKey: "tabs.search" },
];

export function isLaunchTab(value: string | null): value is LaunchTab {
  return LAUNCH_TABS.some((tab) => tab.id === value);
}

export function StackTabs({
  active,
  onChange,
  className,
}: {
  active: LaunchTab | null;
  onChange: (tab: LaunchTab) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={cn("flex items-center gap-5 md:gap-6", className)}
      role="tablist"
      aria-label="WaitBase views"
    >
      {LAUNCH_TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          onClick={() => onChange(tab.id)}
          className={cn(
            "shrink-0 text-[14px] font-[550] leading-[20px] transition-colors md:text-[14.5px]",
            active === tab.id
              ? "text-foreground"
              : "text-fg-muted hover:text-foreground",
          )}
        >
          {t(tab.labelKey)}
        </button>
      ))}
    </div>
  );
}

export function StackSearch({
  value,
  onChange,
  onSubmit,
  autoFocus = false,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  autoFocus?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const input = (
    <label className="relative flex h-9 w-full items-center">
      <Search
        aria-hidden
        className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-fg-muted"
        strokeWidth={2}
      />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t("search.placeholder")}
        aria-label={t("search.placeholder")}
        autoFocus={autoFocus}
        className="stack-search-input h-9 w-full rounded-full border border-border bg-transparent pl-9 pr-4 text-[13px] font-medium leading-none text-foreground outline-none transition-colors placeholder:text-fg-muted focus:border-border-strong focus:bg-transparent"
      />
    </label>
  );

  if (onSubmit) {
    return (
      <form
        className={cn("flex", className)}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        {input}
      </form>
    );
  }

  return <div className={cn("flex", className)}>{input}</div>;
}
