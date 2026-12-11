import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  normalizeProjectRewards,
  safeRewardReferrals,
  type ProjectRewards,
} from "@shared/rewards";

/**
 * Project reward automations. Shared by the rewards page and the full-page
 * reward editor so both read the same cache entry, saving in the editor
 * immediately refreshes the list behind it.
 */

export type RewardStats = {
  confirmedSubscribers: number;
  referrals: number;
  rewards: { id: string; referrals: number; unlocked: number }[];
};

export type RewardsResponse = {
  rewards: ProjectRewards;
  live: boolean;
  stats: RewardStats;
};

export function rewardsQueryKey(projectId: string | null | undefined) {
  return ["/api/projects/rewards", projectId] as const;
}

/**
 * Persisted caches can outlive a deploy, so a payload written before the
 * referral-only model existed is upgraded on read instead of crashing the
 * render.
 */
function normalizeResponse(data: unknown): RewardsResponse | undefined {
  if (!data || typeof data !== "object") return undefined;
  const entry = data as Partial<RewardsResponse>;
  const stats = entry.stats as RewardStats | undefined;
  return {
    rewards: normalizeProjectRewards(entry.rewards),
    live: entry.live === true,
    stats: {
      confirmedSubscribers: Number(stats?.confirmedSubscribers ?? 0) || 0,
      referrals: Number(stats?.referrals ?? 0) || 0,
      rewards: (Array.isArray(stats?.rewards) ? stats.rewards : []).map((row) => ({
        id: String(row?.id ?? ""),
        referrals: safeRewardReferrals(row?.referrals),
        unlocked: Number(row?.unlocked ?? 0) || 0,
      })),
    },
  };
}

export function useProjectRewards(projectId: string | null | undefined) {
  return useQuery<RewardsResponse, Error, RewardsResponse | undefined>({
    queryKey: rewardsQueryKey(projectId),
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/rewards`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load rewards");
      return res.json();
    },
    select: normalizeResponse,
    enabled: !!projectId,
  });
}

export function useSaveProjectRewards(projectId: string | null | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: ProjectRewards): Promise<RewardsResponse> => {
      const res = await fetch(`/api/projects/${projectId}/rewards`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? "Failed to save rewards");
      }
      return (await res.json()) as RewardsResponse;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(rewardsQueryKey(projectId), data);
      void queryClient.invalidateQueries({ queryKey: rewardsQueryKey(projectId) });
    },
  });
}
