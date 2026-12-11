import type { PipelineContext } from "../shared/types";
import { completeModel } from "../shared/model";
import { v7RepairMaxTokens } from "./budget";
import { buildTurnSystemPrompt } from "./prompts";
import type { V7Evidence, V7Plan, V7Verification } from "./types";

function repairDirective(verification: V7Verification): string {
  const issues = verification.checks
    .filter((entry) => entry.status === "fail" || entry.status === "warn")
    .slice(0, 10)
    .map((entry) => `- ${entry.label}: ${entry.detail ?? entry.status}`);
  return [
    "Repair the answer using the verification issues below.",
    "Keep the strong parts, fix every listed issue, and return the complete corrected answer only.",
    issues.join("\n"),
  ].join("\n");
}

export async function repairAnswerV7(input: {
  plan: V7Plan;
  evidence: V7Evidence;
  draft: string;
  verification: V7Verification;
  message: string;
  ctx: PipelineContext;
}): Promise<string | null> {
  const directive = repairDirective(input.verification);
  const systemPrompt = buildTurnSystemPrompt({
    plan: input.plan,
    evidence: input.evidence,
    turnIndex: 2,
    toolsEnabled: false,
    directive,
  });
  const result = await completeModel(
    [
      { role: "user", content: input.message.slice(0, 6_000) },
      { role: "assistant", content: input.draft.slice(0, 8_000) },
      {
        role: "user",
        content:
          "Fix the answer above using the verification issues. Return the complete corrected answer now.",
      },
    ],
    input.ctx.signal,
    {
      systemPrompt,
      thinking: false,
      maxTokens: Math.min(v7RepairMaxTokens(), input.plan.contract.writer.maxTokens),
      temperature: 0.2,
    },
  );
  input.ctx.metrics.modelCalls += 1;
  input.ctx.metrics.retries += 1;
  const text = result.content.trim();
  if (!text) {
    input.ctx.metrics.fallbackReasons.push("repair-empty");
    return null;
  }
  return text;
}

export async function repairReasoningAnswerV7(input: {
  plan: V7Plan;
  evidence: V7Evidence;
  draft: string;
  message: string;
  ctx: PipelineContext;
}): Promise<string | null> {
  const directive = [
    "The previous draft was analysis, not a finished answer.",
    "Rewrite it as the finished answer only.",
    "Remove all reasoning, step-by-step thinking, notes, plans and commentary about the request.",
    "Keep every useful fact and detail, answer the user's request directly and return only the final answer.",
  ].join(" ");
  const systemPrompt = buildTurnSystemPrompt({
    plan: input.plan,
    evidence: input.evidence,
    turnIndex: 2,
    toolsEnabled: false,
    directive,
  });
  const result = await completeModel(
    [
      { role: "user", content: input.message.slice(0, 6_000) },
      { role: "assistant", content: input.draft.slice(0, 8_000) },
      {
        role: "user",
        content:
          "Rewrite the draft above as the finished answer only. Remove all reasoning, analysis, notes and plans. Return only the final answer.",
      },
    ],
    input.ctx.signal,
    {
      systemPrompt,
      thinking: false,
      maxTokens: Math.min(v7RepairMaxTokens(), input.plan.contract.writer.maxTokens),
      temperature: 0.2,
    },
  );
  input.ctx.metrics.modelCalls += 1;
  input.ctx.metrics.retries += 1;
  const text = result.content.trim();
  if (!text) {
    input.ctx.metrics.fallbackReasons.push("reasoning-repair-empty");
    return null;
  }
  return text;
}
