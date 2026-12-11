import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Lock } from "lucide-react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Rocket01Icon, UserAdd01Icon } from "@hugeicons/core-free-icons";
import { ReviewPageShell } from "@/components/review/bits";
import { Button } from "@/components/button";
import { ModalCard } from "@/components/ds";
import { useQueryClient } from "@tanstack/react-query";
import { useProject } from "@/contexts/project-context";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type StageId = "collect" | "live";

type Capability = {
  title: string;
  detail: string;
  unlocksIn?: StageId;
};

type StageMeta = {
  name: string;
  icon: IconSvgElement;
  short: string;
  body: string;
  can: Capability[];
  cannot: Capability[];
  lockedTitle: string;
};

const STAGE_ORDER: StageId[] = ["collect", "live"];

const STAGE_META: Record<StageId, StageMeta> = {
  collect: {
    name: "Collect",
    icon: UserAdd01Icon,
    short: "Collect signups and launch to waitlist subscribers.",
    body:
      "Your waitlist is live. You can launch the community to waitlist subscribers or keep it private while you collect. Everything you collect here carries into Live.",
    can: [
      {
        title: "Publish a waitlist page",
        detail: "Collect emails with double opt-in on your own link.",
      },
      {
        title: "Run referrals and rewards",
        detail: "Move members up the queue when they bring a friend.",
      },
      {
        title: "Post owner updates",
        detail: "Publish updates, changelog entries and a roadmap while the board stays read-only.",
      },
      {
        title: "Launch to waitlist subscribers",
        detail: "A public Collect board is limited to your waitlist until you go live.",
      },
      {
        title: "Use your own domain",
        detail: "Brand every public page with your domain, logo and colour.",
      },
      {
        title: "Export your members",
        detail: "Download your confirmed list at any time.",
      },
    ],
    cannot: [
      {
        title: "Open the community to everyone",
        detail: "A public board is limited to waitlist subscribers until Live.",
        unlocksIn: "live",
      },
      {
        title: "Open the feedback board",
        detail: "Ideas, votes and statuses arrive once you're live.",
        unlocksIn: "live",
      },
      {
        title: "Publish a public roadmap",
        detail: "The roadmap stays inside the workspace until Live.",
        unlocksIn: "live",
      },
    ],
    lockedTitle: "Not yet",
  },
  live: {
    name: "Live",
    icon: Rocket01Icon,
    short: "Ship the product and open a public community to everyone.",
    body:
      "A public community opens to everyone; keep it private for invited members. Waitlists keep their pages, forms, referrals and analytics.",
    can: [
      {
        title: "Run a community",
        detail: "Open the board to everyone, or keep it private for invited members.",
      },
      {
        title: "Turn on member posting",
        detail: "Members start conversations, reply and vote.",
      },
      {
        title: "Run the feedback loop",
        detail: "Collect ideas, vote, set status and ship.",
      },
      {
        title: "Publish roadmap and changelog",
        detail: "Show members what is coming and what shipped.",
      },
      {
        title: "Keep collecting waitlist signups",
        detail: "Waitlists keep their pages, forms, referral positions and analytics in Live.",
      },
      {
        title: "Award founding badges",
        detail: "Early members keep permanent recognition.",
      },
    ],
    cannot: [
      {
        title: "Reopen a permanently closed waitlist",
        detail: "Closing is permanent; create a new waitlist instead.",
      },
    ],
    lockedTitle: "Permanent",
  },
};

function initialStage(stage: string | null | undefined): StageId {
  return stage === "live" ? "live" : "collect";
}

