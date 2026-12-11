import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import {
  estimateBrowserStorage,
  formatBytes,
  LFM3_1_7B_INSTALL_BYTES,
  type BrowserStorageEstimate,
} from "./browser-storage";

export function BrowserStorageBadge({ className }: { className?: string }) {
  const [estimate, setEstimate] = useState<BrowserStorageEstimate | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const next = await estimateBrowserStorage();
      if (active) setEstimate(next);
    };
    void refresh();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  if (!estimate) return null;

  const availableGb = Math.max(0, Math.floor(estimate.available / 1_000_000_000));
  const safeToInstall = estimate.available >= LFM3_1_7B_INSTALL_BYTES;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center tabular-nums text-[12px] font-semibold leading-none",
        safeToInstall ? "text-[var(--rocko-success-text)]" : "text-[var(--rocko-danger-text)]",
        className,
      )}
      title={`${formatBytes(estimate.available)} free of ${formatBytes(estimate.quota)} browser storage. ${
        safeToInstall
          ? "Enough room to install LFM3-1.7B locally."
          : "Not enough room to install LFM3-1.7B locally."
      }`}
    >
      {availableGb} GB
    </span>
  );
}
