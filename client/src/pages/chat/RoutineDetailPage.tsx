import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/button";
import { SettingsSaveBar } from "@/components/settings-ui";
import {
  OpenDropdown,
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { TextInput, Textarea } from "@/components/text-input";
import {
  fetchRoutine,
  runRoutineNow,
  routineLastRunLabel,
  routineNextRunLabel,
  RoutineApiError,
  ROUTINE_SCHEDULE_LABELS,
  updateRoutine,
  type Routine,
  type RoutineSchedule,
} from "./routine-data";

const SCHEDULES: RoutineSchedule[] = ["daily", "weekdays", "weekly"];

function errorMessage(error: unknown): string {
  if (error instanceof RoutineApiError) {
    return error.status === 401 ? "Sign in to manage routines." : error.message;
  }
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function RoutineDetailPage({ routineId }: { routineId: string }) {
  const [routine, setRoutine] = useState<Routine | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [time, setTime] = useState("09:00");
  const [schedule, setSchedule] = useState<RoutineSchedule>("daily");
  const [prompt, setPrompt] = useState("");
  const [scheduleOpen, setScheduleOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchRoutine(routineId);
      setRoutine(next);
      setName(next.name);
      setDescription(next.description);
      setTime(next.time);
      setSchedule(next.schedule);
      setPrompt(next.prompt);
      setError(null);
      window.dispatchEvent(new CustomEvent("rocko:routines-updated"));
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [routineId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center">
        <p className="text-[13px] text-fg-muted">Loading routine…</p>
      </div>
    );
  }

  if (!routine) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center">
        <p className="text-[13px] text-fg-muted">
          {error ?? "This routine could not be found."}
        </p>
      </div>
    );
  }

  const dirty =
    name !== routine.name ||
    description !== routine.description ||
    time !== routine.time ||
    schedule !== routine.schedule ||
    prompt !== routine.prompt;

  const reset = () => {
    setName(routine.name);
    setDescription(routine.description);
    setTime(routine.time);
    setSchedule(routine.schedule);
    setPrompt(routine.prompt);
  };

  const saveRoutine = async () => {
    if (saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const next = await updateRoutine(routine.id, {
        name: name.trim() || routine.name,
        description: description.trim(),
        time,
        schedule,
        prompt: prompt.trim() || routine.prompt,
        timeZone: routine.timeZone,
      });
      setRoutine(next);
      setName(next.name);
      setDescription(next.description);
      setTime(next.time);
      setSchedule(next.schedule);
      setPrompt(next.prompt);
      setError(null);
      setNotice("Routine saved.");
      window.dispatchEvent(new CustomEvent("rocko:routines-updated"));
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    if (running) return;
    setRunning(true);
    setNotice(null);
    try {
      await runRoutineNow(routine.id);
      setNotice("Routine queued. The result will appear here when it finishes.");
      window.setTimeout(() => void load(), 6_000);
      window.setTimeout(() => void load(), 18_000);
    } catch (runError) {
      setError(errorMessage(runError));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void saveRoutine();
        }}
        className="mx-auto w-full max-w-[720px] px-4 pb-8 pt-6 md:px-6"
      >
        <div className="space-y-5">
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-fg-soft">
              Name
            </span>
            <TextInput
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Routine name"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-fg-soft">
              Description
            </span>
            <TextInput
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What is this routine for?"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="mb-1.5 block text-[12px] font-medium text-fg-soft">
                Time
              </span>
              <TextInput
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                aria-label="Time"
              />
            </div>
            <div>
              <span className="mb-1.5 block text-[12px] font-medium text-fg-soft">
                Repeat
              </span>
              <div className="relative">
                <OpenDropdown
                  open={scheduleOpen}
                  onClick={() => setScheduleOpen((open) => !open)}
                  value={ROUTINE_SCHEDULE_LABELS[schedule]}
                  aria-label="Repeat"
                  className="!h-9 max-md:!h-10 !rounded-[10px] !px-3 !py-0"
                />
                {scheduleOpen && (
                  <>
                    <OpenDropdownBackdrop onClick={() => setScheduleOpen(false)} />
                    <OpenDropdownMenu>
                      {SCHEDULES.map((option) => (
                        <OpenDropdownItem
                          key={option}
                          selected={schedule === option}
                          onClick={() => {
                            setSchedule(option);
                            setScheduleOpen(false);
                          }}
                        >
                          {ROUTINE_SCHEDULE_LABELS[option]}
                        </OpenDropdownItem>
                      ))}
                    </OpenDropdownMenu>
                  </>
                )}
              </div>
            </div>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-fg-soft">
              What Rocko runs
            </span>
            <Textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="What should Rocko do each time?"
              className="min-h-[140px]"
            />
          </label>

          <p className="text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
            Next run: {routineNextRunLabel(routine)} · {routine.timeZone}
          </p>
        </div>
      </form>

      <div className="mx-auto w-full max-w-[720px] px-4 pb-8 md:px-6">
        <section className="rounded-[14px] border border-[var(--rocko-line-strong)] bg-[var(--rocko-surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[12px] font-medium text-fg-soft">Last run</h2>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                {routineLastRunLabel(routine)}
              </p>
            </div>
            <Button
              type="button"
              design="pill-secondary"
              size="sm"
              onClick={() => void runNow()}
              isLoading={running}
            >
              Run now
            </Button>
          </div>
          {routine.lastStatus === "missing-connections" ? (
            <p className="mt-3 text-[12px] leading-relaxed text-[var(--rocko-danger-text)]">
              {routine.lastError || "Some connected apps were unavailable."}
            </p>
          ) : routine.lastStatus === "failed" ? (
            <p className="mt-3 text-[12px] leading-relaxed text-[var(--rocko-danger-text)]">
              {routine.lastError || "The routine could not finish."}
            </p>
          ) : null}
          {routine.lastResult ? (
            <div className="mt-3 max-h-[320px] overflow-y-auto whitespace-pre-wrap break-words rounded-[10px] bg-[var(--rocko-fill)] p-3 text-[12.5px] leading-relaxed text-[var(--rocko-ink-soft)] [overflow-wrap:anywhere]">
              {routine.lastResult}
            </div>
          ) : null}
        </section>
        {notice ? (
          <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
            {error}
          </p>
        ) : null}
      </div>

      <div className="mx-auto w-full max-w-[720px] px-4 pb-16 md:px-6">
        <SettingsSaveBar
          onSave={() => void saveRoutine()}
          onCancel={reset}
          hasChanges={dirty}
          isSaving={saving}
          saveLabel="Save routine"
          className="mt-2 border-t border-border pt-4"
        />
      </div>
    </div>
  );
}
