import type {
  FeaturedLaunch,
  FeaturedLaunchComment,
  FeaturedLaunchInput,
  FeaturedLaunchWorkspace,
  FeaturedSettings,
} from "@shared/featured";
import { readCsrfToken } from "@/lib/csrf-token";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (init?.method && !["GET", "HEAD", "OPTIONS"].includes(init.method.toUpperCase())) {
    const token = readCsrfToken();
    if (token) headers.set("x-csrf-token", token);
  }
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers,
  });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
  return data as T;
}

export async function fetchFeaturedLaunches(): Promise<FeaturedLaunch[]> {
  const data = await request<{ launches: FeaturedLaunch[] }>("/api/featured");
  return data.launches;
}

export async function fetchFeaturedLaunch(id: string): Promise<FeaturedLaunch> {
  const data = await request<{ launch: FeaturedLaunch }>(
    `/api/featured/${encodeURIComponent(id)}`,
  );
  return data.launch;
}

export async function fetchFeaturedComments(id: string): Promise<FeaturedLaunchComment[]> {
  const data = await request<{ comments: FeaturedLaunchComment[] }>(
    `/api/featured/${encodeURIComponent(id)}/comments`,
  );
  return data.comments;
}

export async function createFeaturedComment(
  id: string,
  body: string,
): Promise<FeaturedLaunchComment> {
  const data = await request<{ comment: FeaturedLaunchComment }>(
    `/api/featured/${encodeURIComponent(id)}/comments`,
    { method: "POST", body: JSON.stringify({ body }) },
  );
  return data.comment;
}

export async function setFeaturedVote(
  id: string,
  voted: boolean,
): Promise<{ votes: number; voted: boolean }> {
  return request<{ votes: number; voted: boolean }>(
    `/api/featured/${encodeURIComponent(id)}/vote`,
    { method: voted ? "POST" : "DELETE" },
  );
}

export async function fetchMyLaunchVotes(): Promise<string[]> {
  const data = await request<{ launchIds: string[] }>("/api/featured/my-votes");
  return Array.isArray(data.launchIds) ? data.launchIds : [];
}

export async function fetchFeaturedSettings(projectId: string): Promise<FeaturedSettings> {
  return request<FeaturedSettings>(
    `/api/featured/mine?projectId=${encodeURIComponent(projectId)}`,
  );
}

export async function fetchFeaturedChoices(): Promise<FeaturedLaunchWorkspace[]> {
  const data = await request<{ workspaces: FeaturedLaunchWorkspace[] }>("/api/featured/choices");
  return Array.isArray(data.workspaces) ? data.workspaces : [];
}

export async function saveFeaturedEnabled(
  projectId: string,
  enabled: boolean,
): Promise<{ enabled: boolean }> {
  return request<{ enabled: boolean }>("/api/featured/mine", {
    method: "PUT",
    body: JSON.stringify({ projectId, enabled }),
  });
}

export async function saveFeaturedLaunch(
  projectId: string,
  waitlistId: string,
  input: FeaturedLaunchInput,
): Promise<void> {
  await request(`/api/featured/mine/${encodeURIComponent(waitlistId)}`, {
    method: "PUT",
    body: JSON.stringify({ projectId, ...input }),
  });
}

export async function createFeaturedLaunch(
  projectId: string,
  waitlistId: string,
  input: FeaturedLaunchInput,
): Promise<void> {
  await request("/api/featured/launches", {
    method: "POST",
    body: JSON.stringify({ projectId, waitlistId, ...input }),
  });
}

export async function removeFeaturedLaunch(
  projectId: string,
  waitlistId: string,
): Promise<void> {
  await request(
    `/api/featured/mine/${encodeURIComponent(waitlistId)}?projectId=${encodeURIComponent(projectId)}`,
    { method: "DELETE" },
  );
}

export async function uploadFeaturedImages(files: File[]): Promise<string[]> {
  const body = new FormData();
  for (const file of files) body.append("images", file);
  const data = await request<{ urls: string[] }>("/api/featured/images", {
    method: "POST",
    body,
  });
  return Array.isArray(data.urls) ? data.urls : [];
}
