import { useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { StackWordmark } from "@/components/stack/StackWordmark";

const DISMISS_KEY = "stack:home-intro-dismissed";

export function StackHomeIntro() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem(DISMISS_KEY) !== "1";
  });

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Private mode can block storage; dismissing still works for this visit.
    }
  };

  return (
    <div className="relative mb-8 w-full overflow-hidden rounded-[10px] bg-[#0A0A0A] text-white">
      <div className="flex min-h-[190px] flex-col items-start justify-center px-5 py-7 pr-12 md:min-h-[218px] md:px-8 md:py-9">
        <StackWordmark tone="inverse" className="h-7 shrink-0" />
        <h2 className="mt-5 max-w-xl font-display text-[21px] font-medium leading-[1.15] tracking-[-0.03em] text-white md:text-[24px]">
          {t("homeIntro.headline")}
        </h2>
        <p className="mt-2 max-w-lg text-[13px] font-normal leading-[1.65] text-white/60 md:text-[14px]">
          {t("homeIntro.body")}
        </p>
        <div className="mt-5 flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-white/10 pt-3 text-[10.5px] font-medium text-white/40">
          <span>{t("homeIntro.launches")}</span>
          <span aria-hidden className="h-2.5 w-px bg-white/15" />
          <span>{t("homeIntro.waitlists")}</span>
          <span aria-hidden className="h-2.5 w-px bg-white/15" />
          <span>{t("homeIntro.earlyAccess")}</span>
          <span className="ml-auto hidden text-white/25 sm:inline">
            {t("homeIntro.updated")}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={dismiss}
        aria-label={t("homeIntro.dismiss")}
        className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full text-white/90 transition-colors hover:text-white"
      >
        <X size={13} strokeWidth={2} />
      </button>
    </div>
  );
}
