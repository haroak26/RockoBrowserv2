import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowUpRight } from "lucide-react";
import { ModalCard } from "@/components/ds";
import { Button } from "@/components/button";
import { TextInput, Textarea } from "@/components/text-input";
import { TinyToggle } from "@/components/ui/tiny-toggle";
import { LaunchImagePicker } from "@/components/stack/LaunchImagePicker";
import { PageSpinner } from "@/components/AppSpinner";
import {
  createFeaturedLaunch,
  fetchFeaturedChoices,
  saveFeaturedEnabled,
  saveFeaturedLaunch,
} from "@/lib/featured-api";
import { useToast } from "@/hooks/use-toast";
import {
  FEATURED_DESCRIPTION_MAX,
  FEATURED_TITLE_MAX,
  FEATURED_USERS_NEEDED_MAX,
  type FeaturedLaunchChoice,
  type FeaturedLaunchWorkspace,
} from "@shared/featured";

type Form = {
  title: string;
  description: string;
  usersNeeded: string;
  unlimited: boolean;
  imageUrls: string[];
};

const EMPTY_FORM: Form = {
  title: "",
  description: "",
  usersNeeded: "100",
  unlimited: false,
  imageUrls: [],
};

function formFor(waitlist: FeaturedLaunchChoice | null): Form {
  if (!waitlist?.launch) {
    const maxSignups = waitlist?.maxSignups ?? 0;
    return {
      ...EMPTY_FORM,
      usersNeeded: maxSignups > 0 ? String(maxSignups) : "100",
      unlimited: maxSignups <= 0,
    };
  }
  return {
    title: waitlist.launch.title,
    description: waitlist.launch.description,
    usersNeeded: String(
      waitlist.launch.usersNeeded > 0 ? waitlist.launch.usersNeeded : 100,
    ),
    unlimited: waitlist.launch.usersNeeded <= 0,
    imageUrls: waitlist.launch.imageUrls ?? [],
  };
}

