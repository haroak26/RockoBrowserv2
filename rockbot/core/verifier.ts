import { z } from "zod";
import type { ModelClient } from "../models/client";
import { collect } from "../models/client";
import type { Sandbox } from "../sandbox/types";
import type { TaskOutcome } from "./planner_types";
import { verifierUserPrompt, type PromptContext } from "../prompts/index";
import { clip } from "../context/truncation";

const resultSchema = z.object({
  ok: z.boolean(),
  issues: z.array(z.string()).max(12).optional(),
  fix_tasks: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(90),
      }),
    )
    .max(2)
    .optional(),
});

export interface VerificationResult {
  ok: boolean;
  issues: string[];
  fixTasks: { title: string }[];
}

const OK: VerificationResult = { ok: true, issues: [], fixTasks: [] };

export async function verifyTurn(input: {
  client: ModelClient;
  sandbox: Sandbox;
  signal: AbortSignal;
  request: string;
  tasks: TaskOutcome[];
  finalDraft: string;
  artifacts: { name: string; path: string }[];
  toolResults: string[];
  context: PromptContext;
  onUsage?: (usage: Record<string, number> | null) => void;
}): Promise<VerificationResult> {
  if (!input.request.trim()) return OK;
  const previews = await Promise.all(
    input.artifacts.slice(0, 6).map(async (file) => {
      let preview = "";
      try {
        const content = await input.sandbox.readFile(file.path);
        preview = clip(content, 2_000);
      } catch {
        preview = "(file could not be read)";
      }
      return { ...file, preview };
    }),
  );
  const prompt = verifierUserPrompt({
    request: input.request,
    tasks: input.tasks.map((task) => ({
      title: task.title,
      status: task.status,
      ...(task.summary ? { summary: task.summary } : {}),
    })),
    finalDraft: input.finalDraft,
    artifacts: previews,
    toolResults: input.toolResults,
  });
  try {
    const message = await collect(
      input.client.stream(
        [
          { role: "system", content: prompt },
          { role: "user", content: "Return the JSON verdict now." },
        ],
        null,
        {
          temperature: 0,
          maxTokens: 900,
          responseFormat: { type: "json_object" },
          signal: input.signal,
        },
      ),
    );
    input.onUsage?.(message.usage);
    const text = message.content.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return OK;
    const parsed = resultSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    if (!parsed.success) return OK;
    return {
      ok: parsed.data.ok,
      issues: parsed.data.issues ?? [],
      fixTasks: parsed.data.fix_tasks ?? [],
    };
  } catch {
    return OK;
  }
}
