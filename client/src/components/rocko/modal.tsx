import React, { useEffect } from "react";
import { cn } from "@/lib/utils";

/**
 * Centered modal in the Rocko idiom: scrim + 1px backdrop blur, hairline
 * border, 16px radius, modal shadow, spring entrance. Escape and backdrop
 * clicks close it.
 */
export function RockoModal({
  open,
  onClose,
  labelledBy,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  labelledBy?: string;
  className?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
    >
      <div
        className={cn(
          "relative w-full max-w-[440px] animate-rocko-modal-in rounded-[16px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-6 shadow-rocko-modal",
          className,
        )}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
