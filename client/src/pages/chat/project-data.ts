import type { ContextFile } from "./context-files";

export type ProjectContextFile = ContextFile;

export type ProjectVisibility = "public" | "private";

export interface Project {
  id: string;
  name: string;
  description: string;
  files: ProjectContextFile[];
  visibility: ProjectVisibility;
  createdAt: number;
  updatedAt: number;
}

type StoredProject = Omit<Project, "visibility"> & {
  visibility?: ProjectVisibility;
};

const STORAGE_KEY = "rocko.projects.v1";

function isProject(value: unknown): value is StoredProject {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.name === "string" &&
    typeof record.createdAt === "number" &&
    Array.isArray(record.files)
  );
}

export function loadProjects(): Project[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isProject).map((project) => ({
      id: project.id,
      name: project.name,
      description:
        typeof project.description === "string" ? project.description : "",
      files: project.files.map((file) => ({
        ...file,
        addedAt:
          typeof file.addedAt === "number" && Number.isFinite(file.addedAt)
            ? file.addedAt
            : project.updatedAt,
      })),
      visibility: project.visibility === "public" ? "public" : "private",
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    }));
  } catch {
    return [];
  }
}

export function saveProjects(projects: Project[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
  } catch {
    // Storage can be unavailable or full; the page still works in memory.
  }
}

export function newProjectId(): string {
  return `project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
