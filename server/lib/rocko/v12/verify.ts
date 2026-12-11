import { liquidConfig, runDecision } from "../../liquid";
import { readNoul } from "../shared/decision";

function withTimeout(parent: AbortSignal, ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent.aborted) controller.abort();
  parent.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), Math.max(1, ms));
  timer.unref?.();
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", abort);
    },
  };
}

export interface V12TaskCheck {
  sufficient: boolean | null;
  onTask: boolean | null;
}

export async function taskCheck(input: {
  goal: string;
  findings: string;
  sourceCount: number;
  stage: string;
  signal: AbortSignal;
  timeoutMs: number;
}): Promise<V12TaskCheck | null> {
  if (!liquidConfig()) return null;
  const timed = withTimeout(input.signal, input.timeoutMs);
  try {
    const decision = await runDecision({
      state: {
        task: input.goal.slice(0, 1_500),
        stage: input.stage,
        findings: input.findings.slice(0, 6_000),
        sources: input.sourceCount,
      },
      questions: {
        sufficient: {
          type: "noul",
          instructions:
            "Do the findings contain enough specific information to complete this task in the final answer? Missing facts, vague claims or unsupported current details mean not sufficient.",
          criteria: {
            true: "The task is answerable from these findings with the necessary facts and sources.",
            false: "A required fact, source, comparison point or part of the task is still missing.",
          },
        },
        on_task: {
          type: "noul",
          instructions:
            "Are these findings focused on the current stage only, or do they drift into a later stage, a final answer, a recommendation, or an unrelated subject? Findings that answer a later stage or narrate reasoning are off task.",
          criteria: {
            true: "The output is the output this stage needs and nothing later.",
            false: "The output answers a later stage, gives the final answer, or drifts off task.",
          },
        },
      },
      signal: timed.signal,
      timeoutMs: input.timeoutMs,
    });
    if (!decision) return null;
    const sufficient = readNoul(decision.answers.sufficient);
    const onTask = readNoul(decision.answers.on_task);
    return {
      sufficient: sufficient === null ? null : sufficient >= 0.5,
      onTask: onTask === null ? null : onTask >= 0.5,
    };
  } catch {
    return null;
  } finally {
    timed.done();
  }
}

export async function taskSufficient(input: {
  goal: string;
  findings: string;
  sourceCount: number;
  signal: AbortSignal;
  timeoutMs: number;
}): Promise<boolean | null> {
  const verdict = await taskCheck({ ...input, stage: "research" });
  return verdict?.sufficient ?? null;
}
