import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/button";
import { ModalCard } from "@/components/ds";
import { TextInput, Textarea } from "@/components/text-input";
import { StackPicker } from "@/components/community/StackPicker";
import { useToast } from "@/hooks/use-toast";
import {
  fetchBoardStacks,
  fetchBoards,
  type BoardStackDto,
} from "@/lib/boards-api";
import { submitFeedback } from "@/lib/feedback-api";

export function CreatePostDialog({
  open,
  onClose,
  projectId,
  workspaceSlug,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string | null | undefined;
  workspaceSlug: string | null | undefined;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [stackId, setStackId] = useState<string | null>(null);

  const boardsQuery = useQuery({
    queryKey: ["boards", projectId],
    queryFn: () => fetchBoards(projectId as string),
    enabled: Boolean(projectId) && open,
  });
  const board = useMemo(() => {
    const boards = boardsQuery.data ?? [];
    return boards.find((entry) => entry.isDefault) ?? boards[0] ?? null;
  }, [boardsQuery.data]);

  const stacksQuery = useQuery({
    queryKey: ["board-stacks", board?.id],
    queryFn: () => fetchBoardStacks(board!.id),
    enabled: Boolean(board?.id) && open,
  });
  const stacks = useMemo(
    () => (stacksQuery.data ?? []).filter((stack) => !stack.archivedAt),
    [stacksQuery.data],
  );

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setBody("");
    setStackId(null);
  }, [open]);

  useEffect(() => {
    if (stackId && stacks.some((stack) => stack.id === stackId)) return;
    const next = stacks.find((stack) => stack.isDefault) ?? stacks[0];
    setStackId(next?.id ?? null);
  }, [stacks, stackId]);

  const stackNames = stacks.map((stack) => stack.name);
  const selectedStack = stacks.find((stack) => stack.id === stackId) ?? stacks[0] ?? null;
  const tagColors = useMemo(() => {
    const colors: Record<string, string> = {};
    stacks.forEach((stack: BoardStackDto, index) => {
      colors[stack.name] = stack.color ?? ["#71717a", "#2563eb", "#dc2626"][index % 3];
    });
    return colors;
  }, [stacks]);

  const mutation = useMutation({
    mutationFn: async () => {
      const trimmed = title.trim();
      if (!trimmed) throw new Error("Add a title first");
      if (!workspaceSlug) throw new Error("Workspace is unavailable");
      if (!board) throw new Error("Your board isn't available yet");
      return submitFeedback(workspaceSlug, {
        title: trimmed,
        body: body.trim(),
        kind: "idea",
        anonymous: false,
        topicId: selectedStack?.id ?? null,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["boards", projectId] });
      void queryClient.invalidateQueries({ queryKey: ["board-stacks", board?.id] });
      void queryClient.invalidateQueries({ queryKey: ["public-board"] });
      toast({ title: "Posted to your board", variant: "success" });
      onClose();
    },
    onError: (error) =>
      toast({
        title: "Could not create post",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      }),
  });

  const close = () => {
    if (!mutation.isPending) onClose();
  };

  return (
    <ModalCard
      open={open}
      onClose={close}
      size="lg"
      title="Create post"
      description="Share an update, question or idea with your board."
      footer={
        <>
          <Button
            design="pill-ghost"
            size="sm"
            type="button"
            onClick={close}
            disabled={mutation.isPending}
          >
            Cancel
          </Button>
          <Button
            design="pill"
            size="sm"
            type="button"
            onClick={() => mutation.mutate()}
            disabled={!board || !title.trim() || mutation.isPending}
            isLoading={mutation.isPending}
          >
            Send
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-[12.5px] font-medium text-fg-strong">Title</span>
          <TextInput
            autoFocus
            value={title}
            size="sm"
            className="w-full"
            placeholder="What should the board know?"
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-[12.5px] font-medium text-fg-strong">Post</span>
          <Textarea
            value={body}
            rows={5}
            placeholder="Write your post…"
            onChange={(event) => setBody(event.target.value)}
          />
        </label>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12.5px] font-medium text-fg-strong">Tag</p>
            <p className="mt-0.5 text-[11.5px] text-fg-muted">
              Choose where this post belongs on the board.
            </p>
          </div>
          <StackPicker
            value={selectedStack?.name ?? "Tag"}
            tags={stackNames}
            tagColors={tagColors}
            onChange={(name) => {
              const next = stacks.find((stack) => stack.name === name);
              setStackId(next?.id ?? null);
            }}
          />
        </div>
        {boardsQuery.isError && (
          <p className="text-[12px] text-danger">
            Could not load your board. Try again in a moment.
          </p>
        )}
      </div>
    </ModalCard>
  );
}
