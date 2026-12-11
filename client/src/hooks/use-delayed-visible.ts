import { useEffect, useState } from "react";

/**
 * Keeps a loading state invisible for a short grace period. Fast navigations
 * finish before the delay elapses, so no spinner or skeleton ever flashes;
 * genuinely slow loads still get a full loading treatment after the delay.
 */
export function useDelayedVisible(visible: boolean, delayMs = 250): boolean {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!visible) {
      setShown(false);
      return;
    }
    if (delayMs <= 0) {
      setShown(true);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [visible, delayMs]);

  return visible && shown;
}
