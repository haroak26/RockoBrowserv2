import { AlertTriangle, Info, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export function NoticeBar({
  level,
  text,
}: {
  level: "info" | "warning" | "error";
  text: string;
}) {
  const Icon = level === "error" ? ShieldAlert : level === "warning" ? AlertTriangle : Info;
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-[10px] border px-3 py-2 text-[12px] leading-[1.5]",
        level === "error" &&
          "border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] text-[var(--rocko-danger-text)]",
        level === "warning" &&
          "border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)] text-[var(--rocko-warning-text)]",
        level === "info" &&
          "border-[var(--rocko-line)] bg-[var(--rocko-hover-fill)] text-[var(--rocko-mid-soft)]",
      )}
    >
      <Icon className="mt-[1px] size-3.5 shrink-0" strokeWidth={1.8} />
      <span className="min-w-0 flex-1">{text}</span>
    </div>
  );
}
