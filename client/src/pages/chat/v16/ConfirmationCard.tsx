import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import type { PendingAction } from "@shared/rocko-v16/events";
import { Button } from "@/components/button";
import { StatusPill } from "@/components/rocko";

export function ConfirmationCard({
  action,
  onApprove,
  onCancel,
}: {
  action: PendingAction;
  onApprove: () => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-3.5 shadow-xs">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-[7px] bg-[var(--rocko-warning-tint)] text-[var(--rocko-warning-text)]">
          <ShieldAlert className="size-3.5" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[13px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
              {action.display.titleDone ?? action.display.title}
            </h3>
            <StatusPill tone={action.risk === "destructive" ? "danger" : "warning"}>
              {action.risk === "destructive" ? "Destructive" : "Needs approval"}
            </StatusPill>
          </div>
          {action.fields.length > 0 && (
            <dl className="mt-2.5 space-y-1.5">
              {action.fields.map((field, index) => (
                <div key={`${field.label}-${index}`} className="flex min-w-0 gap-2 text-[12px] leading-[1.5]">
                  <dt className="w-[110px] shrink-0 text-[var(--rocko-muted)]">{field.label}</dt>
                  <dd className="min-w-0 flex-1 break-words text-[var(--rocko-ink-soft)]">{field.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button
              design="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void run(onCancel)}
            >
              Cancel
            </Button>
            <Button
              design={action.risk === "destructive" ? "destructive" : "primary"}
              size="sm"
              isLoading={busy}
              onClick={() => void run(onApprove)}
            >
              Approve
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
