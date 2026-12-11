import { useEffect, useMemo, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  SparklesIcon,
  Edit02Icon,
  MagicWand01Icon,
  RefreshIcon,
  Analytics01Icon,
} from "@hugeicons/core-free-icons";
import { Button } from "@/components/button";
import { RockoModal, RockoToggle } from "@/components/rocko";
import { Textarea } from "@/components/text-input";
import { cn } from "@/lib/utils";

interface StyleAxisScore {
  key: string;
  label: string;
  low: string;
  high: string;
  value: number | null;
}

interface StyleBreakdown {
  samples: number;
  spellingRegion: "us" | "uk" | "mixed" | "unknown";
  axes: StyleAxisScore[];
}

interface UserStyle {
  instructions: string;
  enabled: boolean;
  status: "learning" | "ready" | "manual" | "relearning";
  promptSamples: number;
  testSamples: number;
  learnEnabled: boolean;
  manualEdited: boolean;
  compiledAt?: number;
  updatedAt: number;
}

const TARGET = 10;
const MIN_TEST_CHARS = 200;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as {
    message?: unknown;
  };
  if (!response.ok) {
    throw new Error(
      typeof body.message === "string" ? body.message : "Something went wrong.",
    );
  }
  return body as T;
}

function statusLabel(style: UserStyle): string {
  if (style.status === "manual") return "Edited by you";
  if (style.status === "ready") return "Ready";
  return `Learning ${style.promptSamples}/${TARGET}`;
}

