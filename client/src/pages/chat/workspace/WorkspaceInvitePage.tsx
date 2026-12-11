import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Mail, UserPlus } from "lucide-react";
import { useUser } from "@/hooks/use-user";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import {
  Card,
  MICRO_LABEL,
  PageShell,
  PageTitle,
  StatusPill,
} from "@/components/rocko";
import { useToast } from "@/hooks/use-toast";

interface Invite {
  email: string;
  invitedAt: number;
}

const STORAGE_KEY = "rocko.invites.v1";

function loadInvites(): Invite[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is Invite =>
          Boolean(entry) &&
          typeof (entry as Invite).email === "string" &&
          typeof (entry as Invite).invitedAt === "number",
      )
      .map((entry) => ({ email: entry.email, invitedAt: entry.invitedAt }));
  } catch {
    return [];
  }
}

function saveInvites(invites: Invite[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(invites));
  } catch {
    // Ignore storage failures.
  }
}

export function WorkspaceInvitePage() {
  const { toast } = useToast();
  const { data: user } = useUser();
  const [email, setEmail] = useState("");
  const [invites, setInvites] = useState<Invite[]>(loadInvites);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    saveInvites(invites);
  }, [invites]);

  const link =
    typeof window === "undefined"
      ? ""
      : `${window.location.origin}/chat`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_600);
    } catch {
      toast({ title: "Could not copy the invite link.", variant: "destructive" });
    }
  };

  const invite = async () => {
    const value = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      toast({ title: "Enter a valid email address.", variant: "destructive" });
      return;
    }
    if (invites.some((entry) => entry.email === value)) {
      toast({ title: `${value} is already on the invite list.` });
      return;
    }
    setInvites((current) => [{ email: value, invitedAt: Date.now() }, ...current]);
    setEmail("");
    try {
      await navigator.clipboard.writeText(
        `Join my workspace on Rocko: ${link}`,
      );
      toast({
        title: "Invite added",
        description: "The invite message is copied — send it to your teammate.",
      });
    } catch {
      toast({ title: "Invite added", description: "Share the link with your teammate." });
    }
  };

  const name =
    user?.displayName?.trim() || user?.username || user?.email?.split("@")[0] || "You";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="narrow" className="pb-20">
        <PageTitle title="Invite" />
        <p className="mt-1 max-w-[460px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
          Bring your team into the workspace. Anyone with the link can open the apps
          and work on previews, notes and git settings with you.
        </p>

        <Card className="mt-6 p-4">
          <p className={MICRO_LABEL}>Invite by email</p>
          <form
            className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center"
            onSubmit={(event) => {
              event.preventDefault();
              void invite();
            }}
          >
            <div className="relative min-w-0 flex-1">
              <Mail
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 z-10 size-3.5 -translate-y-1/2 text-[var(--rocko-faint)]"
                strokeWidth={1.8}
              />
              <TextInput
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="teammate@company.com"
                aria-label="Teammate email"
                size="sm"
                className="pl-8"
              />
            </div>
            <Button type="submit" size="sm" disabled={!email.trim()} className="shrink-0">
              <UserPlus className="size-3.5" strokeWidth={1.9} />
              Invite
            </Button>
          </form>
        </Card>

        <section className="mt-7">
          <div className="flex items-center justify-between gap-2">
            <p className={MICRO_LABEL}>Invite link</p>
            <button
              type="button"
              onClick={() => void copyLink()}
              className="text-[10.5px] font-medium text-[var(--rocko-mid)] transition-colors hover:text-[var(--rocko-fg)]"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <button
            type="button"
            onClick={() => void copyLink()}
            className="mt-2 flex w-full items-center gap-2.5 rounded-[12px] bg-[var(--rocko-fill)] p-2.5 text-left transition-colors hover:bg-[var(--rocko-soft)]"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-bg)] text-[var(--rocko-mid)]">
              <ExternalLink className="size-3.5" strokeWidth={1.8} />
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--rocko-faint)]">
              {link}
            </span>
            <span className="grid size-7 shrink-0 place-items-center rounded-[7px] text-[var(--rocko-faint)]">
              {copied ? (
                <Check className="size-3.5" strokeWidth={2.4} />
              ) : (
                <Copy className="size-3.5" strokeWidth={1.9} />
              )}
            </span>
          </button>
        </section>

        <section className="mt-7">
          <p className={MICRO_LABEL}>Team</p>
          <div className="mt-1">
            <div className="flex items-center gap-3 py-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--rocko-soft)] text-[12px] font-medium text-[var(--rocko-ink-soft)]">
                {name.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium leading-[1.5] text-[var(--rocko-ink-soft)]">
                  {name}
                </span>
                <span className="mt-0.5 block truncate text-[11px] leading-[1.5] text-[var(--rocko-muted)]">
                  {user?.email ?? "Workspace owner"}
                </span>
              </span>
              <span className={MICRO_LABEL}>Owner</span>
            </div>
            {invites.map((entry) => (
              <div
                key={entry.email}
                className="flex items-center gap-3 border-t border-[var(--rocko-hairline)] py-3"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full border border-dashed border-[var(--rocko-line-strong)] text-[var(--rocko-faint)]">
                  <UserPlus className="size-3.5" strokeWidth={1.8} />
                </span>
                <span className="min-w-0 flex-1 truncate text-[12.5px] leading-[1.5] text-[var(--rocko-ink-soft)]">
                  {entry.email}
                </span>
                <StatusPill tone="warning">Pending</StatusPill>
              </div>
            ))}
          </div>
          {invites.length === 0 && (
            <div className="mt-2 flex items-start gap-2.5 rounded-[10px] border border-dashed border-[var(--rocko-line-strong)] px-3 py-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-[6px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
                <UserPlus className="size-3" strokeWidth={1.8} />
              </span>
              <p className="text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                Invites stay pending until your teammate opens the link.
              </p>
            </div>
          )}
        </section>
      </PageShell>
    </div>
  );
}
