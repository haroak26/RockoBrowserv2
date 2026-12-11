import { useMemo, useState } from "react";
import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, MessageCircle } from "lucide-react";
import { PublicPageSpinner } from "@/components/PublicPageSpinner";
import { cn } from "@/lib/utils";

type PublicBoardPayload = {
  board: {
    id: string;
    name: string;
    slug: string;
    description: string;
    visibility: "public" | "private";
    posting: "team" | "members";
    status: string;
    threadCount: number;
    memberCount: number;
  };
  stacks: { id: string; name: string; slug: string; color: string | null }[];
  threads: {
    id: string;
    kind: string;
    title: string;
    body: string;
    status: string;
    pinned: boolean;
    votesCount: number;
    commentsCount: number;
    createdAt: string;
    stackId: string | null;
    authorName: string;
  }[];
};

const STATUS_LABELS: Record<string, string> = {
  under_review: "Under review",
  planned: "Planned",
  in_progress: "In Progress",
  shipped: "Shipped",
  closed: "Closed",
};

async function fetchPublicBoard(workspaceSlug: string, slug: string): Promise<PublicBoardPayload> {
  const res = await fetch(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/boards/${encodeURIComponent(slug)}`,
    { credentials: "include" },
  );
  if (!res.ok) throw new Error(res.status === 404 ? "not-found" : "Failed to load board");
  return res.json();
}

export default function PublicBoardPage({
  workspaceSlug: workspaceSlugProp,
  slug: slugProp,
}: {
  workspaceSlug?: string;
  slug?: string;
} = {}) {
  const params = useParams<{ workspaceSlug?: string; slug?: string }>();
  const workspaceSlug = workspaceSlugProp ?? params.workspaceSlug ?? "";
  const slug = slugProp ?? params.slug ?? "";
  const [stack, setStack] = useState<string>("all");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["public-board", workspaceSlug, slug],
    queryFn: () => fetchPublicBoard(workspaceSlug, slug),
    enabled: Boolean(workspaceSlug && slug),
    retry: 0,
  });

  const threads = useMemo(() => {
    if (!data) return [];
    const selected = data.stacks.find((entry) => entry.slug === stack);
    return selected ? data.threads.filter((thread) => thread.stackId === selected.id) : data.threads;
  }, [data, stack]);

  if (isLoading) return <PublicPageSpinner label="Loading board…" />;

  if (isError || !data) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 text-center">
        <h1 className="text-title font-semibold text-foreground">Board not found</h1>
        <p className="mt-2 text-body text-fg-muted">
          This board is private or no longer exists.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <header className="border-b border-border pb-5">
          <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-fg-faint">
            <span>{data.board.visibility === "private" ? "Private" : "Public"} board</span>
            <span aria-hidden="true">·</span>
            <span>{data.board.memberCount.toLocaleString()} members</span>
          </div>
          <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.02em] text-foreground">
            {data.board.name}
          </h1>
          {data.board.description ? (
            <p className="mt-1.5 max-w-[640px] text-[13.5px] leading-[1.7] text-fg-muted">
              {data.board.description}
            </p>
          ) : null}
        </header>

        <div className="mt-4 flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          <button
            type="button"
            onClick={() => setStack("all")}
            className={cn(
              "inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[12px] font-medium transition-colors",
              stack === "all"
                ? "bg-foreground text-background"
                : "bg-surface-hover text-fg-muted hover:text-foreground",
            )}
          >
            All tags
          </button>
          {data.stacks.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setStack(entry.slug)}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-colors",
                stack === entry.slug
                  ? "bg-foreground text-background"
                  : "bg-surface-hover text-fg-muted hover:text-foreground",
              )}
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: entry.color ?? "currentColor" }}
              />
              {entry.name}
            </button>
          ))}
        </div>

        <div className="mt-4 divide-y divide-[hsl(var(--card-divider))] overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
          {threads.length === 0 ? (
            <p className="px-4 py-12 text-center text-[12.5px] text-fg-faint">
              No threads in this tag yet.
            </p>
          ) : (
            threads.map((thread) => (
              <article key={thread.id} className="flex gap-3 px-4 py-4">
                <span className="flex w-9 shrink-0 flex-col items-center gap-0.5 rounded-[8px] bg-surface-hover py-1 text-[11px] font-semibold tabular-nums text-fg-soft">
                  <ArrowUp className="h-3 w-3" />
                  {thread.votesCount}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[13.5px] font-medium leading-snug text-foreground">
                      {thread.title}
                    </h2>
                    <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-medium text-fg-muted">
                      {STATUS_LABELS[thread.status] ?? thread.status}
                    </span>
                  </div>
                  {thread.body ? (
                    <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-fg-muted">
                      {thread.body}
                    </p>
                  ) : null}
                  <p className="mt-1.5 flex items-center gap-2 text-[11px] text-fg-faint">
                    <span>{thread.authorName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(thread.createdAt).toLocaleDateString()}</span>
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle className="h-3 w-3" />
                      {thread.commentsCount}
                    </span>
                  </p>
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
