import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { UserSkillConfig, UserStyleConfig } from "@shared/schema";
import { completeChat } from "../../liquid";
import {
  compileStyleInstructions,
  contentTemperature,
  mergeStyleSamples,
  parseStyleSignals,
  styleAxisEntries,
  styleAxisList,
  type StyleAxisEntry,
  type StyleSignals,
  type SpellingRegion,
} from "./style";

export const USER_STYLE_SKILL_ID = "user_style";
export const USER_STYLE_SAMPLE_TARGET = 10;
export const USER_STYLE_TEST_QUESTIONS = [
  "Write a short professional email asking someone for an update.",
  "Write a casual message to a teammate or friend.",
  "Write a short bio or about-me paragraph.",
  "Explain something you know well to a beginner.",
  "Write a persuasive post or paragraph about something you care about.",
] as const;

const MIN_PROMPT_CHARS = 60;
const CONFIG_CACHE_TTL_MS = 30_000;
const configCache = new Map<string, { value: UserStyleConfig; expires: number }>();
const MIN_TEST_CHARS = 200;
const EXTRACT_TIMEOUT_MS = 15_000;

function defaultConfig(): UserStyleConfig {
  return {
    instructions: "",
    enabled: true,
    status: "learning",
    promptSamples: 0,
    testSamples: 0,
    learnEnabled: true,
    manualEdited: false,
    updatedAt: Date.now(),
  };
}