export function UserStylePanel({ onChanged }: { onChanged?: () => void }) {
  const [style, setStyle] = useState<UserStyle | null>(null);
  const [breakdown, setBreakdown] = useState<StyleBreakdown | null>(null);
  const [questions, setQuestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [scoresOpen, setScoresOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [answers, setAnswers] = useState<string[]>(["", "", "", "", ""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRelearn, setConfirmRelearn] = useState(false);

  const apply = (payload: {
    style: UserStyle;
    questions?: string[];
    breakdown?: StyleBreakdown | null;
  }) => {
    setStyle(payload.style);
    if (payload.questions) setQuestions(payload.questions);
    if (payload.breakdown !== undefined) setBreakdown(payload.breakdown);
    setDraft(payload.style.instructions);
  };

  useEffect(() => {
    let active = true;
    void request<{
      style: UserStyle;
      questions: string[];
      breakdown: StyleBreakdown;
    }>("/api/me/user-style")
      .then((payload) => {
        if (active) apply(payload);
      })
      .catch(() => {
        if (active) setStyle(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const progress = useMemo(
    () => Math.min(100, Math.round((style?.promptSamples ?? 0) / TARGET * 100)),
    [style?.promptSamples],
  );

  if (loading || !style) return null;

  const save = async (
    next: Partial<UserStyle> & { instructions?: string },
  ): Promise<boolean> => {
    setBusy(true);
    setError("");
    try {
      const payload = await request<{
        style: UserStyle;
        breakdown?: StyleBreakdown | null;
      }>("/api/me/user-style", {
        method: "PUT",
        body: JSON.stringify(next),
      });
      apply({ style: payload.style });
      onChanged?.();
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submitTest = async () => {
    setBusy(true);
    setError("");
    try {
      const payload = await request<{
        style: UserStyle;
        questions: string[];
        breakdown?: StyleBreakdown | null;
      }>(
        "/api/me/user-style/test",
        {
          method: "POST",
          body: JSON.stringify({ answers }),
        },
      );
      apply(payload);
      setTesting(false);
      setAnswers(["", "", "", "", ""]);
      onChanged?.();
    } catch (testError) {
      setError(
        testError instanceof Error ? testError.message : "Could not read that style.",
      );
    } finally {
      setBusy(false);
    }
  };

  const relearn = async () => {
    if (!confirmRelearn) {
      setConfirmRelearn(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = await request<{
        style: UserStyle;
        questions: string[];
        breakdown?: StyleBreakdown | null;
      }>(
        "/api/me/user-style/relearn",
        { method: "POST" },
      );
      apply(payload);
      setConfirmRelearn(false);
      onChanged?.();
    } catch (relearnError) {
      setError(
        relearnError instanceof Error ? relearnError.message : "Could not reset style.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="mt-5 rounded-[16px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-4 shadow-xs">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[var(--rocko-fill)] text-[var(--rocko-fg)]">
            <HugeiconsIcon icon={SparklesIcon} size={17} strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setScoresOpen(true)}
                className="text-[13px] font-medium text-[var(--rocko-fg)] transition-colors hover:text-[var(--rocko-mid)]"
              >
                User style
              </button>
              <span className="rounded-full bg-[var(--rocko-fill)] px-2 py-0.5 text-[9.5px] font-medium uppercase tracking-[0.04em] text-[var(--rocko-faint)]">
                Made for you
              </span>
              <span className="text-[10.5px] text-[var(--rocko-muted)]">
                {statusLabel(style)}
              </span>
            </div>
            <p className="mt-1 max-w-[560px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Rocko learns how you write and uses it only for emails, messages, posts,
              documents and other content written as you. Never for its own answers or
              commentary.
            </p>
          </div>
          <RockoToggle
            checked={style.learnEnabled}
            disabled={style.status === "ready" || style.status === "manual"}
            onCheckedChange={(learnEnabled) => void save({ learnEnabled })}
            aria-label="Learn writing style"
          />
        </div>

        <div className="mt-3 flex items-center gap-2">
          <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--rocko-fill)]">
            <span
              className="block h-full rounded-full bg-[var(--rocko-fg)] transition-[width] duration-300 ease-spring"
              style={{ width: `${progress}%` }}
            />
          </div>
          <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--rocko-faint)]">
            {style.promptSamples}/{TARGET} prompts
          </span>
          {style.testSamples > 0 ? (
            <span className="shrink-0 text-[10.5px] text-[var(--rocko-faint)]">
              · test done
            </span>
          ) : null}
        </div>

        {error ? (
          <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
            {error}
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            design="pill-secondary"
            size="xs"
            onClick={() => {
              setDraft(style.instructions);
              setError("");
              setEditing(true);
            }}
          >
            <HugeiconsIcon icon={Edit02Icon} size={12} strokeWidth={2} />
            {style.instructions ? "Edit style" : "Write style"}
          </Button>
          <Button
            type="button"
            design="pill-secondary"
            size="xs"
            onClick={() => setScoresOpen(true)}
          >
            <HugeiconsIcon icon={Analytics01Icon} size={12} strokeWidth={2} />
            View scores
          </Button>
          <Button
            type="button"
            design="pill-secondary"
            size="xs"
            onClick={() => {
              setError("");
              setTesting(true);
            }}
          >
            <HugeiconsIcon icon={MagicWand01Icon} size={12} strokeWidth={2} />
            Improve with 5 questions
          </Button>
          <Button
            type="button"
            design="pill-ghost"
            size="xs"
            onClick={() => void relearn()}
            disabled={busy}
            className={cn(confirmRelearn && "text-[var(--rocko-danger-text)]")}
          >
            <HugeiconsIcon icon={RefreshIcon} size={12} strokeWidth={2} />
            {confirmRelearn ? "Confirm relearn" : "Relearn"}
          </Button>
        </div>
      </section>

      <RockoModal
        open={editing}
        onClose={() => setEditing(false)}
        labelledBy="user-style-edit-title"
        className="max-w-[680px]"
      >
        <h3 id="user-style-edit-title" className="text-[14px] font-medium text-[var(--rocko-fg)]">
          Edit user style
        </h3>
        <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
          Saving your own version freezes automatic learning. Press Relearn to start a
          fresh 10-prompt cycle.
        </p>
        <Textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={2_000}
          placeholder="Describe how you write: tone, sentence length, structure, spelling convention and words you avoid."
          className="mt-3 min-h-[260px] resize-y"
        />
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-[10.5px] text-[var(--rocko-faint)]">
            {draft.length}/2000 · no em dashes
          </span>
          <div className="flex items-center gap-1.5">
            <Button type="button" design="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              design="primary"
              size="sm"
              isLoading={busy}
              disabled={!draft.trim()}
              onClick={() => {
                void save({ instructions: draft }).then((ok) => {
                  if (ok) setEditing(false);
                });
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </RockoModal>

      <RockoModal
        open={scoresOpen}
        onClose={() => setScoresOpen(false)}
        labelledBy="user-style-scores-title"
        className="max-w-[820px]"
      >
        <h3 id="user-style-scores-title" className="text-[14px] font-medium text-[var(--rocko-fg)]">
          How Rocko reads your writing
        </h3>
        <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
          Current score for every signal Rocko tracks, based on {breakdown?.samples ?? 0}{" "}
          writing sample{(breakdown?.samples ?? 0) === 1 ? "" : "s"}. These scores only
          apply to content written as you.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--rocko-faint)]">
          <span className="rounded-full bg-[var(--rocko-fill)] px-2 py-0.5 text-[9.5px] font-medium uppercase tracking-[0.04em]">
            Spelling:{" "}
            {breakdown?.spellingRegion === "us"
              ? "US English"
              : breakdown?.spellingRegion === "uk"
                ? "UK English"
                : breakdown?.spellingRegion === "mixed"
                  ? "Mixed"
                  : "Unknown"}
          </span>
        </div>
        {!breakdown || breakdown.samples === 0 ? (
          <div className="mt-4 rounded-[12px] border border-dashed border-[var(--rocko-line-strong)] px-4 py-6 text-center text-[12px] text-[var(--rocko-muted)]">
            Rocko is still learning. Complete real prompts or the five-question test
            to build your style scores.
          </div>
        ) : (
          <div className="mt-4 max-h-[58dvh] overflow-y-auto pr-1">
            <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              {breakdown.axes.map((axis) => (
                <div key={axis.key} className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-[11.5px] font-medium text-[var(--rocko-ink-soft)]">
                      {axis.label}
                    </span>
                    <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--rocko-faint)]">
                      {axis.value === null ? "—" : Math.round(axis.value * 100)}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--rocko-fill)]">
                    <span
                      className="block h-full rounded-full bg-[var(--rocko-fg)]"
                      style={{ width: `${Math.max(0, Math.min(100, (axis.value ?? 0) * 100))}%` }}
                    />
                  </div>
                  <div className="mt-0.5 flex justify-between gap-2 text-[9.5px] leading-none text-[var(--rocko-faint)]">
                    <span className="truncate">{axis.low}</span>
                    <span className="truncate text-right">{axis.high}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="mt-3 flex justify-end">
          <Button type="button" design="ghost" size="sm" onClick={() => setScoresOpen(false)}>
            Close
          </Button>
        </div>
      </RockoModal>

      <RockoModal
        open={testing}
        onClose={() => setTesting(false)}
        labelledBy="user-style-test-title"
        className="max-w-[760px]"
      >
        <h3 id="user-style-test-title" className="text-[14px] font-medium text-[var(--rocko-fg)]">
          Five writing samples
        </h3>
        <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
          Write naturally. Rocko reads how you write, not what you write, and ignores
          typos and mistakes. Each answer needs at least {MIN_TEST_CHARS} characters.
        </p>
        <div className="mt-3 max-h-[52dvh] space-y-3 overflow-y-auto pr-1">
          {(questions.length === 5
            ? questions
            : ["", "", "", "", ""]
          ).map((question, index) => (
            <label key={index} className="block">
              <span className="text-[11.5px] font-medium text-[var(--rocko-ink-soft)]">
                {index + 1}. {question}
              </span>
              <Textarea
                value={answers[index] ?? ""}
                onChange={(event) =>
                  setAnswers((current) =>
                    current.map((entry, entryIndex) =>
                      entryIndex === index ? event.target.value : entry,
                    ),
                  )
                }
                className="mt-1 min-h-[90px] resize-y"
                maxLength={20_000}
              />
              <span className="mt-0.5 block text-[10px] text-[var(--rocko-faint)]">
                {(answers[index] ?? "").length}/{MIN_TEST_CHARS}
              </span>
            </label>
          ))}
        </div>
        {error ? (
          <p className="mt-2 text-[11.5px] text-[var(--rocko-danger-text)]">{error}</p>
        ) : null}
        <div className="mt-3 flex justify-end gap-1.5">
          <Button type="button" design="ghost" size="sm" onClick={() => setTesting(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            design="primary"
            size="sm"
            isLoading={busy}
            disabled={answers.some((answer) => answer.trim().length < MIN_TEST_CHARS)}
            onClick={() => void submitTest()}
          >
            Build my style
          </Button>
        </div>
      </RockoModal>
    </>
  );
}