export function CreateLaunchPopup({
  open,
  onClose,
  initialWaitlistId,
  lockWaitlist = false,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** Preselect the waitlist this launch belongs to. */
  initialWaitlistId?: string;
  /** Hide the picker when creation starts from one waitlist's publish page. */
  lockWaitlist?: boolean;
  /** The saved signup cap, so the publish page can mirror it immediately. */
  onSaved?: (usersNeeded: number) => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const initialized = useRef(false);
  const [waitlistId, setWaitlistId] = useState("");
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const { data, isLoading, error } = useQuery<FeaturedLaunchWorkspace[]>({
    queryKey: ["/api/featured/choices"],
    queryFn: fetchFeaturedChoices,
    enabled: open,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const workspaces = data ?? [];

  const published = useMemo(
    () =>
      workspaces.flatMap((workspace) =>
        workspace.waitlists
          .filter((waitlist) => waitlist.status === "published")
          .map((waitlist) => ({ workspace, waitlist })),
      ),
    [workspaces],
  );
  const selected = published.find((entry) => entry.waitlist.id === waitlistId) ?? null;

  useEffect(() => {
    if (!open) {
      initialized.current = false;
      return;
    }
    if (!data || initialized.current) return;
    initialized.current = true;
    const exact = initialWaitlistId
      ? published.find((entry) => entry.waitlist.id === initialWaitlistId)
      : null;
    const preferred = lockWaitlist
      ? exact
      : exact ?? published.find((entry) => !entry.waitlist.launch) ?? published[0] ?? null;
    if (!preferred) return;
    setWaitlistId(preferred.waitlist.id);
    setForm(formFor(preferred.waitlist));
  }, [open, data, published, initialWaitlistId, lockWaitlist]);

  const chooseWaitlist = (id: string) => {
    const entry = published.find((item) => item.waitlist.id === id);
    setWaitlistId(id);
    setForm(formFor(entry?.waitlist ?? null));
  };

  const requestClose = () => {
    if (!saving) onClose();
  };

  const submit = async () => {
    if (saving) return;
    const title = form.title.trim();
    if (!selected) {
      toast({
        title: lockWaitlist ? "Publish this waitlist first" : "Choose a waitlist first",
        variant: "destructive",
      });
      return;
    }
    if (!title) {
      toast({ title: "Add a launch title", variant: "destructive" });
      return;
    }
    const parsed = Number.parseInt(form.usersNeeded, 10);
    if (
      !form.unlimited &&
      (!Number.isFinite(parsed) || parsed < 1 || parsed > FEATURED_USERS_NEEDED_MAX)
    ) {
      toast({
        title: `Enter between 1 and ${FEATURED_USERS_NEEDED_MAX.toLocaleString()} signups`,
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    try {
      const input = {
        title,
        description: form.description.trim(),
        usersNeeded: form.unlimited ? 0 : parsed,
        imageUrls: form.imageUrls,
      };
      if (selected.waitlist.launch) {
        await saveFeaturedLaunch(selected.workspace.id, selected.waitlist.id, input);
      } else {
        await createFeaturedLaunch(selected.workspace.id, selected.waitlist.id, input);
      }
      await saveFeaturedEnabled(selected.workspace.id, true);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["featured-launches"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/featured/choices"] }),
        queryClient.invalidateQueries({
          queryKey: ["/api/featured/mine", selected.workspace.id],
        }),
      ]);
      onSaved?.(input.usersNeeded);
      toast({
        title: selected.waitlist.launch ? "Launch updated" : "Launch is live",
        description: `“${title}” is now on WaitBase.`,
        variant: "success",
      });
      onClose();
    } catch (err) {
      toast({
        title: "Could not publish launch",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalCard
      open={open}
      onClose={requestClose}
      size="md"
      title={selected?.waitlist.launch ? "Edit WaitBase launch" : "Create a WaitBase launch"}
      description="A launch is the public card for one waitlist on WaitBase. Tell people what you are building."
      footer={
        published.length > 0 ? (
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={saving}
              onClick={requestClose}
            >
              Cancel
            </Button>
            <Button
              design="pill"
              size="sm"
              type="button"
              isLoading={saving}
              onClick={() => void submit()}
            >
              {selected?.waitlist.launch ? "Save launch" : "Create launch"}
            </Button>
          </>
        ) : (
          <Button design="pill-secondary" size="sm" type="button" onClick={requestClose}>
            Close
          </Button>
        )
      }
    >
      {isLoading ? (
        <PageSpinner label="Loading waitlists…" className="min-h-[180px] py-8" />
      ) : error ? (
        <p className="rounded-[12px] border border-border bg-surface-subtle/50 px-4 py-3 text-[12.5px] text-fg-muted">
          {error instanceof Error ? error.message : "Could not load your workspaces."}
        </p>
      ) : published.length === 0 || (lockWaitlist && !selected) ? (
        <div className="rounded-[14px] border border-dashed border-border px-5 py-8 text-center">
          <p className="text-[14px] font-semibold text-foreground">Publish this waitlist first</p>
          <p className="mx-auto mt-1.5 max-w-[340px] text-[12.5px] font-[450] leading-[1.6] text-fg-muted">
            A launch needs a published waitlist so people have somewhere to join. Publish it,
            then come back here.
          </p>
          <Button
            design="pill"
            size="sm"
            className="mt-4"
            onClick={() => {
              onClose();
              navigate("/workspaces/waitlists");
            }}
          >
            Go to waitlists
            <ArrowUpRight size={14} />
          </Button>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="block">
            <span className="text-[12.5px] font-medium text-fg-strong">Waitlist</span>
            {lockWaitlist && selected ? (
              <div className="mt-1.5 flex h-10 w-full items-center rounded-[10px] border border-[hsl(var(--surface-hover))] bg-surface-subtle/50 px-3 text-[13px] font-medium text-foreground">
                {selected.waitlist.name}
              </div>
            ) : (
              <select
                value={waitlistId}
                onChange={(event) => chooseWaitlist(event.target.value)}
                className="mt-1.5 h-10 w-full rounded-[10px] border border-[hsl(var(--surface-hover))] bg-background px-3 text-[13px] font-medium text-foreground outline-none transition-colors focus:border-[hsl(var(--border-strong))]"
              >
                {workspaces.map((workspace) => {
                  const items = workspace.waitlists.filter(
                    (waitlist) => waitlist.status === "published",
                  );
                  if (items.length === 0) return null;
                  return (
                    <optgroup key={workspace.id} label={workspace.name}>
                      {items.map((waitlist) => (
                        <option key={waitlist.id} value={waitlist.id}>
                          {waitlist.name}
                          {waitlist.launch ? " · live" : ""}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
            )}
            {selected &&
              typeof selected.workspace.limit === "number" &&
              selected.workspace.launchCount >= selected.workspace.limit &&
              !selected.waitlist.launch && (
                <span className="mt-1 block text-[11px] font-[450] text-warning">
                  You have used every launch slot on this plan.
                </span>
              )}
          </div>

          <label className="block">
            <span className="text-[12.5px] font-medium text-fg-strong">Title</span>
            <TextInput
              className="mt-1.5 w-full"
              maxLength={FEATURED_TITLE_MAX}
              value={form.title}
              placeholder="What are you launching?"
              onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
            />
            <span className="mt-1 block text-right text-[11px] text-fg-faint">
              {form.title.length}/{FEATURED_TITLE_MAX}
            </span>
          </label>

          <label className="block">
            <span className="text-[12.5px] font-medium text-fg-strong">Description</span>
            <Textarea
              className="mt-1.5 w-full"
              rows={3}
              maxLength={FEATURED_DESCRIPTION_MAX}
              value={form.description}
              placeholder="What is it, who is it for, and why join early?"
              onChange={(event) =>
                setForm((prev) => ({ ...prev, description: event.target.value }))
              }
            />
            <span className="mt-1 block text-right text-[11px] text-fg-faint">
              {form.description.length}/{FEATURED_DESCRIPTION_MAX}
            </span>
          </label>

          <div>
            <span className="text-[12.5px] font-medium text-fg-strong">Images</span>
            <div className="mt-1.5">
              <LaunchImagePicker
                value={form.imageUrls}
                onChange={(imageUrls) => setForm((prev) => ({ ...prev, imageUrls }))}
                disabled={saving}
              />
            </div>
          </div>

          <div className="rounded-[12px] border border-border bg-surface-subtle/40 px-3.5 py-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[12.5px] font-medium text-fg-strong">Maximum signups</p>
                <p className="mt-0.5 text-[11px] font-[450] text-fg-faint">
                  The waitlist pauses automatically at this number. Turn on Unlimited for no cap.
                </p>
              </div>
              <label className="flex shrink-0 items-center gap-2">
                <span className="text-[11.5px] font-medium text-fg-muted">Unlimited</span>
                <TinyToggle
                  checked={form.unlimited}
                  onCheckedChange={(unlimited) => setForm((prev) => ({ ...prev, unlimited }))}
                  disabled={saving}
                />
              </label>
            </div>
            <TextInput
              className="mt-2.5 w-full"
              type="number"
              min={1}
              max={FEATURED_USERS_NEEDED_MAX}
              disabled={form.unlimited || saving}
              value={form.unlimited ? "" : form.usersNeeded}
              placeholder={form.unlimited ? "∞" : "100"}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, usersNeeded: event.target.value }))
              }
            />
          </div>
        </div>
      )}
    </ModalCard>
  );
}