function styleTransport(): { model: string; provider: "liquid" | "mistral" } {
  const configured = (process.env.ROCKBOT_STYLE_MODEL ?? "").trim();
  const liquid = Boolean((process.env.LIQUID_API_KEY ?? "").trim());
  const mistral = Boolean((process.env.MISTRAL_API_KEY ?? "").trim());
  const raw = configured || (liquid ? process.env.ROCKO_FAST_MODEL || "lfm3-1.7b" : "mistral-small-2603");
  const provider =
    raw.startsWith("mistral") || /^mistral[-/]/.test(raw)
      ? "mistral"
      : raw.startsWith("liquid") || raw.startsWith("lfm")
        ? "liquid"
        : liquid
          ? "liquid"
          : "mistral";
  return {
    model: raw.replace(/^(?:liquid|mistral)\//, ""),
    provider,
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Style extraction timed out.")), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function extractStyleSignals(text: string): Promise<StyleSignals | null> {
  const transport = styleTransport();
  try {
    const result = await withTimeout(
      completeChat({
        model: transport.model,
        provider: transport.provider,
        messages: [
          {
            role: "system",
            content: [
              "You are RockBot's writing-style profiler.",
              "Infer the author's writing style only. Never infer or repeat the topic or content.",
              "Ignore typos, accidental misspellings, grammar mistakes, punctuation errors and non-native errors.",
              "Never copy bad spelling into the profile.",
              "Detect spelling convention only when the evidence is clear.",
              "Do not use em dashes or en dashes in any output.",
              'Return ONE JSON object and nothing else: {"spelling_region":"us"|"uk"|"mixed"|"unknown","confidence":0..1,"axes":{...}}.',
              "Only include axes you can infer. Values are numbers from 0 to 1.",
              "AXES:",
              styleAxisList(),
            ].join("\n"),
          },
          { role: "user", content: text.slice(0, 12_000) },
        ],
        temperature: 0.1,
        maxTokens: 1_200,
        thinking: false,
        reasoningEffort: "none",
      }),
      EXTRACT_TIMEOUT_MS,
    );
    return parseStyleSignals(result.content);
  } catch {
    return null;
  }
}

async function getPreferences(userId: string): Promise<Record<string, unknown>> {
  const { db } = await import("../../../db");
  const { users } = await import("@shared/schema");
  const rows = await db
    .select({ uiPreferences: users.uiPreferences })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return (rows[0]?.uiPreferences as Record<string, unknown> | null) ?? {};
}

async function getUserStyleConfig(userId: string): Promise<UserStyleConfig> {
  const cached = configCache.get(userId);
  if (cached && cached.expires > Date.now()) return cached.value;
  const preferences = await getPreferences(userId);
  const stored = preferences.userStyle as Partial<UserStyleConfig> | undefined;
  const value = {
    ...defaultConfig(),
    ...(stored ?? {}),
  };
  configCache.set(userId, { value, expires: Date.now() + CONFIG_CACHE_TTL_MS });
  return value;
}

async function saveUserStyleConfig(
  userId: string,
  update: Partial<UserStyleConfig>,
): Promise<UserStyleConfig> {
  const preferences = await getPreferences(userId);
  const current = {
    ...defaultConfig(),
    ...((preferences.userStyle as Partial<UserStyleConfig> | undefined) ?? {}),
  };
  const next: UserStyleConfig = {
    ...current,
    ...update,
    updatedAt: Date.now(),
  };
  const { db } = await import("../../../db");
  const { users } = await import("@shared/schema");
  await db
    .update(users)
    .set({
      uiPreferences: {
        ...preferences,
        userStyle: next,
      },
    })
    .where(eq(users.id, userId));
  configCache.set(userId, {
    value: next,
    expires: Date.now() + CONFIG_CACHE_TTL_MS,
  });
  return next;
}

export async function getUserStyle(userId: string): Promise<UserStyleConfig> {
  return getUserStyleConfig(userId);
}

function promptHash(text: string): string {
  return createHash("sha256").update(text.trim()).digest("hex").slice(0, 40);
}

async function countSamples(userId: string): Promise<{ prompt: number; test: number }> {
  const { db } = await import("../../../db");
  const { userStyleSamples } = await import("@shared/schema");
  const rows = await db
    .select({ source: userStyleSamples.source })
    .from(userStyleSamples)
    .where(eq(userStyleSamples.userId, userId));
  return {
    prompt: rows.filter((row) => row.source !== "test").length,
    test: rows.filter((row) => row.source === "test").length,
  };
}

async function insertSample(
  userId: string,
  signals: StyleSignals,
  source: "prompt" | "test",
  text: string,
): Promise<void> {
  const { db } = await import("../../../db");
  const { userStyleSamples } = await import("@shared/schema");
  await db.insert(userStyleSamples).values({
    userId,
    source,
    signals: signals as unknown as Record<string, unknown>,
    confidence: String(signals.confidence),
    promptHash: promptHash(text),
  });
}

async function compile(userId: string): Promise<UserStyleConfig> {
  const { db } = await import("../../../db");
  const { userStyleSamples } = await import("@shared/schema");
  const rows = await db
    .select({ signals: userStyleSamples.signals, source: userStyleSamples.source })
    .from(userStyleSamples)
    .where(eq(userStyleSamples.userId, userId))
    .orderBy(desc(userStyleSamples.createdAt))
    .limit(20);
  const samples = rows
    .map((row) => row.signals as unknown as StyleSignals)
    .filter((sample) => sample && sample.axes);
  if (samples.length === 0) return getUserStyleConfig(userId);
  const merged = mergeStyleSamples(samples);
  const counts = await countSamples(userId);
  return saveUserStyleConfig(userId, {
    instructions: compileStyleInstructions(merged),
    status: "ready",
    enabled: true,
    promptSamples: counts.prompt,
    testSamples: counts.test,
    learnEnabled: false,
    manualEdited: false,
    temperature: contentTemperature(merged),
    compiledAt: Date.now(),
  });
}

function shouldSamplePrompt(text: string): boolean {
  const clean = text.trim();
  if (clean.length < MIN_PROMPT_CHARS) return false;
  if (clean.split(/\s+/).filter(Boolean).length < 8) return false;
  if (/https?:\/\/\S+/i.test(clean) && clean.length < 200) return false;
  return true;
}

export async function scheduleStyleSample(
  userId: string,
  prompt: string,
): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  if (!shouldSamplePrompt(prompt)) return;
  try {
    const config = await getUserStyleConfig(userId);
    if (!config.learnEnabled || config.status === "manual" || config.status === "ready") {
      return;
    }
    const hash = promptHash(prompt);
    const { db } = await import("../../../db");
    const { userStyleSamples } = await import("@shared/schema");
    const existing = await db
      .select({ id: userStyleSamples.id })
      .from(userStyleSamples)
      .where(
        and(
          eq(userStyleSamples.userId, userId),
          eq(userStyleSamples.promptHash, hash),
        ),
      )
      .limit(1);
    if (existing.length > 0) return;
    const signals = await extractStyleSignals(prompt);
    if (!signals) return;
    await insertSample(userId, signals, "prompt", prompt);
    const counts = await countSamples(userId);
    await saveUserStyleConfig(userId, {
      promptSamples: counts.prompt,
      testSamples: counts.test,
    });
    if (counts.prompt >= USER_STYLE_SAMPLE_TARGET) {
      await compile(userId);
    }
  } catch {
    // Style learning is best-effort and must never affect the answer.
  }
}

export async function submitStyleTest(
  userId: string,
  answers: string[],
): Promise<UserStyleConfig> {
  if (answers.length !== USER_STYLE_TEST_QUESTIONS.length) {
    throw new Error("Answer all five writing questions.");
  }
  if (answers.some((answer) => answer.trim().length < MIN_TEST_CHARS)) {
    throw new Error(`Write at least ${MIN_TEST_CHARS} characters for each answer.`);
  }
  const extracted = await Promise.all(
    answers.map(async (answer) => ({
      answer,
      signals: await extractStyleSignals(answer),
    })),
  );
  const samples = extracted.filter(
    (entry): entry is { answer: string; signals: StyleSignals } =>
      Boolean(entry.signals),
  );
  if (samples.length < 3) {
    throw new Error("Could not read enough style from those answers. Try writing a little more.");
  }
  for (const sample of samples) {
    await insertSample(userId, sample.signals, "test", sample.answer);
  }
  return compile(userId);
}

export async function updateUserStyle(
  userId: string,
  update: { instructions?: string; enabled?: boolean; learnEnabled?: boolean },
): Promise<UserStyleConfig> {
  const current = await getUserStyleConfig(userId);
  const instructions = update.instructions?.trim();
  const manual = typeof instructions === "string";
  return saveUserStyleConfig(userId, {
    ...(typeof update.enabled === "boolean" ? { enabled: update.enabled } : {}),
    ...(typeof update.learnEnabled === "boolean"
      ? { learnEnabled: update.learnEnabled }
      : {}),
    ...(manual && instructions
      ? {
          instructions,
          status: "manual" as const,
          manualEdited: true,
          enabled: true,
          learnEnabled: false,
        }
      : manual
        ? { instructions: "", status: "learning" as const, manualEdited: false }
        : {}),
    ...(!manual ? { status: current.status } : {}),
  });
}

export async function resetUserStyle(userId: string): Promise<UserStyleConfig> {
  const { db } = await import("../../../db");
  const { userStyleSamples } = await import("@shared/schema");
  await db.delete(userStyleSamples).where(eq(userStyleSamples.userId, userId));
  return saveUserStyleConfig(userId, {
    ...defaultConfig(),
    updatedAt: Date.now(),
  });
}

export interface UserStyleBreakdown {
  samples: number;
  spellingRegion: SpellingRegion;
  axes: StyleAxisEntry[];
}

export async function getUserStyleBreakdown(
  userId: string,
): Promise<UserStyleBreakdown> {
  const { db } = await import("../../../db");
  const { userStyleSamples } = await import("@shared/schema");
  const rows = await db
    .select({ signals: userStyleSamples.signals })
    .from(userStyleSamples)
    .where(eq(userStyleSamples.userId, userId))
    .orderBy(desc(userStyleSamples.createdAt))
    .limit(20);
  const samples = rows
    .map((row) => row.signals as unknown as StyleSignals)
    .filter((sample) => sample && sample.axes);
  const merged = samples.length > 0 ? mergeStyleSamples(samples) : null;
  return {
    samples: samples.length,
    spellingRegion: merged?.spellingRegion ?? "unknown",
    axes: styleAxisEntries(merged),
  };
}

export async function userStyleSkill(userId: string): Promise<UserSkillConfig | null> {
  const config = await getUserStyleConfig(userId);
  if (!config.instructions.trim()) return null;
  return {
    id: USER_STYLE_SKILL_ID,
    name: "User style",
    description: "Writing style learned from your own writing.",
    instructions: config.instructions,
    enabled: config.enabled,
    kind: "user_style",
    ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
    createdAt: config.compiledAt ?? config.updatedAt,
    updatedAt: config.updatedAt,
  };
}
