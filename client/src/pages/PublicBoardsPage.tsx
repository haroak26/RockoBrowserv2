import { useParams, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { PublicPageSpinner } from "@/components/PublicPageSpinner";

type PublicBoardSummary = {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string | null;
  isDefault: boolean;
  threadCount: number;
  memberCount: number;
};

async function fetchPublicBoards(workspaceSlug: string): Promise<PublicBoardSummary[]> {
  const res = await fetch(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/boards`,
    { credentials: "include" },
  );
  if (!res.ok) throw new Error("Failed to load boards");
  const data = (await res.json()) as { boards?: PublicBoardSummary[] };
  return Array.isArray(data.boards) ? data.boards : [];
}

export default function PublicBoardsPage({
  workspaceSlug: workspaceSlugProp,
}: {
  workspaceSlug?: string;
} = {}) {
  const params = useParams<{ workspaceSlug?: string }>();
  const workspaceSlug = workspaceSlugProp ?? params.workspaceSlug ?? "";
  // App routes carry the workspace slug; workspace sites and custom domains
  // own the root, so their boards live at /b/:slug.
  const boardBase = params.workspaceSlug ? `/${workspaceSlug}` : "";
  const { data, isLoading, isError } = useQuery({
    queryKey: ["public-boards", workspaceSlug],
    queryFn: () => fetchPublicBoards(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    retry: 0,
  });

  if (isLoading) return <PublicPageSpinner label="Loading boards…" />;
  if (isError) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 text-center">
        <h1 className="text-title font-semibold text-foreground">Boards not found</h1>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-foreground">Boards</h1>
        <p className="mt-1 text-[13.5px] text-fg-muted">
          Active public spaces in this workspace.
        </p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {(data ?? []).map((board) => (
            <Link
              key={board.id}
              href={`${boardBase}/b/${board.slug}`}
              className="group rounded-[16px] border border-border bg-card p-4 no-underline transition-colors hover:border-border-strong"
            >
              <h2 className="text-[14.5px] font-semibold leading-5 text-foreground group-hover:text-brand">
                {board.name}
              </h2>
              <p className="mt-1 line-clamp-2 text-[12.5px] leading-[1.55] text-fg-soft">
                {board.description || "No description yet."}
              </p>
              <p className="mt-3 text-[11.5px] text-fg-faint">
                {board.memberCount.toLocaleString()} members ·{" "}
                {board.threadCount.toLocaleString()} threads
              </p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
