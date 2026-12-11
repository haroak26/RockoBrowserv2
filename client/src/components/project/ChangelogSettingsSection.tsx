import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/button";
import { ColorPicker } from "@/components/color-picker";
import { ModalCard } from "@/components/ds";
import { SettingsSection, SettingsSwitchRow } from "@/components/settings-ui";
import { TextButton } from "@/components/text-button";
import { TextInput } from "@/components/text-input";
import { useToast } from "@/hooks/use-toast";
import {
  deleteChangelogTag,
  fetchCommunityInsights,
  fetchMyCommunity,
  saveChangelogSettings,
  saveChangelogTag,
  type CommunityDto,
} from "@/lib/community-api";
import {
  CHANGELOG_TAGS,
  changelogTagChipStyle,
  changelogTagColor,
} from "@/lib/community-insights-store";

const DEFAULT_TAG_COLOR = "#71717a";

export function ChangelogSettingsSection({
  projectId,
  canEdit,
}: {
  projectId: string | null | undefined;
  canEdit: boolean;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState(DEFAULT_TAG_COLOR);

  const insightsQuery = useQuery({
    queryKey: ["community-insights", projectId],
    queryFn: () => fetchCommunityInsights(projectId as string),
    enabled: Boolean(projectId),
  });
  const communityQuery = useQuery({
    queryKey: ["community", "mine", projectId],
    queryFn: () => fetchMyCommunity(projectId as string),
    enabled: Boolean(projectId),
  });

  const entries = insightsQuery.data?.changelog ?? [];
  const tagColors = insightsQuery.data?.tagColors ?? {};
  const hasCommunity = Boolean(communityQuery.data);
  const isPublic = communityQuery.data?.config.sections.changelog ?? true;

  const knownTags = useMemo(() => {
    const seen = new Set<string>(CHANGELOG_TAGS);
    for (const entry of entries) {
      if (entry.tag) seen.add(entry.tag);
    }
    for (const tag of Object.keys(tagColors)) seen.add(tag);
    return [...seen];
  }, [entries, tagColors]);

  const entryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      counts.set(entry.tag, (counts.get(entry.tag) ?? 0) + 1);
    }
    return counts;
  }, [entries]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["community-insights", projectId] });
  };

  const visibilityMutation = useMutation({
    mutationFn: (next: boolean) => saveChangelogSettings(projectId as string, next),
    onMutate: async (next) => {
      const key = ["community", "mine", projectId];
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<CommunityDto | null>(key);
      queryClient.setQueryData<CommunityDto | null>(key, (current) =>
        current
          ? {
              ...current,
              config: {
                ...current.config,
                sections: { ...current.config.sections, changelog: next },
              },
            }
          : current,
      );
      return { previous, key };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["community", "mine", projectId] });
      toast({ title: "Changelog visibility updated", variant: "success" });
    },
    onError: (error, _next, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(context.key, context.previous);
      }
      toast({
        title: "Could not update the changelog",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Add a tag name");
      const duplicate = knownTags.some(
        (tag) => tag.toLowerCase() === trimmed.toLowerCase() && tag !== editing,
      );
      if (duplicate) throw new Error("That tag already exists");
      if (editing) {
        return saveChangelogTag(projectId as string, {
          tag: editing,
          name: editing === trimmed ? undefined : trimmed,
          color,
        });
      }
      return saveChangelogTag(projectId as string, { tag: trimmed, color });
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
    mutationFn: ({ tag, next }: { tag: string; next: string }) =>
      saveChangelogTag(projectId as string, { tag, color: next }),
    onSuccess: invalidate,
    onError: (error) => {
      invalidate();
      toast({
        title: "Could not update the colour",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (tag: string) => deleteChangelogTag(projectId as string, tag),
    onSuccess: () => {
      invalidate();
      toast({ title: "Tag deleted", variant: "success" });
    },
    onError: (error) =>
      toast({
        title: "Could not delete the tag",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      }),
  });

  const openCreate = () => {
    setEditing(null);
    setName("");
    setColor(DEFAULT_TAG_COLOR);
    setModalOpen(true);
  };

  const openEdit = (tag: string) => {
    setEditing(tag);
    setName(tag);
    setColor(changelogTagColor(tag, tagColors));
    setModalOpen(true);
  };

  const remove = (tag: string) => {
    if (!window.confirm(`Delete the “${tag}” tag? Entries using it get the New tag.`)) {
      return;
    }
    deleteMutation.mutate(tag);
  };

  useEffect(() => {
    if (!modalOpen) setEditing(null);
  }, [modalOpen]);

  if (!projectId) return null;

  return (
    <>
      <SettingsSection title="Visibility">
        <SettingsSwitchRow
          label="Public changelog"
          description={
            isPublic
              ? "Published entries appear on your board's changelog tab."
              : "Only you and your team can see the changelog. It stays hidden from your board."
          }
          checked={isPublic}
          onCheckedChange={(next) => visibilityMutation.mutate(next)}
          disabled={
            !canEdit || !hasCommunity || communityQuery.isLoading || visibilityMutation.isPending
          }
        />
      </SettingsSection>

      <SettingsSection
        cardless
        title="Changelog tags"
        action={
          canEdit && hasCommunity ? (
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
        {insightsQuery.isLoading || communityQuery.isLoading ? (
          <p className="py-[12px] text-[12.5px] text-fg-muted">Loading tags…</p>
        ) : !hasCommunity ? (
          <p className="py-[12px] text-[12.5px] text-fg-muted">
            Publish your board first to manage changelog tags.
          </p>
        ) : knownTags.length === 0 ? (
          <p className="py-[12px] text-[12.5px] text-fg-muted">
            No tags yet. Add one to group changelog entries.
          </p>
        ) : (
          knownTags.map((tag) => {
            const isBuiltIn = (CHANGELOG_TAGS as readonly string[]).includes(tag);
            return (
              <div
                key={tag}
                className="flex min-h-11 flex-row items-center justify-between gap-3 py-[12px]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <ColorPicker
                    compact
                    value={changelogTagColor(tag, tagColors)}
                    onChange={(next) => colorMutation.mutate({ tag, next })}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-medium leading-tight text-fg-strong">
                      {tag}
                    </p>
                    <p className="mt-0.5 truncate text-[12px] font-[450] leading-tight text-fg-warm">
                      {entryCounts.get(tag) === 1
                        ? "1 entry"
                        : `${entryCounts.get(tag) ?? 0} entries`}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {canEdit && !isBuiltIn && (
                    <>
                      <TextButton onClick={() => openEdit(tag)}>Edit</TextButton>
                      <TextButton className="text-danger" onClick={() => remove(tag)}>
                        Delete
                      </TextButton>
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </SettingsSection>

      <ModalCard
        open={modalOpen}
        onClose={() => {
          if (!saveMutation.isPending) setModalOpen(false);
        }}
        title={editing ? "Edit tag" : "New tag"}
        description="Tags group changelog entries on your board."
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
              maxLength={24}
              placeholder="e.g. Announcement"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-fg-strong">Colour</p>
              <p className="mt-0.5 text-[11.5px] text-fg-muted">
                Used for the tag on your changelog.
              </p>
            </div>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          <span
            className="inline-block rounded-full px-2 py-0.5 text-[11.5px] font-semibold"
            style={changelogTagChipStyle(name.trim() || "Tag", {
              ...tagColors,
              [name.trim() || "Tag"]: color,
            })}
          >
            {name.trim() || "Tag"}
          </span>
        </div>
      </ModalCard>
    </>
  );
}