function StageTile({
  stage,
  current,
  onMove,
  disabled = false,
}: {
  stage: StageId;
  current: StageId;
  onMove: (next: StageId) => void;
  disabled?: boolean;
}) {
  const meta = STAGE_META[stage];
  const position = STAGE_ORDER.indexOf(stage);
  const currentPosition = STAGE_ORDER.indexOf(current);
  const active = stage === current;
  const done = position < currentPosition;
  const isNext = position === currentPosition + 1;

  return (
    <div
      className={cn(
        "flex h-full min-h-[136px] flex-col rounded-[10px] p-3.5",
        active
          ? "bg-[hsl(var(--sidebar-bg))]"
          : "bg-background",
      )}
    >
      <div className="flex items-start gap-2">
        <HugeiconsIcon
          icon={meta.icon}
          size={14}
          strokeWidth={2}
          className={cn("mt-[2px] shrink-0", active ? "text-foreground" : "text-fg-muted")}
        />
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium leading-tight text-fg-strong">
            {meta.name}
          </p>
          <p className="mt-1 text-[11.5px] leading-snug text-fg-muted">{meta.short}</p>
        </div>
      </div>

      <div className="mt-auto pt-3">
        {active ? (
          <span className="inline-flex items-center pl-[22px] text-[11.5px] font-medium text-fg-muted">
            Current stage
          </span>
        ) : done ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onMove(stage)}
            className="inline-flex cursor-pointer items-center gap-1 border-none bg-transparent p-0 text-[11.5px] font-medium text-fg-muted transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-50"
          >
            <ArrowLeft size={11} />
            Back
          </button>
        ) : isNext ? (
          <Button
            design="pill"
            size="xs"
            icon={ArrowRight}
            disabled={disabled}
            onClick={() => onMove(stage)}
            className="w-full"
          >
            Go live
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function CapabilityList({
  tone,
  title,
  items,
  className,
}: {
  tone: "available" | "locked";
  title: string;
  items: Capability[];
  className?: string;
}) {
  const available = tone === "available";

  return (
    <div className={className}>
      <h3 className="text-[12px] font-medium leading-tight text-foreground">{title}</h3>
      <ul className="mt-3 space-y-3">
        {items.map((item) => (
          <li key={item.title} className="flex items-start gap-2">
            <span
              className={cn(
                "mt-[3px] shrink-0",
                available ? "text-success" : "text-danger",
              )}
            >
              {available ? (
                <Check size={10} strokeWidth={3.2} />
              ) : (
                <Lock size={10} strokeWidth={2.4} />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-[12px] font-medium leading-tight text-fg-strong">{item.title}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-fg-muted">
                {item.detail}
                {item.unlocksIn && (
                  <span className="text-fg-faint"> Unlocks in {STAGE_META[item.unlocksIn].name}.</span>
                )}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function StagePage() {
  const { activeProject } = useProject();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [stage, setStage] = useState<StageId>(() => initialStage(activeProject?.stage));
  const [pendingStage, setPendingStage] = useState<StageId | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  useEffect(() => {
    setStage(initialStage(activeProject?.stage));
    setPendingStage(null);
    setError(null);
    setLaunchError(null);
  }, [activeProject?.id, activeProject?.stage]);

  const meta = STAGE_META[stage];
  const workspaceName = activeProject?.name?.trim() || "this workspace";
  const canManageStage =
    activeProject?.role === "owner" || activeProject?.role === "admin";
  const pendingMeta = pendingStage ? STAGE_META[pendingStage] : null;
  const movingForward = pendingStage === "live";

  const requestMove = (next: StageId) => {
    setError(null);
    setPendingStage(next);
  };

  const confirmMove = async () => {
    if (!pendingStage || saving) return;
    if (!activeProject?.id) {
      setError("Select a workspace before changing its stage.");
      return;
    }
    setSaving(true);
    setError(null);
    setLaunchError(null);
    try {
      const res = await fetch(`/api/projects/${activeProject.id}/stage`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ stage: pendingStage }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(json.message ?? "Failed to update stage");
      const nextStage = pendingStage;
      setStage(nextStage);
      setPendingStage(null);
      await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });

      // Going live opens an unlaunched board; an owner-launched board keeps
      // its public/private choice and simply opens to everyone if public.
      let launchError: string | null = null;
      if (nextStage === "live") {
        try {
          const launchRes = await fetch("/api/communities/mine/launch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ projectId: activeProject.id }),
          });
          if (!launchRes.ok && launchRes.status !== 404) {
            const launchJson = (await launchRes.json().catch(() => ({}))) as {
              message?: string;
            };
            launchError = launchJson.message ?? "Could not launch the community.";
          }
        } catch (err) {
          launchError = err instanceof Error ? err.message : "Could not launch the community.";
        }
        void queryClient.invalidateQueries({ queryKey: ["community"] });
      }

      setLaunchError(launchError);
      toast({
        title: launchError
          ? `Stage changed to ${STAGE_META[nextStage].name}, but launch failed`
          : nextStage === "live"
            ? "You're live"
            : "Back in Collect",
        description: launchError
          ? launchError
          : nextStage === "collect"
            ? "The waitlist is front and center again. Your community keeps its current access."
            : "A public community is open to everyone. Your waitlists keep collecting signups.",
        variant: launchError ? "destructive" : "success",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update stage");
    } finally {
      setSaving(false);
    }
  };

  const retryLaunch = async () => {
    if (!activeProject?.id || saving) return;
    setSaving(true);
    setLaunchError(null);
    try {
      const res = await fetch("/api/communities/mine/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ projectId: activeProject.id }),
      });
      if (!res.ok && res.status !== 404) {
        const json = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(json.message ?? "Could not launch the community.");
      }
      void queryClient.invalidateQueries({ queryKey: ["community"] });
      toast({ title: "Community launched", variant: "success" });
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : "Could not launch the community.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ReviewPageShell
      title="Stage"
      description={`One simple lifecycle for ${workspaceName}: collect the first members, then go live.`}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-5 pb-10">
        <section className="relative overflow-hidden bg-[hsl(var(--card-fill))]">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage:
                "radial-gradient(hsl(var(--surface-hover)) 1px, transparent 1px)",
              backgroundSize: "12px 12px",
            }}
          />
          <div className="relative grid gap-8 p-5 sm:grid-cols-2 sm:p-6">
            {STAGE_ORDER.map((id, index) => (
              <div key={id} className="relative h-full">
                <StageTile
                  stage={id}
                  current={stage}
                  onMove={requestMove}
                  disabled={!canManageStage}
                />
                {index < STAGE_ORDER.length - 1 && (
                  <>
                    <span className="absolute -right-[24px] top-1/2 z-10 hidden h-4 w-4 -translate-y-1/2 place-items-center rounded-full border border-[hsl(var(--surface-hover))] bg-[hsl(var(--card-fill))] text-fg-muted sm:grid">
                      <ArrowRight size={10} strokeWidth={2.4} />
                    </span>
                    <span className="absolute -bottom-[24px] left-1/2 z-10 grid h-4 w-4 -translate-x-1/2 place-items-center rounded-full border border-[hsl(var(--surface-hover))] bg-[hsl(var(--card-fill))] text-fg-muted sm:hidden">
                      <ArrowRight size={10} strokeWidth={2.4} className="rotate-90" />
                    </span>
                  </>
                )}
              </div>
            ))}
          </div>
        </section>

        {!canManageStage && (
          <p className="rounded-[10px] border border-border bg-surface-subtle/40 px-4 py-3 text-[12px] leading-relaxed text-fg-muted">
            You have view-only access to this workspace. Ask an owner or admin to change the stage.
          </p>
        )}

        {launchError && (
          <section className="rounded-[10px] border border-danger/30 bg-danger/5 p-4">
            <p className="text-[13px] font-medium text-foreground">
              The stage changed, but the community didn’t launch.
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">{launchError}</p>
            <Button
              design="pill-secondary"
              size="xs"
              className="mt-3"
              isLoading={saving}
              onClick={() => void retryLaunch()}
            >
              Retry launch
            </Button>
          </section>
        )}

        <section key={stage} className="animate-fade-in">
          <h2 className="text-[14px] font-medium leading-tight text-foreground">
            In {meta.name}
          </h2>
          <p className="mt-1 max-w-[72ch] text-[12px] leading-relaxed text-fg-warm">
            {meta.body}
          </p>

          <div className="mt-4 border-t border-[hsl(var(--card-divider))]" />

          <div className="mt-4 grid gap-5 md:grid-cols-2 md:gap-8">
            <CapabilityList
              tone="available"
              title="What you can do"
              items={meta.can}
            />
            <CapabilityList
              tone="locked"
              title={meta.lockedTitle}
              items={meta.cannot}
              className="border-t border-[hsl(var(--card-divider))] pt-5 md:border-l md:border-t-0 md:pl-8 md:pt-0"
            />
          </div>
        </section>
      </div>

      <ModalCard
        open={pendingStage !== null}
        onClose={() => {
          if (!saving) setPendingStage(null);
        }}
        size="sm"
        title={pendingStage === "live" ? "Go live?" : "Back to Collect?"}
        description={
          pendingMeta
            ? `You're moving the workspace from ${meta.name} to ${pendingMeta.name}.`
            : undefined
        }
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={saving}
              onClick={() => setPendingStage(null)}
            >
              Cancel
            </Button>
            <Button
              design="pill"
              size="sm"
              type="button"
              isLoading={saving}
              onClick={() => void confirmMove()}
            >
              {movingForward ? "Go live" : "Back to Collect"}
            </Button>
          </>
        }
      >
        {pendingMeta && (
          <div className="space-y-2 text-[12.5px] leading-relaxed text-fg-muted">
            {movingForward ? (
              <>
                <p>
                  Your waitlists keep their URLs and keep collecting signups. A public
                  community opens to everyone; a private one stays members-only.
                </p>
                <p>
                  A “We're live” changelog entry is published and everyone who joined early
                  becomes a founding member.
                </p>
              </>
            ) : (
              <>
                <p>
                  Your waitlists keep their signup pages and continue collecting at the same URLs.
                </p>
                <p>
                  Members and posts stay. A public community returns to waitlist-subscriber
                  access until you go live again.
                </p>
              </>
            )}
            <p className="text-fg-faint">Nothing is deleted. You can switch stages any time.</p>
            {error && <p className="text-danger">{error}</p>}
          </div>
        )}
      </ModalCard>
    </ReviewPageShell>
  );
}
