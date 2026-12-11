import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { CircleAlert, Globe, LayoutGrid, Plus } from "lucide-react";
import { ReviewPageShell } from "@/components/review/bits";
import { Button } from "@/components/button";
import { EmptyState, ListSkeleton, ModalCard } from "@/components/ds";
import { DelayedFallback } from "@/components/DelayedFallback";
import { TextInput } from "@/components/text-input";
import { useProject } from "@/contexts/project-context";
import { useToast } from "@/hooks/use-toast";
import { defaultAvatarUrl } from "@shared/avatar";
import { publicBoardPath, workspaceSiteBoardUrl } from "@shared/public-urls";
import { createBoard, fetchBoards, type BoardDto } from "@/lib/boards-api";
import {
  FEATURE_FLAGS,
  useFeatureFlag,
  useFeatureUsed,
} from "@/lib/feature-flags";
import { cn } from "@/lib/utils";

const BOARD_STATUS_META: Record<
  BoardDto["status"],
  { label: string; chip: string; dot: string }
> = {
  active: { label: "Live", chip: "bg-success text-white", dot: "bg-white" },
  draft: { label: "Draft", chip: "bg-surface-hover text-fg-muted", dot: "bg-fg-muted" },
  quiet: { label: "Quiet", chip: "bg-warning text-white", dot: "bg-white" },
  archived: { label: "Archived", chip: "bg-surface-active text-fg-subtle", dot: "bg-fg-subtle" },
};

function BoardStatusTag({ status }: { status: BoardDto["status"] }) {
  const meta = BOARD_STATUS_META[status] ?? BOARD_STATUS_META.draft;
  return (
    <span
      className={`inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[10.5px] font-semibold leading-none ${meta.chip}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

function BoardCard({
  board,
  workspaceSlug,
}: {
  board: BoardDto;
  workspaceSlug?: string | null;
}) {
  const live = board.status === "active" || board.status === "quiet";
  const publicUrl = workspaceSlug
    ? workspaceSiteBoardUrl(workspaceSlug, board.slug)
    : publicBoardPath(board.slug);
  const logoSrc = board.config?.logoUrl || defaultAvatarUrl(board.slug || board.name);

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start gap-2.5">
          <img src={logoSrc} alt="" className="h-10 w-10 shrink-0 rounded-[6px] object-cover" />
          <div className="min-w-0 flex-1">
            <Link
              href={`/boards/${board.id}/edit`}
              className="block w-full cursor-pointer text-left after:absolute after:inset-0"
            >
              <h3 className="line-clamp-2 text-[14.5px] font-semibold leading-5 tracking-[-0.01em] group-hover:text-brand">
                {board.name}
              </h3>
              <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-fg-soft">
                <span className="shrink-0">
                  {board.visibility === "private" ? "Private" : "Public"}
                </span>
                <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-current" />
                <span className="truncate">{board.isDefault ? "Main board" : "Board"}</span>
              </p>
            </Link>
          </div>
          {live && (
            <div className="relative z-10 -mr-1 -mt-1 flex shrink-0 items-center gap-0.5">
              <a
                href={publicUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${board.name}`}
                title="Open board"
                className="grid h-7 w-7 place-items-center rounded-[8px] text-brand transition-colors hover:bg-brand/10 hover:text-brand"
              >
                <Globe className="h-3.5 w-3.5" />
              </a>
            </div>
          )}
        </div>

        <p className="mt-2.5 line-clamp-2 text-[12.5px] leading-[1.55] text-fg-soft">
          {board.description || board.config?.tagline || "No description yet."}
        </p>

        {live ? (
          <a
            href={publicUrl}
            target="_blank"
            rel="noreferrer"
            className="relative z-10 mt-auto flex items-center pt-3 text-[11.5px] text-fg-faint no-underline transition-colors hover:text-foreground"
          >
            <span className="truncate">{publicBoardPath(board.slug)}</span>
          </a>
        ) : (
          <p className="mt-auto flex items-center pt-3 text-[11.5px] text-fg-faint">
            <span className="truncate">Not published yet</span>
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border py-2.5 pl-3.5 pr-2.5">
        <span className="truncate text-[12.5px] font-medium tabular-nums text-foreground">
          {board.memberCount.toLocaleString()} members · {board.threadCount.toLocaleString()} threads
        </span>
        <BoardStatusTag status={board.status} />
      </div>
    </article>
  );
}

