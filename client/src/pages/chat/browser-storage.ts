export interface BrowserStorageEstimate {
  quota: number;
  usage: number;
  available: number;
  persisted: boolean;
}

/**
 * Room needed to install LFM3-1.7B in the browser: the quantized weights plus
 * runtime and cache headroom.
 */
export const LFM3_1_7B_INSTALL_BYTES = 2_000_000_000;

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes === 0) return "0 B";
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1000)),
    UNITS.length - 1,
  );
  const value = bytes / 1000 ** exponent;
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${UNITS[exponent]}`;
}

export async function estimateBrowserStorage(): Promise<BrowserStorageEstimate | null> {
  if (typeof navigator === "undefined") return null;
  const storage = navigator.storage;
  if (!storage || typeof storage.estimate !== "function") return null;

  try {
    const estimate = await storage.estimate();
    const quota = Number(estimate.quota);
    const usage = Number(estimate.usage);
    if (!Number.isFinite(quota) || quota <= 0) return null;
    const safeUsage = Number.isFinite(usage) && usage > 0 ? usage : 0;
    let persisted = false;
    if (typeof storage.persisted === "function") {
      try {
        persisted = await storage.persisted();
      } catch {
        persisted = false;
      }
    }
    return {
      quota,
      usage: safeUsage,
      available: Math.max(0, quota - safeUsage),
      persisted,
    };
  } catch {
    return null;
  }
}
