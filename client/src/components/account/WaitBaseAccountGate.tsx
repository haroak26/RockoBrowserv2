import { useState } from "react";
import { Link } from "wouter";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/button";
import { stackPath } from "@/lib/stack-url";
import { UpgradeToRockoDialog } from "./UpgradeToRockoDialog";

/**
 * Shown inside the app shell when a WaitBase-only account opens a Rocko
 * workspace surface. WaitBase accounts can still use their account settings and
 * the WaitBase board; this panel is the bridge to the full product.
 */
export function WaitBaseAccountGate() {
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-6 py-12">
      <div className="w-full max-w-[440px] text-center">
        <span className="inline-flex h-6 items-center rounded-full bg-surface-hover px-2.5 text-[11px] font-semibold text-fg-muted">
          WaitBase account
        </span>
        <h1 className="mt-4 text-[20px] font-medium leading-tight text-foreground">
          This needs a Rocko account
        </h1>
        <p className="mt-2 text-[13.5px] leading-[1.7] text-fg-muted">
          You can upvote and comment on WaitBase right now. Upgrade once to
          create a workspace, submit a launch and take part in events.
        </p>
        <p className="mt-3 text-[12px] leading-[1.6] text-fg-subtle">
          The upgrade is permanent and keeps your votes and comments.
        </p>
        <div className="mt-6 flex flex-col items-center justify-center gap-2 sm:flex-row">
          <Button
            design="pill"
            size="sm"
            icon={ArrowUpRight}
            onClick={() => setUpgradeOpen(true)}
          >
            Upgrade to Rocko
          </Button>
          <Link href={stackPath("/home")} className="inline-flex">
            <Button design="pill-ghost" size="sm">
              Back to WaitBase
            </Button>
          </Link>
        </div>
      </div>
      <UpgradeToRockoDialog open={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
    </div>
  );
}
