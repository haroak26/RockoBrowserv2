import type { ContextFile } from "./context-files";

export interface CustomSkill {
  id: string;
  name: string;
  instructions: string;
  enabled: boolean;
  kind?: "custom" | "user_style";
  createdAt: number;
  attachments?: ContextFile[];
}

const STORAGE_KEY = "rocko.customSkills.v1";
const MAX_SKILLS = 20;
const MAX_NAME = 60;
const MAX_INSTRUCTIONS = 2_000;

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `skill-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanAttachments(value: unknown): ContextFile[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry) => ({
      id: clean(entry.id, 80) || `file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: clean(entry.name, 200),
      size: typeof entry.size === "number" && Number.isFinite(entry.size) ? entry.size : 0,
      type: typeof entry.type === "string" ? entry.type : "",
      ...(typeof entry.text === "string" ? { text: entry.text } : {}),
    }))
    .filter((entry) => entry.name.length > 0);
}

export function loadCustomSkills(): CustomSkill[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
      .map((entry) => ({
        id: clean(entry.id, 80) || newId(),
        name: clean(entry.name, MAX_NAME),
        instructions: clean(entry.instructions, MAX_INSTRUCTIONS),
        enabled: entry.enabled !== false,
        ...(entry.kind === "user_style" ? { kind: "user_style" as const } : {}),
        createdAt: typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
        attachments: cleanAttachments(entry.attachments),
      }))
      .filter((skill) => skill.name.length > 0 && skill.instructions.length > 0)
      .slice(0, MAX_SKILLS);
  } catch {
    return [];
  }
}

export function saveCustomSkills(skills: CustomSkill[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(skills.slice(0, MAX_SKILLS)));
  } catch {
    // The in-memory list still works when storage is unavailable.
  }
}

export function createCustomSkill(input: {
  name: string;
  instructions: string;
  attachments?: ContextFile[];
}): CustomSkill {
  const attachments = cleanAttachments(input.attachments);
  return {
    id: newId(),
    name: input.name.trim().slice(0, MAX_NAME),
    instructions: input.instructions.trim().slice(0, MAX_INSTRUCTIONS),
    enabled: true,
    createdAt: Date.now(),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

/** Enabled skills, formatted for the chat request and the model prompt. */
export function customSkillPrompts(skills: CustomSkill[]): string[] {
  return skills
    .filter((skill) => skill.enabled && skill.name && skill.instructions)
    .map((skill) => {
      const files = (skill.attachments ?? [])
        .map((file) => {
          const body = file.text?.trim();
          return body ? `File ${file.name}:\n${body}` : `Attached file: ${file.name}`;
        })
        .join("\n\n")
        .slice(0, 8_000);
      return `${skill.name}: ${skill.instructions}${files ? `\n\nAttachments:\n${files}` : ""}`;
    })
    .slice(0, MAX_SKILLS);
}

export const CUSTOM_SKILL_LIMITS = {
  maxSkills: MAX_SKILLS,
  maxName: MAX_NAME,
  maxInstructions: MAX_INSTRUCTIONS,
} as const;

export function mergeSkills(local: CustomSkill[], remote: CustomSkill[]): CustomSkill[] {
  const merged = new Map<string, CustomSkill>();
  for (const skill of remote) merged.set(skill.id, skill);
  for (const skill of local) {
    const existing = merged.get(skill.id);
    if (!existing || skill.createdAt > existing.createdAt) merged.set(skill.id, skill);
  }
  return [...merged.values()]
    .sort((left, right) => left.createdAt - right.createdAt)
    .slice(0, MAX_SKILLS);
}

export async function fetchServerSkills(): Promise<CustomSkill[]> {
  try {
    const response = await fetch("/api/me/skills", {
      credentials: "include",
      cache: "no-store",
    });
    if (!response.ok) return [];
    const body = (await response.json().catch(() => null)) as { skills?: unknown } | null;
    if (!Array.isArray(body?.skills)) return [];
    return body.skills
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
      .map((entry) => ({
        id: clean(entry.id, 80) || newId(),
        name: clean(entry.name, MAX_NAME),
        instructions: clean(entry.instructions, MAX_INSTRUCTIONS),
        enabled: entry.enabled !== false,
        ...(entry.kind === "user_style" ? { kind: "user_style" as const } : {}),
        createdAt:
          typeof entry.createdAt === "number" ? entry.createdAt : Date.now(),
        attachments: cleanAttachments(entry.attachments),
      }))
      .filter((skill) => skill.name.length > 0 && skill.instructions.length > 0)
      .slice(0, MAX_SKILLS);
  } catch {
    return [];
  }
}

export async function saveServerSkills(skills: CustomSkill[]): Promise<void> {
  try {
    await fetch("/api/me/skills", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        skills: skills
          .filter((skill) => skill.kind !== "user_style")
          .slice(0, MAX_SKILLS)
          .map((skill) => ({
          id: skill.id,
          name: skill.name,
          instructions: skill.instructions,
          enabled: skill.enabled,
          createdAt: skill.createdAt,
          updatedAt: Date.now(),
          ...(skill.attachments && skill.attachments.length > 0
            ? { attachments: skill.attachments }
            : {}),
        })),
      }),
    });
  } catch {
    // localStorage remains the cache when the account service is unavailable.
  }
}
