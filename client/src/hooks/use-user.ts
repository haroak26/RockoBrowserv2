import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { SafeUser, PlanTier, PlanLimits } from "@shared/schema";
import type { FirstMemberCelebration } from "@shared/milestones";
import { prefetchAppData, resetSignedInCache, wipeAppCache } from "@/lib/queryClient";
import { v2Login, v2Logout, type AuthV2LoginResult } from "@/lib/auth-v2";
import { isAuthHost } from "@/lib/auth-hosts";

export type AppUser = SafeUser & {
  hasPassword?: boolean;
  authProvider?: "local";
  firstMemberCelebration?: FirstMemberCelebration | null;
};

async function fetchUser(): Promise<AppUser | null> {
  const res = await fetch("/api/me", { credentials: "include" });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error("Failed to fetch user");
  return res.json();
}

export function useUser() {
  return useQuery<AppUser | null>({
    queryKey: ["/api/me"],
    queryFn: fetchUser,
    staleTime: 5 * 60 * 1000,
    retry: 2,
  });
}

/** Billing is per workspace, every plan belongs to one workspace. */
export type PlanInfo = {
  plan: PlanTier;
  status: string | null;
  paused: boolean;
  cancelAtPeriodEnd: boolean;
  billingPeriod: "monthly";
  renewsAt: string | null;
  limits: PlanLimits;
  usage: {
    waitlists: number;
    subscribers: number;
    formFields: number;
    domains: number;
    autoTriageRequests: number;
  };
};

export function planQueryKey(projectId: string): [string] {
  return [`/api/projects/${projectId}/plan`];
}

async function fetchPlan(projectId: string): Promise<PlanInfo | null> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/plan`, { credentials: "include" });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error("Failed to fetch plan");
  return res.json();
}

export function usePlan(projectId?: string | null) {
  return useQuery<PlanInfo | null>({
    queryKey: projectId ? planQueryKey(projectId) : ["/api/projects", "no-project", "plan"],
    queryFn: () => (projectId ? fetchPlan(projectId) : Promise.resolve(null)),
    enabled: !!projectId,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

export type LoginResult = AuthV2LoginResult;

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { email: string; password: string }) => v2Login(data.email, data.password),
    onSuccess: (result) => {
      if (result.kind !== "success") return;
      const user = result.user as unknown as AppUser;
      queryClient.cancelQueries();
      resetSignedInCache(user);
      // On the auth host the app lives on another origin, so its cache cannot
      // be warmed from here. Login handles the hand-off after a successful
      // password/2FA challenge.
      if (!isAuthHost()) prefetchAppData(queryClient);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v2Logout(),
    onSuccess: async () => {
      queryClient.setQueryData(["/api/me"], null);
      await wipeAppCache();
      queryClient.setQueryData(["/api/me"], null);
      window.location.assign("/");
    },
  });
}
