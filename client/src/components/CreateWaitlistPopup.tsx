import { useEffect, useId, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Copy } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput, Textarea } from "@/components/text-input";
import { ColorPicker } from "@/components/color-picker";
import { ModalCard } from "@/components/ds";
import { useProject } from "@/contexts/project-context";
import { usePlan } from "@/hooks/use-user";
import { useToast } from "@/hooks/use-toast";
import { DEFAULT_BRAND_COLOR } from "@shared/color";
import { ARC_CREATE, ARC_NAME } from "@shared/arc";
import { PLAN_LIMITS } from "@shared/schema";
import { slugifyWaitlistName } from "@shared/waitlist";
import { publicWaitlistPath, workspaceSiteWaitlistUrl } from "@shared/public-urls";
import { ShareTargetRows } from "@/components/share-target-rows";
import {
  FEATURE_FLAGS,
  useFeatureFlag,
  useFeatureUsed,
} from "@/lib/feature-flags";

interface CreateWaitlistPopupProps {
  open: boolean;
  onClose: () => void;
  /** Number of waitlists already in the active project. */
  currentCount?: number;
}

const UPGRADE_FEATURES = ["5 waitlists", "Boards", "API and MCP"];

type CreatedWaitlist = {
  id: string;
  name: string;
  slug: string;
};

type CreateWaitlistMode = "choice" | "arc" | "manual";

const ARC_STARTERS = [
  {
    label: "AI code review",
    prompt: "Acme, an AI code review tool for busy engineering teams.",
  },
  {
    label: "Design tool",
    prompt: "Canvas, a collaborative design tool for indie product teams.",
  },
  {
    label: "Mobile beta",
    prompt: "Habit, a calm habit tracker for busy people opening a private beta.",
  },
];

const ARC_BUILD_PHASES = [
  "Reading your brief",
  "Writing the copy",
  "Choosing type and colour",
  "Building the form",
  "Polishing the page",
];

