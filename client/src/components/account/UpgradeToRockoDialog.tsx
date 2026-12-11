import { useState } from "react";
import { ArrowUpRight, Check } from "lucide-react";
import { ModalCard } from "@/components/ds";
import { Button } from "@/components/button";
import { useUpgradeToRocko } from "@/hooks/use-upgrade-to-rocko";
import { useToast } from "@/hooks/use-toast";

const BENEFITS = [
  "Create a workspace and manage waitlists",
  "Submit launches to WaitBase",
  "Take part in events",
];

/**
 * One-way account upgrade confirmation. The dialog disappears from the UI once
 * the account is Rocko; the server also has no downgrade route.
 */
export function UpgradeToRockoDialog({
  open,
  onClose,
  onUpgraded,
  destination = "/workspaces/home",
}: {
  open: boolean;
  onClose: () => void;
  /** Override the post-upgrade navigation; defaults to Rocko onboarding. */
  onUpgraded?: () => void;
  destination?: string;
}) {
  const upgrade = useUpgradeToRocko();
  const { toast } = useToast();
  const [error, setError] = useState("");

  const close = () => {
    if (upgrade.isPending) return;
    setError("");
    onClose();
  };

  const confirm = () => {
    if (upgrade.isPending) return;
    setError("");
    upgrade.mutate(undefined, {
      onSuccess: (result) => {
        toast({
          title: result.upgraded ? "You're on Rocko" : "Already a Rocko account",
          description: result.upgraded
            ? "Finish setting up your workspace to submit launches."
            : "This account already has full Rocko access.",
          variant: "success",
        });
        if (onUpgraded) {
          onUpgraded();
          return;
        }
        window.location.assign(destination);
      },
      onError: (err) => {
        setError(err instanceof Error ? err.message : "Failed to upgrade the account");
      },
    });
  };

  return (
    <ModalCard
      open={open}
      onClose={close}
      size="sm"
      title="Upgrade to a Rocko account?"
      description="WaitBase accounts can upvote and comment. A Rocko account adds the product workspace, launches and events."
      footer={
        <>
          <Button
            design="pill-ghost"
            size="sm"
            type="button"
            disabled={upgrade.isPending}
            onClick={close}
          >
            Cancel
          </Button>
          <Button
            design="pill"
            size="sm"
            type="button"
            icon={ArrowUpRight}
            isLoading={upgrade.isPending}
            onClick={confirm}
          >
            Upgrade account
          </Button>
        </>
      }
    >
      <ul className="space-y-2.5">
        {BENEFITS.map((benefit) => (
          <li key={benefit} className="flex items-start gap-2.5 text-[13px] leading-[1.6] text-fg-muted">
            <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-surface-hover text-foreground">
              <Check size={10} strokeWidth={3} />
            </span>
            {benefit}
          </li>
        ))}
        <li className="flex items-start gap-2.5 text-[13px] leading-[1.6] text-fg-muted">
          <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-surface-hover text-foreground">
            <Check size={10} strokeWidth={3} />
          </span>
          Your WaitBase votes and comments stay with the same account.
        </li>
      </ul>
      <p className="mt-4 rounded-[8px] bg-surface-subtle px-3 py-2 text-[12px] leading-[1.55] text-fg-warm">
        This change is permanent. Rocko accounts cannot be switched back to a
        WaitBase account.
      </p>
      {error && <p className="mt-3 text-[12px] font-medium text-danger">{error}</p>}
    </ModalCard>
  );
}
