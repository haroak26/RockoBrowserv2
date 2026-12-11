import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { SettingsRow, SettingsSection } from "@/components/settings-ui";
import { Button } from "@/components/button";
import { cn } from "@/lib/utils";
import { isDevbaseAccount } from "@shared/accounts";
import { UpgradeToRockoDialog } from "./UpgradeToRockoDialog";

function AccountBadge({ kind }: { kind: "devbase" | "rocko" }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center rounded-full px-2 text-[11px] font-semibold",
        kind === "devbase"
          ? "bg-surface-hover text-fg-muted"
          : "bg-brand/10 text-brand",
      )}
    >
      {kind === "devbase" ? "WaitBase" : "Rocko"}
    </span>
  );
}

export function AccountKindSection({
  user,
}: {
  user: { accountKind?: string | null } | null | undefined;
}) {
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const devbase = isDevbaseAccount(user);

  return (
    <>
      <SettingsSection cardless title="Account Type">
        <SettingsRow
          label={<span className="flex items-center gap-2">Your account <AccountBadge kind={devbase ? "devbase" : "rocko"} /></span>}
          description={
            devbase
              ? "Upvote, comment and follow launches on WaitBase."
              : "Full access to workspaces, launches, communities and events."
          }
        >
          {devbase && (
            <Button
              design="pill-secondary"
              size="xs"
              icon={ArrowUpRight}
              onClick={() => setUpgradeOpen(true)}
            >
              Upgrade to Rocko
            </Button>
          )}
        </SettingsRow>
        {devbase ? (
          <div className="py-[12px] text-[12px] leading-[1.6] text-fg-warm">
            A Rocko account is required to submit a launch, create a workspace
            or take part in events. Upgrading is permanent and keeps your votes
            and comments.
          </div>
        ) : (
          <div className="py-[12px] text-[12px] leading-[1.6] text-fg-warm">
            Rocko accounts cannot be switched back to WaitBase accounts.
          </div>
        )}
      </SettingsSection>
      <UpgradeToRockoDialog open={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
    </>
  );
}
