import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

// Client access to the internal ops API. Endpoints 404 for non-staff, so the
// error status is used to decide between "sign in" (401) and "not found".

export type AccountStatus = "active" | "paused" | "banned";

export type InternalProject = {
  id: string;
  name: string;
  slug: string;
  role?: string;
};

export type InternalUser = {
  id: string;
  publicId: string;
  username: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
  emailVerified: boolean;
  onboardingStep: number;
  lastProjectId: string | null;
  accountStatus: AccountStatus;
  accountStatusReason: string | null;
  accountStatusChangedAt: string | null;
  isStaff?: boolean;
  projects: InternalProject[];
};

export type InternalSession = {
  admin: {
    email: string | null;
    label: string | null;
    lastLoginAt: string | null;
    lastVerifiedAt: string | null;
  };
  user: InternalUser;
};

export type InternalSignInEvent = {
  id: string;
  success: boolean;
  failureReason: string | null;
  browser: string | null;
  os: string | null;
  device: string | null;
  ipAddress: string | null;
  location: string | null;
  createdAt: string;
};

export type InternalOverview = {
  users: {
    total: number;
    active: number;
    paused: number;
    banned: number;
    verified: number;
    newLast7Days: number;
  };
  projects: { total: number };
  recentUsers: {
    id: string;
    email: string;
    displayName: string | null;
    avatarUrl: string | null;
    createdAt: string;
    accountStatus: AccountStatus;
  }[];
};

export type InternalSessionInfo = {
  id: string;
  browser: string | null;
  os: string | null;
  device: string | null;
  ipAddress: string | null;
  location: string | null;
  lastActiveAt: string;
  createdAt: string;
};

export type InternalProjectSummary = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  ownerId: string;
  ownerEmail: string | null;
  ownerName: string | null;
  memberCount: number;
};

export type InternalAuditEvent = {
  id: string;
  userId: string;
  action: string;
  details: string | null;
  ipAddress: string | null;
  createdAt: string;
  email: string | null;
};

export type InternalUserDetail = {
  user: InternalUser & { isStaff: boolean };
  projects: InternalProject[];
  sessions: InternalSessionInfo[];
};

export class InternalApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "InternalApiError";
    this.status = status;
  }
}

async function internalFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: "include", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new InternalApiError((data as { message?: string }).message ?? "Request failed", res.status);
  }
  return data as T;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function useInternalSession() {
  return useQuery<InternalSession, InternalApiError>({
    queryKey: ["/api/internal/session"],
    queryFn: () => internalFetch<InternalSession>("/api/internal/session"),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
}

export function useInternalOverview() {
  return useQuery<InternalOverview, InternalApiError>({
    queryKey: ["/api/internal/overview"],
    queryFn: () => internalFetch<InternalOverview>("/api/internal/overview"),
    retry: false,
    staleTime: 30 * 1000,
  });
}

export function useInternalUsers(params: { query: string; status: AccountStatus | "all"; page: number }) {
  const search = new URLSearchParams();
  if (params.query.trim()) search.set("query", params.query.trim());
  if (params.status !== "all") search.set("status", params.status);
  search.set("page", String(params.page));
  const qs = search.toString();
  return useQuery<{ users: InternalUser[]; total: number; page: number; limit: number }, InternalApiError>({
    queryKey: ["/api/internal/users", qs],
    queryFn: () => internalFetch(`/api/internal/users?${qs}`),
    retry: false,
    staleTime: 15 * 1000,
  });
}

export function useInternalUser(id: string | undefined) {
  return useQuery<InternalUserDetail, InternalApiError>({
    queryKey: ["/api/internal/users", id],
    queryFn: () => internalFetch<InternalUserDetail>(`/api/internal/users/${id}`),
    enabled: Boolean(id),
    retry: false,
  });
}

export function useCreateInternalUser() {
  const queryClient = useQueryClient();
  return useMutation<{ user: InternalUser }, InternalApiError, FormData>({
    mutationFn: (form) => internalFetch("/api/internal/users", { method: "POST", body: form }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/internal/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/internal/overview"] });
    },
  });
}

export function useUpdateAccountStatus(id: string) {
  const queryClient = useQueryClient();
  return useMutation<{ user: InternalUser }, InternalApiError, { status: AccountStatus; reason?: string }>({
    mutationFn: (body) => internalFetch(`/api/internal/users/${id}/status`, jsonInit("PATCH", body)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/internal/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/internal/overview"] });
    },
  });
}

export function useRevokeSessions(id: string) {
  const queryClient = useQueryClient();
  return useMutation<{ success: boolean }, InternalApiError, void>({
    mutationFn: () => internalFetch(`/api/internal/users/${id}/sessions/revoke`, { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/internal/users"] });
    },
  });
}

export function useInternalProjects(params: { query: string; page: number }) {
  const search = new URLSearchParams();
  if (params.query.trim()) search.set("query", params.query.trim());
  search.set("page", String(params.page));
  const qs = search.toString();
  return useQuery<{ projects: InternalProjectSummary[]; total: number; page: number; limit: number }, InternalApiError>({
    queryKey: ["/api/internal/projects", qs],
    queryFn: () => internalFetch(`/api/internal/projects?${qs}`),
    retry: false,
    staleTime: 15 * 1000,
  });
}

export function useInternalAudit(params: { page: number }) {
  const search = new URLSearchParams();
  search.set("page", String(params.page));
  const qs = search.toString();
  return useQuery<{ events: InternalAuditEvent[]; total: number; page: number; limit: number }, InternalApiError>({
    queryKey: ["/api/internal/audit", qs],
    queryFn: () => internalFetch(`/api/internal/audit?${qs}`),
    retry: false,
    staleTime: 15 * 1000,
  });
}

export function useInternalSignIns() {
  return useQuery<{ events: InternalSignInEvent[] }, InternalApiError>({
    queryKey: ["/api/internal/signins"],
    queryFn: () => internalFetch<{ events: InternalSignInEvent[] }>("/api/internal/signins"),
    retry: false,
    staleTime: 15 * 1000,
  });
}

export function useRevokeOtherSessions() {
  const queryClient = useQueryClient();
  return useMutation<{ success: boolean }, InternalApiError, void>({
    mutationFn: () => internalFetch("/api/internal/sessions/revoke-others", { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/internal/signins"] });
    },
  });
}

export type InternalAccessCode = {
  id: string;
  code: string;
  name: string;
  email: string | null;
  note: string | null;
  userId: string | null;
  redeemedAt: string | null;
  createdAt: string;
};

export function useInternalAccessCodes() {
  return useQuery<{ codes: InternalAccessCode[] }, InternalApiError>({
    queryKey: ["/api/internal/access-codes"],
    queryFn: () => internalFetch<{ codes: InternalAccessCode[] }>("/api/internal/access-codes"),
    retry: false,
    staleTime: 10 * 1000,
  });
}

export function useCreateInternalAccessCode() {
  const queryClient = useQueryClient();
  return useMutation<
    { code: InternalAccessCode },
    InternalApiError,
    { name: string; email?: string; note?: string }
  >({
    mutationFn: (body) => internalFetch("/api/internal/access-codes", jsonInit("POST", body)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/internal/access-codes"] });
    },
  });
}
