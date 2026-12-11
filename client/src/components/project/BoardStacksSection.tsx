import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/button";
import { ColorPicker } from "@/components/color-picker";
import { ModalCard } from "@/components/ds";
import { SettingsSection } from "@/components/settings-ui";
import { TextButton } from "@/components/text-button";
import { TextInput } from "@/components/text-input";
import { useToast } from "@/hooks/use-toast";
import { FEATURE_FLAGS, useFeatureFlag } from "@/lib/feature-flags";
import {
  archiveBoardStack,
  createBoardStack,
  fetchBoardStacks,
  fetchBoards,
  updateBoardStack,
  type BoardStackDto,
} from "@/lib/boards-api";
import { TAG_PALETTE } from "@/lib/community-demo";

export function BoardStacksSection({
  projectId,
  canEdit,
}: {
  projectId: string | null | undefined;
  canEdit: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const canCreateStack = useFeatureFlag(FEATURE_FLAGS.createStack);
  const canEditStack = useFeatureFlag(FEATURE_FLAGS.editStack);
  const canDeleteStack = useFeatureFlag(FEATURE_FLAGS.deleteStack);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BoardStackDto | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(TAG_PALETTE[0]);

  const boardsQuery = useQuery({
    queryKey: ["boards", projectId],
    queryFn: () => fetchBoards(projectId as string),
    enabled: Boolean(projectId),
  });
  const board = useMemo(() => {
    const boards = boardsQuery.data ?? [];
    return boards.find((entry) => entry.isDefault) ?? boards[0] ?? null;
  }, [boardsQuery.data]);

  const stacksQuery = useQuery({
    queryKey: ["board-stacks", board?.id],
    queryFn: () => fetchBoardStacks(board!.id),
    enabled: Boolean(board?.id),
  });
  const stacks = useMemo(
    () =>
      (stacksQuery.data ?? [])
        .filter((stack) => !stack.archivedAt)
        .slice()
        .sort((a, b) => a.position - b.position),
    [stacksQuery.data],
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["board-stacks", board?.id] });
    void queryClient.invalidateQueries({ queryKey: ["boards", projectId] });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!board) throw new Error("Board is unavailable");
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Add a tag name");
      if (editing) {
        return updateBoardStack(board.id, editing.id, { name: trimmed, color });
      }
      return createBoardStack(board.id, {
        name: trimmed,
        color,
        position: stacks.length,
      });
    },
    onSuccess: () => {
      invalidate();
      toast({
        title: editing ? "Tag updated" : "Tag created",
        variant: "success",
      });
      setModalOpen(false);
    },
    onError: (error) =>
      toast({
        title: "Could not save tag",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      }),
  });

  const colorMutation = useMutation({
    mutationFn: ({ stack, next }: { stack: BoardStackDto; next: string }) =>
      updateBoardStack(board!.id, stack.id, { color: next }),
    onMutate: async ({ stack, next }) => {
      const key = ["board-stacks", board?.id];
      const previous = queryClient.getQueryData<BoardStackDto[]>(key);
      queryClient.setQueryData<BoardStackDto[]>(key, (current) =>
        current?.map((entry) =>
          entry.id === stack.id ? { ...entry, color: next } : entry,
        ),
      );
      return { previous, key };
    },
    onSuccess: invalidate,
    onError: (error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous);
      toast({
        title: "Could not update the colour",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (stack: BoardStackDto) => archiveBoardStack(board!.id, stack.id),
    onMutate: async (stack) => {
      const key = ["board-stacks", board?.id];
      const previous = queryClient.getQueryData<BoardStackDto[]>(key);
      queryClient.setQueryData<BoardStackDto[]>(key, (current) =>
        current?.filter((entry) => entry.id !== stack.id),
      );
      return { previous, key };
    },
    onSuccess: () => {
      invalidate();
      toast({ title: "Tag deleted", variant: "success" });
    },
    onError: (error, _stack, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous);
      toast({
        title: "Could not delete the tag",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const openCreate = () => {
    setEditing(null);
    setName("");
    setColor(TAG_PALETTE[stacks.length % TAG_PALETTE.length]);
    setModalOpen(true);
  };

  const openEdit = (stack: BoardStackDto, index: number) => {
    setEditing(stack);
    setName(stack.name);
    setColor(stack.color ?? TAG_PALETTE[index % TAG_PALETTE.length]);
    setModalOpen(true);
  };

  const remove = (stack: BoardStackDto) => {
    if (
      !window.confirm(
        `Delete the ${stack.name} tag? Threads stay on the board under their history.`,
      )
    ) {
      return;
    }
    deleteMutation.mutate(stack);
  };

  useEffect(() => {
    if (!modalOpen) setEditing(null);
  }, [modalOpen]);

  if (!projectId) return null;

  return (
    <>
      <SettingsSection
        cardless
        title="Board tags"
        action={
          canEdit && canCreateStack ? (
            <Button
              design="pill-secondary"
              size="xs"
              icon={Plus}
              className="rounded-full"
              onClick={openCreate}
            >
              New tag
            </Button>
          ) : undefined
        }
      >
        {boardsQuery.isLoading || stacksQuery.isLoading ? (
          <p className="py-[12px] text-[12.5px] text-fg-muted">Loading tags…</p>
        ) : !board ? (
          <p className="py-[12px] text-[12.5px] text-fg-muted">
            Publish your board first to add tags.
          </p>
        ) : stacks.length === 0 ? (
          <p className="py-[12px] text-[12.5px] text-fg-muted">
            No tags yet. Add one to organise threads on your board.
          </p>
        ) : (
          stacks.map((stack, index) => (
            <div
              key={stack.id}
              className="flex min-h-11 flex-row items-center justify-between gap-3 py-[12px]"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <ColorPicker
                  compact
                  value={stack.color ?? TAG_PALETTE[index % TAG_PALETTE.length]}
                  onChange={(next) => colorMutation.mutate({ stack, next })}
                />
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-medium leading-tight text-fg-strong">
                    {stack.name}
                  </p>
                  <p className="mt-0.5 truncate text-[12px] font-[450] leading-tight text-fg-warm">
                    {stack.description || "Filter threads on this board."}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {canEdit && canEditStack && (
                  <TextButton onClick={() => openEdit(stack, index)}>Edit</TextButton>
                )}
                {canEdit && canDeleteStack && (
                  <TextButton className="text-danger" onClick={() => remove(stack)}>
                    Delete
                  </TextButton>
                )}
              </div>
            </div>
          ))
        )}
      </SettingsSection>

      <ModalCard
        open={modalOpen}
        onClose={() => {
          if (!saveMutation.isPending) setModalOpen(false);
        }}
        title={editing ? "Edit tag" : "New tag"}
        description="Tags filter threads inside your board."
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={saveMutation.isPending}
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              design="pill"
              size="sm"
              type="button"
              disabled={!name.trim() || saveMutation.isPending}
              isLoading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              {editing ? "Save" : "Create tag"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-medium text-fg-strong">Name</span>
            <TextInput
              autoFocus
              value={name}
              size="sm"
              className="w-full"
              placeholder="e.g. Bugs"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-fg-strong">Colour</p>
              <p className="mt-0.5 text-[11.5px] text-fg-muted">
                Used for the tag in the board and thread picker.
              </p>
            </div>
            <ColorPicker value={color} onChange={setColor} />
          </div>
        </div>
      </ModalCard>
    </>
  );
}
