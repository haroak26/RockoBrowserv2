import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useUser } from "@/hooks/use-user";

export type Project = {
  id: string;
  name: string;
  slug?: string;
  supportCode?: string | null;
  logoUrl?: string | null;
  tagline?: string | null;
  description?: string | null;
  domain?: string | null;
  brandColor?: string | null;
  /** Workspace-wide stage: collect the first members, then go live. */
  stage?: "collect" | "live";
  graduatedAt?: string | null;
  /** Paid plans can hide the Rocko attribution on public surfaces. */
  hideBranding?: boolean;
  publicKey: string;
  role: string;
  confidenceThreshold: number;
  createdAt?: string;
};

const REAL_PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ProjectContextType = {
  projects: Project[];
  activeProjectId: string | null;
  activeProject: Project | null;
  setActiveProjectId: (id: string) => void;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  refetchProjects: () => void;
  /** Demo-only: update the local workspace stage without a network round-trip. */
  updateProjectStage?: (stage: "collect" | "live") => void;
  switchingProject: boolean;
  switchingWsPhase: 'idle' | 'logging-out' | 'signing-in';
  switchingWsName: string;
};

/**
 * Keep a single context instance across module (re)loads. In dev, HMR can
 * re-instantiate this module while a lazy page chunk still holds the previous
 * copy, the provider and consumer would then disagree on the context object
 * and `useProject` would throw even though the provider is mounted.
 */
const PROJECT_CONTEXT_KEY = "__waitimo_project_context__";

const contextStore = globalThis as typeof globalThis & {
  [PROJECT_CONTEXT_KEY]?: React.Context<ProjectContextType | null>;
};

const ProjectContext: React.Context<ProjectContextType | null> =
  contextStore[PROJECT_CONTEXT_KEY] ?? (contextStore[PROJECT_CONTEXT_KEY] = createContext<ProjectContextType | null>(null));

function ProjectProviderInner({ children }: { children: React.ReactNode }) {
  const { data: user } = useUser();
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    try {
      const stored = window.localStorage.getItem("waitimo.activeProjectId");
      if (stored) return stored;
      return null;
    } catch {
      return null;
    }
  });

  // Use lastProjectId from user data when available
  useEffect(() => {
    if (!selectedId && user && (user as any).lastProjectId) {
      setSelectedId((user as any).lastProjectId);
    }
  }, [user?.id]);

  const queryClient = useQueryClient();
  const [switchingProject, setSwitchingProject] = useState(false);
  const [switchingWsPhase, setSwitchingWsPhase] = useState<'idle' | 'logging-out' | 'signing-in'>('idle');
  const [switchingWsName, setSwitchingWsName] = useState('');

  // Scope the list to the signed-in account. A persisted cache from another
  // account (or an old demo session) must never render as this user's
  // workspace while the fresh list loads.
  const projectsKey = ["/api/projects", user?.id ?? "signed-out"] as const;
  const {
    data: rawProjects = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<Project[], Error, Project[]>({
    queryKey: projectsKey,
    queryFn: async () => {
      const res = await fetch("/api/projects", { credentials: "include" });
      if (res.status === 401) {
        queryClient.setQueryData(["/api/me"], null);
        throw new Error("unauthorized");
      }
      if (!res.ok) throw new Error("Failed to fetch projects");
      return res.json();
    },
    // Server ids are UUIDs. This also keeps any stray landing-demo fixture
    // ("demo-acme-labs") from ever becoming an active workspace.
    select: (data) =>
      (Array.isArray(data) ? data : []).filter(
        (project): project is Project =>
          Boolean(project) && typeof project.id === "string" && REAL_PROJECT_ID.test(project.id),
      ),
    enabled: !!user?.id,
    // Keep navigation instant. A workspace created on another device still
    // appears within a minute, and a manual refresh always revalidates.
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const projects = useMemo(() => rawProjects, [rawProjects]);

  // A stored id can outlive its project (deleted project, DB move, or a
  // different account signing in on the same browser). Never use an id that is
  // not in the current user's project list, otherwise every project-scoped
  // request fails with "Access denied".
  const activeProjectId = useMemo(() => {
    if (selectedId && projects.some((w) => w.id === selectedId)) return selectedId;
    return projects[0]?.id ?? null;
  }, [selectedId, projects]);
  const activeProject = projects.find((w) => w.id === activeProjectId) ?? null;

  const setActiveProjectId = (id: string) => {
    if (id === activeProjectId) return;
    // Instant switch, scoped queries revalidate in the background while
    // cached data keeps the UI populated (no artificial interstitial).
    setSelectedId(id);
    try { window.localStorage.setItem("waitimo.activeProjectId", id); } catch {}
    // Persist to server
    fetch('/api/me/last-project', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: id }),
    }).catch(() => {});
  };

  useEffect(() => {
    if (!activeProjectId) return;
    try { window.localStorage.setItem("waitimo.activeProjectId", activeProjectId); } catch {}
  }, [activeProjectId]);

  return (
    <ProjectContext.Provider
      value={{
        projects,
        activeProjectId,
        activeProject,
        setActiveProjectId,
        isLoading,
        isError,
        error: error ?? null,
        refetchProjects: () => void refetch(),
        switchingProject,
        switchingWsPhase,
        switchingWsName,
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}

export function ProjectProvider({
  children,
  value,
}: {
  children: React.ReactNode;
  /** Static context value, used by the landing-page demo to avoid any fetch. */
  value?: ProjectContextType;
}) {
  if (value) {
    return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
  }
  return <ProjectProviderInner>{children}</ProjectProviderInner>;
}

export function useProject() {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error("useProject must be used within ProjectProvider");
  return ctx;
}
