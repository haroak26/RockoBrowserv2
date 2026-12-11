import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  CircleAlert,
  Copy,
  Send,
  Trash2,
} from "lucide-react";
import { ReviewPageShell } from "@/components/review/bits";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { EmptyState, ModalCard } from "@/components/ds";
import { SettingsPanelSkeleton } from "@/components/PageSkeleton";
import { SettingsRow, SettingsSection } from "@/components/settings-ui";
import { Segmented } from "@/components/waitlist/editor/controls";
import { useToast } from "@/hooks/use-toast";
import { useProject } from "@/contexts/project-context";
import { timeAgo } from "@/lib/community-demo";
import { cn } from "@/lib/utils";
import {
  projectMailAddress,
} from "@shared/email-addresses";
import {
  AudiencePicker,
  useBroadcastAudienceCount,
} from "@/components/broadcast/AudiencePicker";
import { BroadcastEmailPreview } from "@/components/broadcast/BroadcastEmailPreview";
import {
  RichTextEditor,
  type RichTextEditorHandle,
} from "@/components/broadcast/RichTextEditor";
import {
  createBroadcast,
  deleteBroadcast,
  duplicateBroadcast,
  fetchBroadcast,
  sendBroadcast,
  updateBroadcast,
  type BroadcastWriteInput,
} from "@/lib/broadcasts-api";
import {
  BROADCAST_STATUS_META,
  broadcastAudienceCount,
  broadcastAudienceLabel,
  clickRate,
  formatBroadcastDateTime,
  isBroadcastEditable,
  openRate,
  stripHtml,
  type Broadcast,
} from "@/components/broadcast/types";

type DeliveryMode = "now" | "schedule";

const BODY_TOKENS = [
  { token: "first_name", label: "First name" },
  { token: "workspace_name", label: "Workspace" },
  { token: "email", label: "Email" },
];

function writablePayload(broadcast: Broadcast): BroadcastWriteInput {
  return {
    subject: broadcast.subject,
    preheader: broadcast.preheader,
    headline: broadcast.headline,
    bodyHtml: broadcast.bodyHtml,
    ctaLabel: broadcast.ctaLabel,
    ctaUrl: broadcast.ctaUrl,
    audience: broadcast.audience,
  };
}

function payloadSignature(broadcast: Broadcast): string {
  return JSON.stringify(writablePayload(broadcast));
}