export function CreateWaitlistPopup({ open, onClose, currentCount = 0 }: CreateWaitlistPopupProps) {
  const { activeProjectId, activeProject } = useProject();
  const { data: planInfo } = usePlan(activeProjectId);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const canCreateWaitlist = useFeatureFlag(FEATURE_FLAGS.createWaitlist);
  const captureFeatureUse = useFeatureUsed();
  const [mode, setMode] = useState<CreateWaitlistMode>("choice");
  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [buildPhase, setBuildPhase] = useState(0);
  const [brandColor, setBrandColor] = useState(DEFAULT_BRAND_COLOR);
  const [created, setCreated] = useState<CreatedWaitlist | null>(null);
  const [copied, setCopied] = useState(false);
  const [creating, setCreating] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const [error, setError] = useState("");
  const [serverLimitReached, setServerLimitReached] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const briefRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      setMode("choice");
      setName("");
      setBrief("");
      setBuildPhase(0);
      setBrandColor(activeProject?.brandColor || DEFAULT_BRAND_COLOR);
      setCreated(null);
      setCopied(false);
      setError("");
      setServerLimitReached(false);
    }
  }, [open, activeProject?.brandColor]);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      if (mode === "manual") nameRef.current?.focus();
      else if (mode === "arc") briefRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(id);
  }, [open, mode]);

  // The build takes a few seconds. Named phases make the wait feel like part
  // of the design instead of an indeterminate spinner.
  useEffect(() => {
    if (!creating || mode !== "arc") return;
    setBuildPhase(0);
    const id = window.setInterval(() => {
      setBuildPhase((phase) =>
        phase < ARC_BUILD_PHASES.length - 1 ? phase + 1 : phase,
      );
    }, 1800);
    return () => window.clearInterval(id);
  }, [creating, mode]);

  const formId = useId();
  if (!canCreateWaitlist) return null;
  const trimmed = name.trim();
  const valid = trimmed.length >= 2 && !!activeProjectId;
  const canArcCreate = brief.trim().length >= 4 && !!activeProjectId;

  // Never dismiss while the create request is in flight, it would still
  // complete and navigate behind the closed dialog.
  const requestClose = () => {
    if (creating) return;
    onClose();
  };

  const waitlistLimit = planInfo?.limits.waitlists;
  const limitReached =
    serverLimitReached || (typeof waitlistLimit === "number" && currentCount >= waitlistLimit);
  const proPlan = PLAN_LIMITS.pro;

  const submitCreate = async (body: Record<string, unknown>, fallbackName: string) => {
    const res = await fetch("/api/waitlists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ projectId: activeProjectId, ...body }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 403 && json.code === "plan_limit") {
      setServerLimitReached(true);
      return;
    }
    if (!res.ok) throw new Error(json.message ?? "Failed to create waitlist");
    await queryClient.invalidateQueries({ queryKey: [`/api/waitlists?projectId=${activeProjectId}`] });
    captureFeatureUse(FEATURE_FLAGS.createWaitlist, {
      waitlist_id: String(json.id),
    });
    setCreated({
      id: String(json.id),
      name: String(json.name ?? fallbackName),
      slug: String(json.slug ?? slugifyWaitlistName(fallbackName)),
    });
  };

  const handleCreate = async () => {
    setError("");
    if (!valid || creating) return;
    setCreating(true);
    try {
      await submitCreate({ name: trimmed, template: "round" }, trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setCreating(false);
    }
  };

  const handleArcCreate = async () => {
    setError("");
    if (!canArcCreate || creating) return;
    setCreating(true);
    try {
      const draftRes = await fetch("/api/waitlists/auto-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          projectId: activeProjectId,
          prompt: brief.trim(),
          brandColor,
        }),
      });
      const draft = await draftRes.json().catch(() => ({}));
      if (!draftRes.ok) {
        throw new Error(draft.message ?? `${ARC_NAME} couldn't build that page`);
      }
      const draftName = String(draft.name ?? brief).trim().slice(0, 60);
      await submitCreate(
        { name: draftName, template: draft.template, config: draft.config },
        draftName,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `${ARC_NAME} couldn't build that page`,
      );
    } finally {
      setCreating(false);
    }
  };

  const upgrade = async () => {
    if (upgrading) return;
    setUpgrading(true);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ projectId: activeProjectId, plan: "pro" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message ?? "Failed to start checkout");
      if (json.url) {
        window.location.href = json.url;
        return;
      }
      toast({ title: "Plan updated", description: json.message, variant: "success" });
      if (activeProjectId) {
        queryClient.invalidateQueries({ queryKey: [`/api/projects/${activeProjectId}/plan`] });
      }
    } catch (err) {
      toast({
        title: "Billing unavailable",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setUpgrading(false);
    }
  };

  // The parent count refreshes right after a successful create. Never replace
  // the success state with the upgrade prompt just because the new waitlist
  // now fills the plan.
  if (limitReached && !created) {
    return (
      <ModalCard
        open={open}
        onClose={onClose}
        title="Limit reached"
        description={`Your ${planInfo?.limits.label ?? "current"} plan includes ${waitlistLimit ?? 1} waitlist${
          (waitlistLimit ?? 1) === 1 ? "" : "s"
        }. Upgrade to ${proPlan.label} to create more.`}
        footer={
          <Button design="pill" size="sm" className="w-full" isLoading={upgrading} onClick={upgrade}>
            Upgrade to {proPlan.label}
          </Button>
        }
      >
        <div className="flex flex-col gap-3 rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] p-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[13px] font-semibold text-foreground">{proPlan.label}</span>
            <span className="text-[11.5px] font-[450] text-fg-warm">
              <span className="text-[14px] font-semibold text-foreground">
                ${proPlan.prices.monthly}
              </span>
              /mo
            </span>
          </div>
          <ul className="flex flex-col gap-1.5">
            {UPGRADE_FEATURES.map((feature) => (
              <li key={feature} className="flex items-center gap-1.5 text-[12px] font-[450] text-fg-warm">
                <Check size={12} strokeWidth={2.5} className="shrink-0 text-success" />
                {feature}
              </li>
            ))}
          </ul>
        </div>
      </ModalCard>
    );
  }

  const publicUrl = created
    ? activeProject?.slug
      ? workspaceSiteWaitlistUrl(activeProject.slug, created.slug)
      : `${typeof window === "undefined" ? "" : window.location.origin}${publicWaitlistPath(created.slug)}`
    : "";
  const shareText = created
    ? `${activeProject?.name ?? created.name} is launching soon. Join the waitlist:`
    : "";

  const copyLink = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
    } catch {
      toast({ title: "Could not copy the link", variant: "destructive" });
    }
  };

  const pickStarter = (prompt: string) => {
    setBrief(prompt);
    setError("");
    briefRef.current?.focus();
  };

  return (
    <ModalCard
      open={open}
      onClose={requestClose}
      size={mode === "arc" && !created ? "lg" : "md"}
      title={
        created
          ? "Waitlist created"
          : mode === "arc"
            ? ARC_CREATE
            : mode === "manual"
              ? "New waitlist"
              : "Create waitlist"
      }
      description={
        created
          ? "Publish it from the editor to make the link live, then share it with your audience."
          : mode === "arc"
            ? `Describe your launch once. ${ARC_NAME} designs the page, copy, colours and form.`
            : mode === "manual"
              ? "Name it now, you can change everything before publishing."
              : "Start with a description, or set it up yourself."
      }
      footer={
        created ? (
          <>
            <Button design="pill-ghost" size="sm" type="button" onClick={onClose}>
              Close
            </Button>
            <Button
              design="pill"
              size="sm"
              type="button"
              onClick={() => {
                onClose();
                navigate(`/workspaces/waitlists/${created.id}?tab=publish`);
              }}
            >
              Open waitlist
            </Button>
          </>
        ) : mode === "choice" ? (
          <Button design="pill-ghost" size="sm" type="button" onClick={onClose}>
            Cancel
          </Button>
        ) : mode === "manual" ? (
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={creating}
              onClick={() => {
                setError("");
                setMode("choice");
              }}
            >
              Back
            </Button>
            <Button
              design="pill"
              size="sm"
              type="submit"
              form={formId}
              disabled={!valid || creating}
              isLoading={creating}
            >
              Create
            </Button>
          </>
        ) : (
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              onClick={() => {
                setError("");
                setMode("choice");
              }}
            >
              Back
            </Button>
            <Button
              design="pill"
              size="sm"
              type="button"
              disabled={!canArcCreate || creating}
              isLoading={creating}
              onClick={() => void handleArcCreate()}
            >
              {creating ? "Creating" : `Create with ${ARC_NAME}`}
            </Button>
          </>
        )
      }
    >
      {created ? (
        <div className="space-y-4">
          <div className="rounded-[12px] border border-border bg-surface-subtle/40 p-3.5">
            <p className="text-[13px] font-semibold text-foreground">Publish your waitlist</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-fg-muted">
              Open the publish settings to make the page live, then share the link. A WaitBase launch
              card can be added once the waitlist is published.
            </p>
            <Button
              design="pill"
              size="xs"
              type="button"
              className="mt-3"
              onClick={() => {
                onClose();
                navigate(`/workspaces/waitlists/${created.id}?tab=publish`);
              }}
            >
              Open publish settings
              <ArrowRight size={12} className="ml-1" />
            </Button>
          </div>

          <div className="rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] p-3">
            <p className="text-[11.5px] font-medium text-fg-muted">Waitlist link</p>
            <p className="mt-1 break-all font-mono text-[12px] text-foreground">{publicUrl}</p>
            <Button
              design="pill-secondary"
              size="xs"
              type="button"
              className="mt-3"
              icon={copied ? Check : Copy}
              onClick={() => void copyLink()}
            >
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>

          <div>
            <p className="text-[12.5px] font-medium text-fg-strong">Share the waitlist</p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-fg-muted">
              We fill in the post for you. Publish the waitlist first so the link works.
            </p>
            <div className="mt-2.5">
              <ShareTargetRows shareText={shareText} shareUrl={publicUrl} />
            </div>
          </div>
        </div>
      ) : mode === "manual" ? (
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreate();
          }}
          className="space-y-3"
        >
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-medium text-fg-strong">Name</span>
            <TextInput
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Acme private beta"
              size="sm"
              className="w-full"
            />
          </label>
          {trimmed.length >= 2 && (
            <p className="text-[11.5px] leading-relaxed text-fg-muted">
              Public URL will be{" "}
              <span className="font-mono text-foreground">{publicWaitlistPath(slugifyWaitlistName(name))}</span>, you
              can change it before publishing.
            </p>
          )}
          {error && <p className="text-[12px] text-danger">{error}</p>}
        </form>
      ) : mode === "choice" ? (
        <div className="divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
          <button
            type="button"
            onClick={() => {
              setError("");
              setMode("arc");
            }}
            className="flex w-full items-start justify-between gap-4 py-3 text-left transition-opacity hover:opacity-80"
          >
            <span className="min-w-0">
              <span className="block text-[13.5px] font-medium text-foreground">
                Create with {ARC_NAME}
              </span>
              <span className="mt-0.5 block text-[12px] font-[450] leading-tight text-fg-warm">
                Describe your launch once. {ARC_NAME} designs the page, copy, colours and form.
              </span>
            </span>
            <ArrowRight size={15} strokeWidth={2} className="mt-1 shrink-0 text-fg-faint" />
          </button>
          <button
            type="button"
            onClick={() => {
              setError("");
              setMode("manual");
            }}
            className="flex w-full items-start justify-between gap-4 py-3 text-left transition-opacity hover:opacity-80"
          >
            <span className="min-w-0">
              <span className="block text-[13.5px] font-medium text-foreground">
                Create manually
              </span>
              <span className="mt-0.5 block text-[12px] font-[450] leading-tight text-fg-warm">
                Start with a name and build the page yourself.
              </span>
            </span>
            <ArrowRight size={15} strokeWidth={2} className="mt-1 shrink-0 text-fg-faint" />
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <label
              htmlFor="arc-brief"
              className="block text-[13px] font-medium text-foreground"
            >
              What are you launching?
            </label>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-fg-muted">
              A name and a sentence is enough. {ARC_NAME} works out the headline, sections,
              palette and form.
            </p>
            <Textarea
              ref={briefRef}
              id="arc-brief"
              value={brief}
              onChange={(event) => {
                setBrief(event.target.value);
                if (error) setError("");
              }}
              placeholder="Acme, an AI code review tool for busy engineering teams."
              rows={4}
              maxLength={600}
              disabled={creating}
              className="mt-2 min-h-[112px] text-[13.5px]"
            />
            <div className="mt-4">
              <p className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-fg-faint">
                Try
              </p>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                {ARC_STARTERS.map((starter) => (
                  <button
                    key={starter.label}
                    type="button"
                    disabled={creating}
                    onClick={() => pickStarter(starter.prompt)}
                    className="rounded-[10px] bg-[hsl(var(--stone))] px-3 py-2.5 text-left transition-colors hover:bg-[hsl(var(--stone-medium))] disabled:pointer-events-none disabled:opacity-50"
                  >
                    <span className="block text-[12px] font-medium text-foreground">
                      {starter.label}
                    </span>
                    <span className="mt-0.5 block line-clamp-2 text-[11px] leading-snug text-fg-muted">
                      {starter.prompt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[hsl(var(--card-divider))] pt-4">
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-fg-strong">Brand colour</p>
              <p className="mt-0.5 text-[11.5px] leading-snug text-fg-muted">
                {ARC_NAME} builds the page palette around it.
              </p>
            </div>
            <ColorPicker value={brandColor} onChange={setBrandColor} />
          </div>

          {creating ? (
            <div
              role="status"
              aria-live="polite"
              className="rounded-[12px] bg-[hsl(var(--stone))] px-3.5 py-3"
            >
              <p className="text-[12.5px] font-medium text-foreground">
                {ARC_NAME} is building your page
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-fg-muted">
                {ARC_BUILD_PHASES[buildPhase]}
              </p>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-brand/10">
                <div
                  className="h-full rounded-full bg-brand transition-[width] duration-700 ease-out"
                  style={{
                    width: `${((buildPhase + 1) / ARC_BUILD_PHASES.length) * 100}%`,
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="text-[11.5px] leading-relaxed text-fg-muted">
                Every detail stays editable after {ARC_NAME} builds it.
              </p>
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setMode("manual");
                }}
                className="shrink-0 text-[11.5px] font-medium text-fg-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
              >
                Start blank
              </button>
            </div>
          )}

          {error && <p className="text-[12px] text-danger">{error}</p>}
        </div>
      )}
    </ModalCard>
  );
}