function CreateBoardDialog({
  open,
  onClose,
  projectId,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string | null | undefined;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const canCreateBoard = useFeatureFlag(FEATURE_FLAGS.createBoard);
  const captureFeatureUse = useFeatureUsed();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [template, setTemplate] = useState<"feedback" | "beta" | "blank">("feedback");

  const mutation = useMutation({
    mutationFn: async () => {
      if (!projectId) throw new Error("Select a workspace first");
      return createBoard({
        projectId,
        name: name.trim(),
        description: description.trim() || undefined,
        visibility,
        template,
      });
    },
    onSuccess: (board) => {
      void queryClient.invalidateQueries({ queryKey: ["boards", projectId] });
      captureFeatureUse(FEATURE_FLAGS.createBoard, { board_id: board.id });
      toast({ title: "Board created", variant: "success" });
      onClose();
      navigate(`/boards/${board.id}/edit`);
    },
    onError: (error) =>
      toast({
        title: "Could not create board",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      }),
  });

  if (!canCreateBoard) return null;

  return (
    <ModalCard
      open={open}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      title="New board"
      description="A board is a space for one audience. Tags filter the threads inside it."
      footer={
        <>
          <Button design="pill-ghost" size="sm" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            design="pill"
            size="sm"
            disabled={!name.trim() || mutation.isPending}
            isLoading={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            Create board
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-[12.5px] font-medium text-fg-strong">Board name</span>
          <TextInput
            autoFocus
            value={name}
            size="sm"
            className="w-full"
            placeholder="Private beta"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-[12.5px] font-medium text-fg-strong">Description</span>
          <TextInput
            value={description}
            size="sm"
            className="w-full"
            placeholder="Who this board is for"
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <div className="space-y-1.5">
          <span className="text-[12.5px] font-medium text-fg-strong">Visibility</span>
          <div className="flex gap-2">
            {(["public", "private"] as const).map((value) => (
              <Button
                key={value}
                type="button"
                design={visibility === value ? "pill" : "pill-secondary"}
                size="xs"
                onClick={() => setVisibility(value)}
              >
                {value === "public" ? "Public" : "Private"}
              </Button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-[12.5px] font-medium text-fg-strong">Starter tags</span>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { value: "feedback", label: "Feedback" },
                { value: "beta", label: "Beta" },
                { value: "blank", label: "Blank" },
              ] as const
            ).map((option) => (
              <Button
                key={option.value}
                type="button"
                design={template === option.value ? "pill" : "pill-secondary"}
                size="xs"
                onClick={() => setTemplate(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </ModalCard>
  );
}

export default function BoardsPage() {
  const { activeProjectId, activeProject } = useProject();
  const [createOpen, setCreateOpen] = useState(false);
  const canCreateBoard = useFeatureFlag(FEATURE_FLAGS.createBoard);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["boards", activeProjectId],
    queryFn: () => fetchBoards(activeProjectId as string),
    enabled: !!activeProjectId,
  });

  const boards = data ?? [];

  return (
    <ReviewPageShell
      title="Boards"
      description="A home for your members, threads and tags. Open a board to edit it."
      maxWidth="max-w-4xl"
      actions={
        canCreateBoard ? (
          <Button
            design="pill-secondary"
            size="xs"
            icon={Plus}
            className="rounded-full"
            onClick={() => setCreateOpen(true)}
          >
            New board
          </Button>
        ) : undefined
      }
    >
      <div className={cn("pb-8", isLoading && "opacity-100")}>
        {isLoading ? (
          <DelayedFallback>
            <ListSkeleton rows={3} />
          </DelayedFallback>
        ) : isError ? (
          <EmptyState
            icon={CircleAlert}
            title="Couldn't load your boards"
            description="Something went wrong while fetching this workspace's boards."
            actions={
              <Button design="pill-secondary" size="sm" onClick={() => void refetch()}>
                Try again
              </Button>
            }
          />
        ) : boards.length === 0 ? (
          <EmptyState
            icon={LayoutGrid}
            title="No boards yet"
            description="Create your first board, add a few tags, then publish it when it reads right."
            actions={
              canCreateBoard ? (
                <Button design="pill" size="sm" onClick={() => setCreateOpen(true)}>
                  Create board
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {boards.map((board) => (
              <BoardCard key={board.id} board={board} workspaceSlug={activeProject?.slug} />
            ))}
          </div>
        )}
      </div>
      <CreateBoardDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        projectId={activeProjectId}
      />
    </ReviewPageShell>
  );
}
