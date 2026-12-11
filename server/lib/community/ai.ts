import type { CommunityFeedbackKind } from "@shared/schema";
import { chatMaxTokens, completeChat, isLiquidConfigured } from "../liquid";

/**
 * Liquid AI client for Arc Triage, Rocko's feedback triage agent.
 *
 * LFM3-1.7B classifies the post and rewrites feedback items. When the key is
 * missing, or a call fails or times out, every helper returns null so the post
 * simply publishes untagged for manual triage.
 */

const AI_TIMEOUT_MS = 9_000;
const CLASSIFIER_MODEL_DEFAULT = "lfm3-1.7b";
const WRITER_MODEL_DEFAULT = "lfm3-1.7b";

function configuredModel(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

const classifierModel = () =>
  configuredModel("LIQUID_CLASSIFIER_MODEL", "CLEF_FLASH_MODEL") ||
  CLASSIFIER_MODEL_DEFAULT;
const writerModel = () =>
  configuredModel("LIQUID_WRITER_MODEL", "GLM_FLASH_MODEL") || WRITER_MODEL_DEFAULT;

/** True when an AI transport is configured; false means the pipeline no-ops. */
export function isFeedbackAiConfigured(): boolean {
  return isLiquidConfigured();
}

export async function runModel(
  model: string,
  system: string,
  user: string,
  timeoutMs = AI_TIMEOUT_MS,
  maxTokens = 4_096,
): Promise<string | null> {
  if (!isLiquidConfigured()) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const result = await completeChat({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.2,
      topP: 0.9,
      thinking: false,
      maxTokens: Math.min(chatMaxTokens(), maxTokens),
      signal: controller.signal,
    });
    const text = result.content.trim();
    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Pulls the first JSON object out of a model reply that may add prose. */
function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const truthy = (value: unknown): boolean =>
  value === true || value === "true" || value === "yes" || value === 1;

export type FeedbackClassification = {
  /** Worth triaging on the feedback board. */
  feedback: boolean;
  bug: boolean;
  featureRequest: boolean;
};

const CLASSIFIER_SYSTEM = [
  "You classify posts for a product feedback board.",
  "Decide whether the post is worth triaging as product feedback, and whether it",
  "reports a bug, asks for a feature, or both. Casual chatter, questions answered",
  "by the docs, and off-topic posts are not feedback.",
  'Reply with ONLY a JSON object: {"feedback": boolean, "bug": boolean, "feature_request": boolean}.',
].join(" ");

/** Is this post feedback, and of which kind(s)? Null when unsure/unavailable. */
export async function classifyPostForFeedback(input: {
  title: string;
  body: string;
}): Promise<FeedbackClassification | null> {
  const title = input.title.trim().slice(0, 200);
  const body = input.body.trim().slice(0, 4000);
  if (!title && !body) return null;

  const raw = await runModel(
    classifierModel(),
    CLASSIFIER_SYSTEM,
    `Title: ${title}\n\nPost:\n${body}`,
  );
  if (!raw) return null;
  const parsed = parseJsonObject(raw);
  if (!parsed) return null;

  const classification: FeedbackClassification = {
    feedback: truthy(parsed.feedback ?? parsed.is_feedback),
    bug: truthy(parsed.bug ?? parsed.is_bug),
    featureRequest: truthy(
      parsed.feature_request ?? parsed.featureRequest ?? parsed.feature,
    ),
  };
  // A bug or a feature request is always feedback internally.
  if (classification.bug || classification.featureRequest) classification.feedback = true;
  return classification;
}

export type WrittenFeedbackItem = {
  kind: CommunityFeedbackKind;
  title: string;
  body: string;
};

const WRITER_SYSTEM = [
  "You turn community posts into short feedback board entries.",
  "Write a concise title (max 90 chars) and a one or two sentence description.",
  "If the post reports a bug AND asks for a feature, return two items: one bug,",
  "one feature_request, at most two in total. Never invent facts the post does",
  'not contain. Reply with ONLY JSON: {"items":[{"kind":"bug|feature_request|feedback","title":"...","body":"..."}]}.',
].join(" ");

function normalizeKind(value: unknown): CommunityFeedbackKind {
  const key = String(value ?? "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (key === "bug" || key === "issue" || key === "defect") return "bug";
  if (key === "feature_request" || key === "feature" || key === "request" || key === "idea")
    return "feature_request";
  return "feedback";
}

/** Rewrite the post into short feedback item(s). */
export async function writeFeedbackItems(input: {
  title: string;
  body: string;
  bug: boolean;
  featureRequest: boolean;
}): Promise<WrittenFeedbackItem[] | null> {
  const hints = [
    input.bug ? "It reports a bug." : "",
    input.featureRequest ? "It requests a feature." : "",
  ]
    .filter(Boolean)
    .join(" ");

  const raw = await runModel(
    writerModel(),
    WRITER_SYSTEM,
    `Detected: ${hints || "General product feedback."}\n\nTitle: ${input.title.trim().slice(0, 200)}\n\nPost:\n${input.body.trim().slice(0, 4000)}`,
  );
  if (!raw) return null;
  const parsed = parseJsonObject(raw);
  if (!parsed) return null;
  const list = Array.isArray(parsed.items) ? parsed.items : Array.isArray(parsed) ? parsed : null;
  if (!list) return null;

  const items: WrittenFeedbackItem[] = [];
  for (const entry of list.slice(0, 2)) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const title = String(row.title ?? "").trim().slice(0, 140);
    const body = String(row.body ?? "").trim().slice(0, 1200);
    if (!title) continue;
    items.push({ kind: normalizeKind(row.kind), title, body });
  }
  return items.length > 0 ? items : null;
}
