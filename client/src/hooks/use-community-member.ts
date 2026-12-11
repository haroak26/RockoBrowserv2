import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CommunityMemberSession } from "@shared/member";

/**
 * The signed-in identity for one community board: either a member account for
 * that community or a Rocko user session. Member accounts are community
 * scoped, so this query is keyed by slug.
 */
async function fetchCommunityMember(slug: string): Promise<CommunityMemberSession | null> {
  const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/member`, {
    credentials: "include",
    cache: "no-store",
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error("Failed to load your community account");
  return (await res.json()) as CommunityMemberSession;
}

export function useCommunityMember(slug: string | null | undefined, enabled = true) {
  return useQuery<CommunityMemberSession | null>({
    queryKey: ["community-member", slug],
    queryFn: () => fetchCommunityMember(slug as string),
    enabled: enabled && Boolean(slug),
    // Approval happens on the owner's side, so a cached or persisted session
    // may still say "pending". Always revalidate on mount/focus so a member
    // who reloads after approval lands on the board instead of the tracker.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

/** Signs out of this community only; a Rocko product session is untouched. */
export function useCommunityMemberLogout(slug: string | null | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!slug) return;
      const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/member/logout`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to sign out");
    },
    onSuccess: () => {
      queryClient.setQueryData(["community-member", slug], null);
      queryClient.invalidateQueries({ queryKey: ["community-access", slug] });
    },
  });
}

/**
 * Signs out of the board for either kind of session: community members end
 * their per-community session, while Rocko users end the product session
 * that grants them access.
 */
export function useCommunitySignOut(
  slug: string | null | undefined,
  kind: "member" | "user" | null | undefined,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!slug) return;
      // Clear any member session first so ending a product session cannot fall
      // back to the other identity on the same browser.
      const memberLogout = await fetch(
        `/api/communities/${encodeURIComponent(slug)}/member/logout`,
        { method: "POST", credentials: "include" },
      );
      if (!memberLogout.ok) throw new Error("Failed to sign out");
      if (kind !== "user") return;
      const productLogout = await fetch("/api/auth/v2/logout", {
        method: "POST",
        credentials: "include",
      });
      if (!productLogout.ok) throw new Error("Failed to sign out");
    },
    onSuccess: () => {
      queryClient.setQueryData(["community-member", slug], null);
      queryClient.invalidateQueries({ queryKey: ["community-access", slug] });
      queryClient.invalidateQueries({ queryKey: ["community"] });
    },
  });
}

/** Leaves the community and ends this board's session. */
export function useCommunityLeave(slug: string | null | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!slug) throw new Error("Community is unavailable");
      const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/member/leave`, {
        method: "POST",
        credentials: "include",
      });
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) throw new Error(data?.message || "Failed to leave the community");
    },
    onSuccess: () => {
      queryClient.setQueryData(["community-member", slug], null);
      queryClient.invalidateQueries({ queryKey: ["community-access", slug] });
      queryClient.invalidateQueries({ queryKey: ["community"] });
    },
  });
}
