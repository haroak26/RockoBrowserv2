import type {
  Broadcast,
  BroadcastAudience,
} from "@/components/broadcast/types";

export type BroadcastWriteInput = {
  subject?: string;
  preheader?: string;
  headline?: string;
  bodyHtml?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  audience?: BroadcastAudience;
};

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { message?: string };
    if (data?.message) return data.message;
  } catch {
    return fallback;
  }
  return fallback;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(await readError(res, "Request failed"));
  return (await res.json()) as T;
}

export async function fetchBroadcasts(projectId: string): Promise<Broadcast[]> {
  const data = await request<{ broadcasts: Broadcast[] }>(
    `/api/broadcasts?projectId=${encodeURIComponent(projectId)}`,
  );
  return data.broadcasts;
}

export async function fetchBroadcast(id: string): Promise<Broadcast> {
  const data = await request<{ broadcast: Broadcast }>(
    `/api/broadcasts/${encodeURIComponent(id)}`,
  );
  return data.broadcast;
}

export async function createBroadcast(projectId: string): Promise<Broadcast> {
  const data = await request<{ broadcast: Broadcast }>("/api/broadcasts", {
    method: "POST",
    body: JSON.stringify({ projectId }),
  });
  return data.broadcast;
}

export async function updateBroadcast(
  id: string,
  input: BroadcastWriteInput,
): Promise<Broadcast> {
  const data = await request<{ broadcast: Broadcast }>(
    `/api/broadcasts/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(input) },
  );
  return data.broadcast;
}

export async function deleteBroadcast(id: string): Promise<void> {
  await request<{ ok: true }>(`/api/broadcasts/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function duplicateBroadcast(id: string): Promise<Broadcast> {
  const data = await request<{ broadcast: Broadcast }>(
    `/api/broadcasts/${encodeURIComponent(id)}/duplicate`,
    { method: "POST" },
  );
  return data.broadcast;
}

export async function sendBroadcast(
  id: string,
  scheduledFor: string | null,
): Promise<Broadcast> {
  const data = await request<{ broadcast: Broadcast }>(
    `/api/broadcasts/${encodeURIComponent(id)}/send`,
    { method: "POST", body: JSON.stringify({ scheduledFor }) },
  );
  return data.broadcast;
}
