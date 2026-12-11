import { useCallback, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { AnimatePresence, motion } from "framer-motion";
import { HugeiconsIcon } from "@hugeicons/react";
import { RepeatIcon } from "@hugeicons/core-free-icons";
import { ChatComposer } from "./ChatComposer";
import { CollectionCard } from "./CollectionCard";
import { requestRoutineDraft, type RoutineDraft } from "./marco-stream";
import { useUser } from "@/hooks/use-user";
import {
  createRoutine,
  deleteRoutine,
  fetchRoutines,
  RoutineApiError,
  routineLastRunLabel,
  routineNextRunLabel,
  ROUTINE_SCHEDULE_LABELS,
  type Routine,
  type RoutineSchedule,
} from "./routine-data";

function fallbackSteps(draft: RoutineDraft): string[] {
  return [
    `Naming it “${draft.name}”`,
    `Setting it for ${ROUTINE_SCHEDULE_LABELS[draft.schedule as RoutineSchedule]?.toLowerCase() ?? "on a schedule"} at ${draft.time}`,
    draft.description ? `Adding “${draft.description}”` : "Writing the instructions",
    `Activating “${draft.name}”`,
  ];
}

function fallbackRoutine(text: string): RoutineDraft {
  const clean = text.replace(/\s+/g, " ").trim();
  const name = clean.length > 48 ? `${clean.slice(0, 48).trimEnd()}…` : clean;
  const draft: RoutineDraft = {
    name,
    description: "",
    time: "09:00",
    schedule: "daily",
    prompt: text.trim(),
    steps: [],
  };
  return { ...draft, steps: fallbackSteps(draft) };
}

function errorMessage(error: unknown): string {
  if (error instanceof RoutineApiError) {
    return error.status === 401
      ? "Sign in to schedule routines."
      : error.message;
  }
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function RoutinesPage() {
  const [, navigate] = useLocation();
  const { data: user, isLoading: userLoading } = useUser();
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => {
    if (typeof window === "undefined") return "";
    const pending = window.sessionStorage.getItem("rocko.routineDraft");
    if (pending) window.sessionStorage.removeItem("rocko.routineDraft");
    return pending ?? "";
  });
  const [generating, setGenerating] = useState(false);
  const [statusSteps, setStatusSteps] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) {
      setRoutines([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setRoutines(await fetchRoutines());
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const generate = async (value: string): Promise<boolean> => {
    const prompt = value.trim();
    if (!prompt || generating || !user) return false;

    setGenerating(true);
    setNotice(null);
    setStatusSteps(["Reading your routine request…"]);
    try {
      const generated = (await requestRoutineDraft(prompt)) ?? fallbackRoutine(prompt);
      const steps = generated.steps.length > 0 ? generated.steps : fallbackSteps(generated);
      for (const step of steps.slice(0, 5)) {
        await new Promise((resolve) => window.setTimeout(resolve, 550));
        setStatusSteps((current) => [...current, step]);
      }
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      const routine = await createRoutine({
        name: generated.name,
        description: generated.description,
        time: generated.time,
        schedule: generated.schedule as RoutineSchedule,
        prompt: generated.prompt,
      });
      setRoutines((current) => [routine, ...current]);
      setDraft("");
      setNotice(`“${routine.name}” added to routines.`);
      window.dispatchEvent(new CustomEvent("rocko:routines-updated"));
      return true;
    } catch (error) {
      setNotice(errorMessage(error));
      return false;
    } finally {
      setGenerating(false);
      setStatusSteps([]);
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteRoutine(id);
      setRoutines((current) => current.filter((routine) => routine.id !== id));
      setNotice("Routine deleted.");
      window.dispatchEvent(new CustomEvent("rocko:routines-updated"));
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setConfirmId(null);
    }
  };

  const signedOut = !userLoading && !user;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[820px] px-4 pb-16 md:px-6">
        <div className="mx-auto w-full max-w-[620px] pb-2 pt-10 sm:pt-16">
          {generating ? (
            <div
              className="mb-5 flex min-h-[52px] flex-col items-start gap-1.5 text-left"
              aria-live="polite"
            >
              {statusSteps.slice(-3).map((step, index, visible) => (
                <p
                  key={`${step}-${index}`}
                  className="text-[13px] leading-tight transition-colors"
                  style={{
                    color:
                      index === visible.length - 1
                        ? "var(--rocko-muted)"
                        : index === visible.length - 2
                          ? "color-mix(in srgb, var(--rocko-fg) 26%, transparent)"
                          : "color-mix(in srgb, var(--rocko-fg) 18%, transparent)",
                  }}
                >
                  {step}
                </p>
              ))}
            </div>
          ) : (
            <h2 className="mb-6 text-center text-balance text-[24px] font-medium leading-[1.2] tracking-[-0.02em] text-[var(--rocko-fg)] sm:mb-8 md:text-[27px]">
              What should be automated?
            </h2>
          )}
          <ChatComposer
            value={draft}
            onChange={setDraft}
            onSubmit={generate}
            busy={generating}
            disabled={signedOut}
            autoFocus
            showTools={false}
            placeholder={
              signedOut
                ? "Sign in to schedule routines…"
                : "Describe the routine you want Rocko to set up…"
            }
          />
          {!generating && notice && (
            <p className="marco-step-in mt-2 text-center text-[11.5px] leading-relaxed text-[var(--rocko-mid-soft)]">
              {notice}
            </p>
          )}
          {loadError && (
            <p className="mt-2 text-center text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
              {loadError}
            </p>
          )}
        </div>

        <div className="mx-auto mt-12 w-full">
          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-[15px] font-medium leading-tight text-foreground">
                Scheduled routines
              </h2>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                Rocko runs these at the scheduled time with your connected apps.
              </p>
            </div>
            {routines.length > 0 && (
              <span className="shrink-0 rounded-full bg-[var(--rocko-fill)] px-2.5 py-1 text-[11px] font-medium text-[var(--rocko-mid-soft)]">
                {routines.length} {routines.length === 1 ? "routine" : "routines"}
              </span>
            )}
          </div>

          {loading ? (
            <div className="mt-4 flex items-center gap-3 rounded-[14px] border border-dashed border-[var(--rocko-line-strong)] px-4 py-5">
              <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
                <HugeiconsIcon icon={RepeatIcon} size={15} strokeWidth={1.8} />
              </span>
              <p className="text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
                Loading routines…
              </p>
            </div>
          ) : routines.length === 0 ? (
            <div className="mt-4 flex items-center gap-3 rounded-[14px] border border-dashed border-[var(--rocko-line-strong)] px-4 py-5">
              <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
                <HugeiconsIcon icon={RepeatIcon} size={15} strokeWidth={1.8} />
              </span>
              <p className="text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
                {signedOut
                  ? "Sign in to schedule routines and keep them running."
                  : "No routines yet. Describe one above and it will appear here."}
              </p>
            </div>
          ) : (
            <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
              <AnimatePresence initial={false}>
                {routines.map((routine) => (
                  <motion.li
                    key={routine.id}
                    layout
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.98 }}
                    transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <CollectionCard
                      name={routine.name}
                      meta={
                        <>
                          <span className="shrink-0">
                            {ROUTINE_SCHEDULE_LABELS[routine.schedule] ?? "Scheduled"}
                          </span>
                          <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-current" />
                          <span className="truncate">{routineNextRunLabel(routine)}</span>
                        </>
                      }
                      description={routine.description || routine.prompt}
                      footerPrimary={routineNextRunLabel(routine)}
                      footerTag={ROUTINE_SCHEDULE_LABELS[routine.schedule] ?? "Routine"}
                      footerHint={routineLastRunLabel(routine)}
                      confirming={confirmId === routine.id}
                      onOpen={() => navigate(`/build/routines/${routine.id}`)}
                      onDelete={() =>
                        confirmId === routine.id
                          ? void remove(routine.id)
                          : setConfirmId(routine.id)
                      }
                      onCancel={() => setConfirmId(null)}
                    />
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
