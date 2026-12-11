import { useState } from "react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { useToast } from "@/hooks/use-toast";
import {
  useCreateInternalAccessCode,
  useInternalAccessCodes,
  type InternalAccessCode,
} from "@/hooks/use-internal";
import { LabeledField } from "@/components/internal/bits";
import { ReviewPageShell } from "@/components/review/bits";
import { AdminCard } from "@/components/internal/admin-ui";

function displayCode(code: string): string {
  const raw = code.replace(/[^A-Z0-9]/gi, "").toUpperCase();
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}

async function copyCode(code: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(displayCode(code));
  } catch {
    // Clipboard access can be denied; the code stays visible to copy by hand.
  }
}

function CodeRow({ entry }: { entry: InternalAccessCode }) {
  return (
    <li className="flex items-center gap-3 border-b border-border-subtle py-2.5 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="font-mono text-[13px] tracking-[0.08em] text-foreground">
          {displayCode(entry.code)}
        </p>
        <p className="truncate text-[11px] text-fg-muted">
          {entry.name}
          {entry.email ? ` · ${entry.email}` : ""}
        </p>
      </div>
      <span
        className={
          entry.redeemedAt
            ? "shrink-0 rounded-full bg-surface-hover px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.06em] text-fg-faint"
            : "shrink-0 rounded-full bg-surface-hover px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.06em] text-foreground"
        }
      >
        {entry.redeemedAt ? "Used" : "Open"}
      </span>
      <Button
        type="button"
        design="ghost"
        size="xs"
        onClick={() => void copyCode(entry.code)}
      >
        Copy
      </Button>
    </li>
  );
}

export default function AdminAccessCodes() {
  const { toast } = useToast();
  const { data, isLoading } = useInternalAccessCodes();
  const createCode = useCreateInternalAccessCode();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [created, setCreated] = useState<InternalAccessCode | null>(null);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    createCode.mutate(
      {
        name: name.trim(),
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      {
        onSuccess: ({ code }) => {
          setCreated(code);
          setName("");
          setEmail("");
          setNote("");
          toast({ title: "Code created", description: displayCode(code.code), variant: "success" });
        },
        onError: (err) =>
          toast({ title: "Failed to create code", description: err.message, variant: "destructive" }),
      },
    );
  };

  return (
    <ReviewPageShell
      title="Access codes"
      description="Create one-time invitation codes for the welcome screen."
    >
      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <AdminCard
          title="Create a code"
          description="Name is required. Email links the code to an existing account."
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            <LabeledField label="Name">
              <TextInput
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Maya"
                maxLength={100}
                autoFocus
              />
            </LabeledField>

            <LabeledField label="Email" hint="Optional. Links to this account when redeemed.">
              <TextInput
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="maya@example.com"
                autoComplete="off"
              />
            </LabeledField>

            <LabeledField label="Note" hint="Optional internal note.">
              <TextInput
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Beta 1"
                maxLength={280}
              />
            </LabeledField>

            <div className="flex justify-end">
              <Button
                type="submit"
                design="pill-secondary"
                size="md"
                isLoading={createCode.isPending}
                disabled={!name.trim()}
              >
                Create code
              </Button>
            </div>
          </form>

          {created ? (
            <div className="mt-4 rounded-xl border border-border bg-surface-muted p-3">
              <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-faint">
                New code for {created.name}
              </p>
              <div className="mt-1.5 flex items-center justify-between gap-3">
                <span className="font-mono text-[18px] tracking-[0.18em] text-foreground">
                  {displayCode(created.code)}
                </span>
                <Button
                  type="button"
                  design="ghost"
                  size="xs"
                  onClick={() => void copyCode(created.code)}
                >
                  Copy
                </Button>
              </div>
            </div>
          ) : null}
        </AdminCard>

        <AdminCard title="Recent codes">
          {isLoading ? (
            <div className="space-y-2 py-1">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-9 w-full animate-pulse rounded bg-surface-hover" />
              ))}
            </div>
          ) : !data || data.codes.length === 0 ? (
            <p className="py-4 text-[13px] text-fg-muted">No codes yet.</p>
          ) : (
            <ul className="-my-2.5">
              {data.codes.map((entry) => (
                <CodeRow key={entry.id} entry={entry} />
              ))}
            </ul>
          )}
        </AdminCard>
      </div>
    </ReviewPageShell>
  );
}