function toDateTimeInput(value: string | null | undefined): string {
  const date = value ? new Date(value) : new Date(Date.now() + 24 * 60 * 60 * 1000);
  if (!value) date.setHours(9, 0, 0, 0);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function FieldGroup({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block min-w-0", className)}>
      <span className="mb-1.5 block">
        <span className="block text-[13px] font-medium leading-tight text-fg-strong">{label}</span>
        {hint && (
          <span className="mt-0.5 block text-[12px] font-[450] leading-tight text-fg-warm">
            {hint}
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

function MetricBlock({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0 px-3 py-4 first:pl-0 last:pr-0">
      <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-fg-faint">{label}</p>
      <p className="mt-1.5 text-[20px] font-medium leading-none tabular-nums text-foreground">
        {value}
      </p>
      {detail && <p className="mt-1 text-[11.5px] text-fg-muted">{detail}</p>}
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-[10px]">
      <span className="shrink-0 text-[12px] text-fg-muted">{label}</span>
      <span className="min-w-0 text-right text-[12.5px] font-medium leading-snug text-fg-strong">
        {value}
      </span>
    </div>
  );
}

export default function BroadcastEditorPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { activeProject, activeProjectId, isLoading: projectLoading } = useProject();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const audienceQuery = useBroadcastAudienceCount(activeProjectId);
  const bodyRef = useRef<RichTextEditorHandle>(null);
  const loadedIdRef = useRef("");
  const lastSavedRef = useRef("");
  const broadcastRef = useRef<Broadcast | null>(null);
  const savePromiseRef = useRef<Promise<boolean> | null>(null);

  const [broadcast, setBroadcast] = useState<Broadcast | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>("now");
  const [scheduleValue, setScheduleValue] = useState(toDateTimeInput(null));
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [sendPending, setSendPending] = useState(false);
  const [deleting, setDeleting] = useState(false);

  broadcastRef.current = broadcast;

  const broadcastQuery = useQuery({
    queryKey: ["broadcast", id],
    enabled: !!id,
    staleTime: 0,
    refetchOnWindowFocus: false,
    queryFn: () => fetchBroadcast(id),
  });

  useEffect(() => {
    const data = broadcastQuery.data;
    if (!data) return;
    if (loadedIdRef.current === data.id) return;
    loadedIdRef.current = data.id;
    setBroadcast(data);
    lastSavedRef.current = payloadSignature(data);
  }, [broadcastQuery.data]);

  const update = (patch: Partial<Broadcast>) => {
    setBroadcast((prev) =>
      prev ? { ...prev, ...patch, updatedAt: new Date().toISOString() } : prev,
    );
  };

  const flushSave = useCallback(async (): Promise<boolean> => {
    if (savePromiseRef.current) {
      await savePromiseRef.current.catch(() => false);
    }
    const current = broadcastRef.current;
    if (!current || !isBroadcastEditable(current.status)) return true;
    const signature = payloadSignature(current);
    if (signature === lastSavedRef.current) return true;

    let promise: Promise<boolean>;
    promise = updateBroadcast(current.id, writablePayload(current))
      .then((updated) => {
        lastSavedRef.current = payloadSignature(updated);
        setBroadcast((prev) =>
          prev && payloadSignature(prev) === signature
            ? { ...prev, updatedAt: updated.updatedAt, audience: updated.audience }
            : prev,
        );
        return true;
      })
      .catch((error) => {
        toast({
          title: "Could not save broadcast",
          description: error instanceof Error ? error.message : undefined,
          variant: "destructive",
        });
        return false;
      })
      .finally(() => {
        if (savePromiseRef.current === promise) savePromiseRef.current = null;
      });
    savePromiseRef.current = promise;
    return promise;
  }, [toast]);

  useEffect(() => {
    if (!broadcast || !isBroadcastEditable(broadcast.status)) return;
    if (payloadSignature(broadcast) === lastSavedRef.current) return;
    const timer = window.setTimeout(() => {
      void flushSave();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [broadcast, flushSave]);

  const allCount = audienceQuery.data;
  const audienceCount = broadcast ? broadcastAudienceCount(broadcast.audience, allCount) : 0;
  const audienceLabel = broadcast ? broadcastAudienceLabel(broadcast.audience) : "All members";
  const fromAddress =
    (activeProject?.slug ? projectMailAddress(activeProject.slug) : null) ?? "hello@askrocko.site";
  const fromName = activeProject?.name?.trim() || "Your workspace";
  const editable = broadcast ? isBroadcastEditable(broadcast.status) : false;
  const bodyWords = useMemo(
    () => (broadcast ? stripHtml(broadcast.bodyHtml).split(/\s+/).filter(Boolean).length : 0),
    [broadcast],
  );
  const canSend = Boolean(
    broadcast?.subject.trim() && stripHtml(broadcast.bodyHtml).length > 0 && audienceCount > 0,
  );

  const openDelivery = (mode: DeliveryMode) => {
    if (!broadcast) return;
    setDeliveryMode(mode);
    setScheduleValue(toDateTimeInput(broadcast.scheduledFor));
    setSendOpen(true);
  };

  const confirmSend = async () => {
    const current = broadcastRef.current;
    if (!current || sendPending) return;
    let scheduledFor: string | null = null;
    if (deliveryMode === "schedule") {
      const scheduled = new Date(scheduleValue);
      if (Number.isNaN(scheduled.getTime())) return;
      scheduledFor = scheduled.toISOString();
    }
    setSendPending(true);
    try {
      const saved = await flushSave();
      if (!saved) throw new Error("Could not save the latest changes");
      const updated = await sendBroadcast(current.id, scheduledFor);
      setBroadcast(updated);
      setSendOpen(false);
      toast({
        title: scheduledFor ? "Broadcast scheduled" : "Broadcast is sending",
        description: scheduledFor
          ? `Scheduled for ${formatBroadcastDateTime(scheduledFor)}.`
          : `Sending to ${audienceCount.toLocaleString()} ${
              audienceCount === 1 ? "person" : "people"
            }. You can leave this page.`,
        variant: "success",
      });
      void queryClient.invalidateQueries({ queryKey: ["broadcasts", activeProjectId] });
      navigate("/workspaces/broadcast");
    } catch (error) {
      toast({
        title: deliveryMode === "schedule" ? "Could not schedule broadcast" : "Could not send broadcast",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSendPending(false);
    }
  };

  const duplicate = async () => {
    if (!broadcast) return;
    try {
      const copy = await duplicateBroadcast(broadcast.id);
      void queryClient.invalidateQueries({ queryKey: ["broadcasts", activeProjectId] });
      toast({ title: "Draft created", variant: "success" });
      navigate(`/workspaces/broadcast/${copy.id}`);
    } catch (error) {
      toast({
        title: "Could not duplicate broadcast",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    }
  };

  const remove = async () => {
    if (!broadcast || deleting) return;
    setDeleting(true);
    try {
      await deleteBroadcast(broadcast.id);
      setDeleteOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["broadcasts", activeProjectId] });
      toast({ title: "Broadcast deleted", variant: "success" });
      navigate("/workspaces/broadcast");
    } catch (error) {
      toast({
        title: "Could not delete broadcast",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
      setDeleting(false);
    }
  };

  const startNew = async () => {
    if (!activeProjectId) return;
    try {
      const draft = await createBroadcast(activeProjectId);
      void queryClient.invalidateQueries({ queryKey: ["broadcasts", activeProjectId] });
      navigate(`/workspaces/broadcast/${draft.id}`);
    } catch (error) {
      toast({
        title: "Could not create broadcast",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    }
  };

  if (projectLoading || broadcastQuery.isLoading || (broadcastQuery.data && !broadcast)) {
    return (
      <ReviewPageShell
        title="Broadcast"
        description="Compose an email, choose who gets it, and preview it before sending."
        back={{ href: "/workspaces/broadcast", label: "Broadcasts" }}
        maxWidth="max-w-5xl"
      >
        <SettingsPanelSkeleton />
      </ReviewPageShell>
    );
  }

  if (broadcastQuery.isError) {
    return (
      <ReviewPageShell
        title="Broadcast"
        description="Compose an email, choose who gets it, and preview it before sending."
        back={{ href: "/workspaces/broadcast", label: "Broadcasts" }}
        maxWidth="max-w-5xl"
      >
        <EmptyState
          icon={CircleAlert}
          title="Couldn't load this broadcast"
          description={
            broadcastQuery.error instanceof Error
              ? broadcastQuery.error.message
              : "Something went wrong while opening the editor."
          }
          actions={
            <>
              <Button design="pill" size="sm" onClick={() => void broadcastQuery.refetch()}>
                Try again
              </Button>
              <Button
                design="pill-secondary"
                size="sm"
                onClick={() => navigate("/workspaces/broadcast")}
              >
                Back to broadcasts
              </Button>
            </>
          }
        />
      </ReviewPageShell>
    );
  }

  if (!broadcast) {
    return (
      <ReviewPageShell
        title="Broadcast"
        description="Compose an email, choose who gets it, and preview it before sending."
        back={{ href: "/workspaces/broadcast", label: "Broadcasts" }}
        maxWidth="max-w-5xl"
      >
        <EmptyState
          icon={CircleAlert}
          title="Broadcast not found"
          description="This broadcast may have been deleted. Start a new one or head back to the list."
          actions={
            <>
              <Button design="pill" size="sm" onClick={startNew}>
                New broadcast
              </Button>
              <Button
                design="pill-secondary"
                size="sm"
                onClick={() => navigate("/workspaces/broadcast")}
              >
                Back to broadcasts
              </Button>
            </>
          }
        />
      </ReviewPageShell>
    );
  }

  const sentDate = broadcast.sentAt ? timeAgo(broadcast.sentAt) : "recently";
  const opens = openRate(broadcast.stats);
  const clicks = clickRate(broadcast.stats);
  const statusLabel = BROADCAST_STATUS_META[broadcast.status].label;
  const dateLabel =
    broadcast.status === "sent"
      ? `${sentDate} to ${broadcast.stats?.recipients.toLocaleString() ?? "0"} people`
      : broadcast.status === "sending"
        ? "in progress"
        : broadcast.status === "scheduled" && broadcast.scheduledFor
          ? formatBroadcastDateTime(broadcast.scheduledFor)
          : `edited ${timeAgo(broadcast.updatedAt)}`;
  const description = (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>{statusLabel}</span>
      <span
        aria-hidden="true"
        className="h-3 w-px shrink-0 bg-[hsl(var(--fg-faint))] opacity-40"
      />
      <span>{dateLabel}</span>
    </span>
  );

  return (
    <ReviewPageShell
      title={broadcast.subject.trim() || "Untitled broadcast"}
      description={description}
      maxWidth="max-w-[1240px]"
      stackActionsOnMobile
      actions={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {broadcast.status !== "sending" && (
            <>
              <Button
                design="pill-ghost"
                size="xs"
                icon={Trash2}
                onClick={() => setDeleteOpen(true)}
                aria-label="Delete broadcast"
              >
                Delete
              </Button>
              <span
                aria-hidden="true"
                className="mx-0.5 h-4 w-px shrink-0 bg-[hsl(var(--fg-faint))] opacity-40"
              />
            </>
          )}
          {editable ? (
            <>
              <Button
                design="pill-secondary"
                size="xs"
                icon={CalendarClock}
                onClick={() => openDelivery("schedule")}
                disabled={!canSend}
                title={!canSend ? "Add a subject, message, and audience first" : undefined}
              >
                {broadcast.status === "scheduled" ? "Reschedule" : "Schedule"}
              </Button>
              <Button
                design="pill"
                size="xs"
                icon={Send}
                onClick={() => openDelivery("now")}
                disabled={!canSend}
                title={!canSend ? "Add a subject, message, and audience first" : undefined}
              >
                Send now
              </Button>
            </>
          ) : (
            <Button design="pill-secondary" size="xs" icon={Copy} onClick={duplicate}>
              Duplicate
            </Button>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-7 pb-10 xl:grid-cols-[minmax(0,500px)_minmax(0,1fr)] xl:gap-9">
        <div className="min-w-0 space-y-8">
          {!editable ? (
            <>
              {broadcast.status === "sent" && (
                <SettingsSection title="Performance">
                  <div className="grid grid-cols-3 divide-x divide-[hsl(var(--card-divider))]">
                    <MetricBlock
                      label="Recipients"
                      value={(broadcast.stats?.recipients ?? 0).toLocaleString()}
                    />
                    <MetricBlock
                      label="Opened"
                      value={opens === null ? "—" : `${opens.toFixed(1)}%`}
                      detail={(broadcast.stats?.opens ?? 0).toLocaleString()}
                    />
                    <MetricBlock
                      label="Clicked"
                      value={clicks === null ? "—" : `${clicks.toFixed(1)}%`}
                      detail={(broadcast.stats?.clicks ?? 0).toLocaleString()}
                    />
                  </div>
                </SettingsSection>
              )}

              <SettingsSection title="Details">
                <div className="py-[12px]">
                  <DetailRow label="Audience" value={audienceLabel} />
                  <DetailRow
                    label={broadcast.status === "sending" ? "Status" : "Sent"}
                    value={
                      broadcast.status === "sending"
                        ? "Sending now"
                        : broadcast.sentAt
                          ? formatBroadcastDateTime(broadcast.sentAt)
                          : "Just now"
                    }
                  />
                  <DetailRow label="Subject" value={broadcast.subject || "Untitled broadcast"} />
                  {broadcast.preheader && (
                    <DetailRow label="Preview" value={broadcast.preheader} />
                  )}
                  <DetailRow
                    label="From"
                    value={`${fromName} <${fromAddress}>`}
                  />
                </div>
              </SettingsSection>

              <div className="rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] px-4 py-4">
                <p className="text-[12.5px] leading-[1.6] text-fg-warm">
                  {broadcast.status === "sending"
                    ? "This broadcast is being delivered now. You can leave this page; it will keep sending in the background."
                    : "This broadcast is read-only now. Duplicate it from the top to make changes and send a new one."}
                </p>
              </div>
            </>
          ) : (
            <>
              <SettingsSection title="Audience" cardClassName="overflow-visible">
                <div className="py-[12px]">
                  <AudiencePicker
                    audience={broadcast.audience}
                    onChange={(audience) => update({ audience })}
                    projectId={activeProjectId}
                    allCount={allCount}
                  />
                </div>
              </SettingsSection>

              <SettingsSection title="Email">
                <SettingsRow
                  label="From"
                  description="Your workspace's sending address."
                >
                  <span className="max-w-[215px] truncate text-[12px] text-fg-muted">
                    {fromName} &lt;{fromAddress}&gt;
                  </span>
                </SettingsRow>

                <div className="space-y-4 py-[12px]">
                  <FieldGroup
                    label="Subject"
                    hint="The line people see in their inbox."
                  >
                    <TextInput
                      value={broadcast.subject}
                      onChange={(event) => update({ subject: event.target.value })}
                      placeholder="A small update from the team"
                      size="sm"
                      maxLength={140}
                    />
                  </FieldGroup>
                  <FieldGroup label="Headline" hint="The title inside the email.">
                    <TextInput
                      value={broadcast.headline}
                      onChange={(event) => update({ headline: event.target.value })}
                      placeholder="Something new is coming"
                      size="sm"
                      maxLength={100}
                    />
                  </FieldGroup>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <FieldGroup label="Button label" hint="Leave blank to hide the button.">
                      <TextInput
                        value={broadcast.ctaLabel}
                        onChange={(event) => update({ ctaLabel: event.target.value })}
                        placeholder="Take a look"
                        size="sm"
                        maxLength={48}
                      />
                    </FieldGroup>
                    <FieldGroup
                      label="Button link"
                      hint="Where the button should point."
                    >
                      <TextInput
                        value={broadcast.ctaUrl}
                        onChange={(event) => update({ ctaUrl: event.target.value })}
                        placeholder="https://example.com"
                        size="sm"
                      />
                    </FieldGroup>
                  </div>
                </div>
              </SettingsSection>

              <section className="w-full">
                <header className="flex items-end justify-between gap-3">
                  <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
                    Message
                  </h2>
                  <span className="text-[11.5px] font-medium text-fg-muted">
                    {bodyWords} {bodyWords === 1 ? "word" : "words"}
                  </span>
                </header>
                <div className="mt-4">
                  <RichTextEditor
                    ref={bodyRef}
                    value={broadcast.bodyHtml}
                    onChange={(bodyHtml) => update({ bodyHtml })}
                    placeholder="Write your update…"
                    ariaLabel="Broadcast message"
                  />
                  <div className="mt-3 border-t border-[hsl(var(--card-divider))] pt-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-[11px] font-medium text-fg-muted">Insert a variable</p>
                      <p className="text-[10.5px] text-fg-faint">Filled in when it sends</p>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {BODY_TOKENS.map((item) => (
                        <button
                          key={item.token}
                          type="button"
                          title={`Insert ${item.label}`}
                          onClick={() => bodyRef.current?.insertText(`{{${item.token}}}`)}
                          className="group flex min-w-0 flex-col items-start gap-1 rounded-[8px] border border-[hsl(var(--surface-hover))] bg-surface-hover/40 px-2.5 py-2 text-left transition-colors hover:border-[hsl(var(--border-strong))] hover:bg-surface-hover/70"
                        >
                          <span className="text-[11px] font-medium leading-none text-fg-strong">
                            {item.label}
                          </span>
                          <span className="max-w-full truncate font-mono text-[10px] leading-none text-fg-faint transition-colors group-hover:text-fg-muted">
                            {`{{${item.token}}}`}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              <div className="px-1">
                <p className="text-[11.5px] leading-[1.55] text-fg-faint">
                  Sent from {fromAddress}. Every email includes a one-click unsubscribe.
                </p>
              </div>
            </>
          )}
        </div>

        <div className="min-w-0 xl:sticky xl:top-0 xl:self-start">
          <p className="mb-3 text-[12.5px] font-medium text-fg-strong">Preview</p>

          <BroadcastEmailPreview
            brandName={fromName}
            logoUrl={activeProject?.logoUrl}
            subject={broadcast.subject}
            headline={broadcast.headline}
            bodyHtml={broadcast.bodyHtml}
            ctaLabel={broadcast.ctaLabel}
            ctaUrl={broadcast.ctaUrl}
            hideBranding={Boolean(activeProject?.hideBranding)}
          />
        </div>
      </div>

      <ModalCard
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        title={deliveryMode === "schedule" ? "Schedule broadcast" : "Send broadcast"}
        description="Check the audience and delivery time before you send."
        size="sm"
        footer={
          <>
            <Button design="pill-ghost" size="sm" onClick={() => setSendOpen(false)}>
              Cancel
            </Button>
            <Button
              design="pill"
              size="sm"
              icon={deliveryMode === "schedule" ? CalendarClock : Send}
              onClick={() => void confirmSend()}
              isLoading={sendPending}
              disabled={
                sendPending ||
                (deliveryMode === "schedule" &&
                  (!scheduleValue || Number.isNaN(new Date(scheduleValue).getTime())))
              }
            >
              {deliveryMode === "schedule" ? "Schedule" : "Send now"}
            </Button>
          </>
        }
      >
        <div className="space-y-4 pb-2">
          <div className="rounded-[10px] bg-surface-hover/60 px-3.5 py-3">
            <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-fg-faint">
              Audience
            </p>
            <p className="mt-1 text-[13px] font-medium text-fg-strong">{audienceLabel}</p>
            <p className="mt-0.5 text-[12px] text-fg-warm">
              {audienceQuery.isLoading
                ? "Loading audience…"
                : `${audienceCount.toLocaleString()} verified ${
                    audienceCount === 1 ? "member" : "members"
                  }`}
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium text-fg-strong">Delivery</p>
            <Segmented
              options={[
                { value: "now", label: "Send now" },
                { value: "schedule", label: "Schedule" },
              ]}
              value={deliveryMode}
              onChange={(value) => setDeliveryMode(value as DeliveryMode)}
            />
          </div>

          {deliveryMode === "schedule" && (
            <FieldGroup label="Send at">
              <TextInput
                type="datetime-local"
                value={scheduleValue}
                onChange={(event) => setScheduleValue(event.target.value)}
                size="sm"
              />
            </FieldGroup>
          )}

          <p className="text-[11.5px] leading-[1.5] text-fg-faint">
            {deliveryMode === "schedule"
              ? "This broadcast will send automatically at the scheduled time."
              : "This broadcast starts sending now. You can leave this page once it begins."}
          </p>
        </div>
      </ModalCard>

      <ModalCard
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete broadcast"
        description="This removes the broadcast from this browser. It can't be undone."
        size="sm"
        footer={
          <>
            <Button design="pill-ghost" size="sm" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              design="pill-destructive"
              size="sm"
              onClick={() => void remove()}
              isLoading={deleting}
              disabled={deleting}
            >
              Delete
            </Button>
          </>
        }
      >
        <p className="pb-2 text-[12.5px] leading-[1.6] text-fg-warm">
          {broadcast.subject.trim() || "Untitled broadcast"} will be deleted.
        </p>
      </ModalCard>
    </ReviewPageShell>
  );
}
