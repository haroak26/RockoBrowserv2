import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { AnimatePresence } from "framer-motion";
import { HugeiconsIcon } from "@hugeicons/react";
import { Add01Icon, Folder01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/button";
import { loadProjects, saveProjects, type Project } from "./project-data";
import { CollectionCard } from "./CollectionCard";
import { MotionItem } from "@/components/rocko";

function formatUpdated(value: number): string {
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function ProjectsPage() {
  const [, navigate] = useLocation();
  const [projects, setProjects] = useState<Project[]>(loadProjects);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const sorted = useMemo(
    () => [...projects].sort((a, b) => b.updatedAt - a.updatedAt),
    [projects],
  );

  const remove = (id: string) => {
    const next = projects.filter((project) => project.id !== id);
    setProjects(next);
    saveProjects(next);
    setConfirmId(null);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[820px] px-4 pb-16 pt-6 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-sans text-[15px] font-medium leading-tight text-foreground">
              Projects
            </h1>
            <p className="mt-1 max-w-[460px] text-[12px] leading-relaxed text-fg-muted">
              Keep the files and notes Rocko needs for a piece of work together in one
              place.
            </p>
          </div>
          {sorted.length > 0 && (
            <Button
              type="button"
              size="sm"
              onClick={() => navigate("/build/projects/new")}
              className="shrink-0"
            >
              <HugeiconsIcon icon={Add01Icon} size={14} strokeWidth={2} />
              New project
            </Button>
          )}
        </div>

        {sorted.length === 0 ? (
          <div className="mt-16 flex flex-col items-center text-center">
            <span className="grid size-11 place-items-center rounded-[12px] bg-[var(--rocko-fill)] text-[var(--rocko-muted)]">
              <HugeiconsIcon icon={Folder01Icon} size={20} strokeWidth={1.7} />
            </span>
            <p className="mt-4 text-[15px] font-medium text-[var(--rocko-fg)]">No projects yet</p>
            <p className="mt-1.5 max-w-[320px] text-[13px] leading-relaxed text-[var(--rocko-muted)]">
              Create a project to keep documents and context together for Rocko.
            </p>
            <Button
              type="button"
              size="md"
              onClick={() => navigate("/build/projects/new")}
              className="mt-5"
            >
              <HugeiconsIcon icon={Add01Icon} size={16} strokeWidth={2} />
              New project
            </Button>
          </div>
        ) : (
          <ul className="mt-6 grid gap-2.5 sm:grid-cols-2">
            <AnimatePresence initial={false}>
              {sorted.map((project) => (
                <MotionItem key={project.id}>
                  <CollectionCard
                    name={project.name}
                    meta={
                      <>
                        <span className="shrink-0">Project</span>
                        <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-current" />
                        <span className="truncate">Updated {formatUpdated(project.updatedAt)}</span>
                      </>
                    }
                    description={project.description || "No goal set yet."}
                    footerPrimary={`${project.files.length} ${
                      project.files.length === 1 ? "file" : "files"
                    }`}
                    footerTag={
                      <span className="inline-flex shrink-0 items-center text-[10.5px] font-medium leading-none text-[var(--rocko-mid-soft)]">
                        {project.visibility === "public" ? "Public" : "Private"}
                      </span>
                    }
                    confirming={confirmId === project.id}
                    onOpen={() => navigate(`/build/projects/${project.id}`)}
                    onDelete={() =>
                      confirmId === project.id ? remove(project.id) : setConfirmId(project.id)
                    }
                    onCancel={() => setConfirmId(null)}
                  />
                </MotionItem>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>
    </div>
  );
}
