import { eq } from "drizzle-orm";
import { db } from "../db";
import { projects } from "@shared/schema";

type Executor = Pick<typeof db, "select">;

/**
 * Launch-stage and filler words that never identify a workspace. Keeping them
 * out of the comparison lets "Cortardo Beta" and "Rocko Beta" coexist while
 * "Cortardo Beta" and "Cortardo" still collide.
 */
const GENERIC_NAME_WORDS = new Set([
  "alpha",
  "beta",
  "preview",
  "launch",
  "app",
  "apps",
  "demo",
  "trial",
  "test",
  "testing",
  "official",
  "new",
  "waitlist",
  "waitlists",
  "website",
  "site",
  "web",
  "hq",
  "lab",
  "labs",
  "studio",
  "studios",
  "group",
  "team",
  "inc",
  "llc",
  "ltd",
  "corp",
  "company",
  "the",
  "and",
  "for",
  "with",
  "your",
  "our",
  "get",
  "try",
  "join",
]);

const MIN_WORD_LENGTH = 3;

/**
 * Splits a workspace name into the lowercase words that identify it. Generic
 * launch words ("beta", "waitlist", …), fragments shorter than three
 * characters and trailing/leading digits ("Cortardo2" → "cortardo") are
 * dropped so conflicts reflect the brand, not numbering.
 */
export function distinctiveProjectWords(name: string): string[] {
  const words = new Set<string>();
  for (const raw of name.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    const word = raw.replace(/^\d+|\d+$/g, "");
    if (word.length < MIN_WORD_LENGTH || GENERIC_NAME_WORDS.has(word)) continue;
    words.add(word);
  }
  return [...words];
}

export type ProjectNameConflict = {
  projectId: string;
  projectName: string;
  /** Distinctive words the candidate shares with the existing project. */
  words: string[];
};

/** Returns the distinctive words shared by two workspace names. */
export function sharedProjectWords(candidate: string, existing: string): string[] {
  const existingWords = new Set(distinctiveProjectWords(existing));
  return distinctiveProjectWords(candidate).filter((word) => existingWords.has(word));
}

/**
 * Finds the first existing project that already uses a distinctive word from
 * `name`. A project being renamed must be passed as `excludeProjectId` so it
 * does not conflict with itself.
 */
export function detectProjectNameConflict(
  name: string,
  existingProjects: readonly { id: string; name: string }[],
  excludeProjectId?: string,
): ProjectNameConflict | null {
  const candidateWords = distinctiveProjectWords(name);
  if (candidateWords.length === 0) return null;

  for (const project of existingProjects) {
    if (project.id === excludeProjectId) continue;
    const existingWords = new Set(distinctiveProjectWords(project.name));
    const words = candidateWords.filter((word) => existingWords.has(word));
    if (words.length > 0) {
      return { projectId: project.id, projectName: project.name, words };
    }
  }
  return null;
}

/**
 * Looks for a name conflict among the workspaces the owner already has. Scoping
 * to one owner stops free-tier abuse (many free projects under the same
 * brand) without blocking unrelated teams from using similar words.
 */
export async function findProjectNameConflict(
  ownerId: string,
  name: string,
  excludeProjectId?: string,
  executor: Executor = db,
): Promise<ProjectNameConflict | null> {
  const rows = await executor
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(eq(projects.ownerId, ownerId));
  return detectProjectNameConflict(name, rows, excludeProjectId);
}

/** User-facing explanation for a rejected workspace name. */
export function projectNameConflictMessage(conflict: ProjectNameConflict): string {
  const words = conflict.words.map((word) => `“${word}”`).join(", ");
  return `This name uses ${words} from your existing project “${conflict.projectName}”. Choose a name that doesn't reuse words from your other projects.`;
}
