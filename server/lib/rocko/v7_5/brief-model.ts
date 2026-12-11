import { completeChat } from "../../liquid";
import {
  briefModel,
  v75BriefMaxTokens,
  v75BriefModelTimeoutMs,
} from "./config";

function jsonPayload(value: string): Record<string, unknown> | null {
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(value.slice(start, end + 1));
    if (Array.isArray(parsed)) return { points: parsed };
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function extractBriefJson(input: {
  system: string;
  user: string;
  signal: AbortSignal;
  onUsage?: (usage: unknown) => void;
  onModelCall?: () => void;
  log?: (message: string) => void;
}): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (input.signal.aborted) controller.abort();
  input.signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), v75BriefModelTimeoutMs());
  timer.unref?.();
  try {
    const result = await completeChat({
      model: briefModel(),
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ],
      maxTokens: v75BriefMaxTokens(),
      temperature: 0.1,
      signal: controller.signal,
    });
    input.onModelCall?.();
    input.onUsage?.(result.usage);
    const content = result.content.trim();
    const payload = jsonPayload(content) ?? jsonPayload(result.reasoning ?? "");
    input.log?.(
      `brief-model model=${briefModel()} content=${content.length} reasoning=${
        result.reasoning?.length ?? 0
      } parsed=${payload ? "yes" : "no"} preview=${JSON.stringify(content.slice(0, 240))}`,
    );
    return payload;
  } catch (error) {
    input.log?.(
      `brief-model failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener("abort", abort);
  }
}
