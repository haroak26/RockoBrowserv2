import type { CommunityConfig } from "@shared/community";
import type {
  BoardJoinPolicy,
  BoardMemberStatus,
  BoardPosting,
  BoardStatus,
  BoardVisibility,
} from "@shared/schema";
import { fetchWithTimeout } from "@/lib/http";

export type BoardDto = {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  description: string;
  icon: string | null;
  color: string | null;
  visibility: BoardVisibility;
  posting: BoardPosting;
  joinPolicy: BoardJoinPolicy;
  status: BoardStatus;
  isDefault: boolean;
  features: string[];
  config: CommunityConfig;
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
  threadCount: number;
  memberCount: number;
  stackCount: number;
};

export type BoardStackDto = {
  id: string;
  boardId: string;
  name: string;
  slug: string;
  color: string | null;
  description: string;
  position: number;
  isDefault: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type BoardWaitlistDto = {
  id: string;
  name: string;
  slug: string;
  linked: boolean;
};

export type BoardJoinRuleDto = {
  id: string;
  boardId: string;
  source: "all_members" | "waitlist";
  waitlistId: string | null;
};

export type BoardEditorBoot = {
  boards: BoardDto[];
  board: BoardDto;
  stacks: BoardStackDto[];
  waitlists: BoardWaitlistDto[];
  rules: BoardJoinRuleDto[];
};

export type BoardMemberDto = {
  id: string;
  boardId: string;
  workspaceMemberId: string;
  role: "member" | "moderator";
  status: BoardMemberStatus;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetchWithTimeout(url, {
    credentials: "include",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    ...init,
  });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
  return data as T;
}

function normalizeBoard(raw: unknown): BoardDto {
  const row = (raw ?? {}) as Partial<BoardDto>;
  return {
    id: String(row.id ?? ""),
    projectId: String(row.projectId ?? ""),
    name: String(row.name ?? "Board"),
    slug: String(row.slug ?? ""),
    description: String(row.description ?? ""),
    icon: row.icon ?? null,
    color: row.color ?? null,
    visibility: row.visibility === "private" ? "private" : "public",
    posting: row.posting === "team" ? "team" : "members",
    joinPolicy:
      row.joinPolicy === "request" || row.joinPolicy === "invite"
        ? row.joinPolicy
        : "open",
    status:
      row.status === "active" || row.status === "quiet" || row.status === "archived"
        ? row.status
        : "draft",
    isDefault: row.isDefault === true,
    features: Array.isArray(row.features) ? row.features : [],
    config: (row.config ?? {}) as CommunityConfig,
    lastActivityAt: row.lastActivityAt ?? null,
    createdAt: String(row.createdAt ?? new Date().toISOString()),
    updatedAt: String(row.updatedAt ?? new Date().toISOString()),
    threadCount: Number(row.threadCount ?? 0),
    memberCount: Number(row.memberCount ?? 0),
    stackCount: Number(row.stackCount ?? 0),
  };
}

export async function fetchBoards(projectId: string): Promise<BoardDto[]> {
  const data = await request<{ boards: unknown[] }>(`/api/boards?projectId=${encodeURIComponent(projectId)}`);
  return Array.isArray(data.boards) ? data.boards.map(normalizeBoard).filter((board) => board.id) : [];
}

export async function fetchBoard(
  id: string,
): Promise<{ board: BoardDto; stacks: BoardStackDto[]; waitlists: BoardWaitlistDto[]; rules: BoardJoinRuleDto[] }> {
  const data = await request<{
    board: unknown;
    stacks?: BoardStackDto[];
    waitlists?: BoardWaitlistDto[];
    rules?: BoardJoinRuleDto[];
  }>(`/api/boards/${encodeURIComponent(id)}`);
  return {
    board: normalizeBoard(data.board),
    stacks: Array.isArray(data.stacks) ? data.stacks : [],
    waitlists: Array.isArray(data.waitlists) ? data.waitlists : [],
    rules: Array.isArray(data.rules) ? data.rules : [],
  };
}

/** One request with everything the board editor needs to boot. */
export async function fetchBoardEditor(projectId: string, id?: string | null): Promise<BoardEditorBoot> {
  const params = new URLSearchParams({ projectId });
  if (id) params.set("id", id);
  try {
    const data = await request<{
      boards?: unknown[];
      board: unknown;
      stacks?: BoardStackDto[];
      waitlists?: BoardWaitlistDto[];
      rules?: BoardJoinRuleDto[];
    }>(`/api/boards/editor?${params.toString()}`);
    if (!data || typeof data !== "object" || !("board" in data)) {
      throw new Error("Board editor endpoint unavailable");
    }
    return {
      boards: Array.isArray(data.boards)
        ? data.boards.map(normalizeBoard).filter((board) => board.id)
        : [],
      board: normalizeBoard(data.board),
      stacks: Array.isArray(data.stacks) ? data.stacks : [],
      waitlists: Array.isArray(data.waitlists) ? data.waitlists : [],
      rules: Array.isArray(data.rules) ? data.rules : [],
    };
  } catch (error) {
    // Rolling deploys can briefly pair this client with an API that does not
    // have the bundled boot endpoint yet. Fall back to the old two-request
    // path instead of taking the editor down.
    try {
      const boards = await fetchBoards(projectId);
      const target =
        (id ? boards.find((board) => board.id === id) : undefined) ??
        boards.find((board) => board.isDefault) ??
        boards[0];
      if (!target) throw error;
      const detail = await fetchBoard(target.id);
      return { boards, ...detail };
    } catch {
      throw error;
    }
  }
}

export async function createBoard(input: {
  projectId: string;
  name: string;
  description?: string;
  visibility: BoardVisibility;
  posting?: BoardPosting;
  template?: "feedback" | "beta" | "blank";
  color?: string | null;
}): Promise<BoardDto> {
  const data = await request<{ board: unknown }>("/api/boards", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return normalizeBoard(data.board);
}

export async function updateBoard(
  id: string,
  patch: {
    name?: string;
    description?: string;
    visibility?: BoardVisibility;
    posting?: BoardPosting;
    joinPolicy?: BoardJoinPolicy;
    color?: string | null;
    icon?: string | null;
  },
): Promise<BoardDto> {
  const data = await request<{ board: unknown }>(`/api/boards/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  return normalizeBoard(data.board);
}

export async function publishBoard(id: string): Promise<BoardDto> {
  const data = await request<{ board: unknown }>(`/api/boards/${encodeURIComponent(id)}/publish`, {
    method: "POST",
  });
  return normalizeBoard(data.board);
}

export async function fetchBoardStacks(id: string): Promise<BoardStackDto[]> {
  const data = await request<{ stacks: BoardStackDto[] }>(
    `/api/boards/${encodeURIComponent(id)}/stacks`,
  );
  return Array.isArray(data.stacks) ? data.stacks : [];
}

export async function createBoardStack(
  id: string,
  input: { name: string; description?: string; color?: string | null; position?: number },
): Promise<BoardStackDto> {
  const data = await request<{ stack: BoardStackDto }>(
    `/api/boards/${encodeURIComponent(id)}/stacks`,
    { method: "POST", body: JSON.stringify(input) },
  );
  return data.stack;
}

export async function updateBoardStack(
  id: string,
  stackId: string,
  patch: {
    name?: string;
    description?: string;
    color?: string | null;
    position?: number;
    isDefault?: boolean;
  },
): Promise<BoardStackDto> {
  const data = await request<{ stack: BoardStackDto }>(
    `/api/boards/${encodeURIComponent(id)}/stacks/${encodeURIComponent(stackId)}`,
    { method: "PATCH", body: JSON.stringify(patch) },
  );
  return data.stack;
}

export async function archiveBoardStack(id: string, stackId: string): Promise<void> {
  await request<{ ok: boolean }>(
    `/api/boards/${encodeURIComponent(id)}/stacks/${encodeURIComponent(stackId)}`,
    { method: "DELETE" },
  );
}

export async function syncBoardStacks(
  id: string,
  stacks: { id?: string; name: string; color?: string | null }[],
): Promise<BoardStackDto[]> {
  const existing = await fetchBoardStacks(id);
  const byName = new Map(existing.map((stack) => [stack.name.toLowerCase(), stack]));
  const result: BoardStackDto[] = [];
  for (const [index, stack] of stacks.entries()) {
    const current = byName.get(stack.name.toLowerCase());
    if (current) {
      if (current.color !== (stack.color ?? null) || current.position !== index) {
        result.push(
          await updateBoardStack(id, current.id, {
            color: stack.color ?? null,
            position: index,
          }),
        );
      } else {
        result.push(current);
      }
      byName.delete(stack.name.toLowerCase());
    } else {
      result.push(
        await createBoardStack(id, {
          name: stack.name,
          color: stack.color ?? null,
          position: index,
        }),
      );
    }
  }
  for (const stale of byName.values()) {
    await archiveBoardStack(id, stale.id);
  }
  return result;
}

export async function fetchBoardWaitlists(id: string): Promise<BoardWaitlistDto[]> {
  const data = await request<{ waitlists: BoardWaitlistDto[] }>(
    `/api/boards/${encodeURIComponent(id)}/waitlists`,
  );
  return Array.isArray(data.waitlists) ? data.waitlists : [];
}

export async function setBoardWaitlists(id: string, waitlistIds: string[]): Promise<string[]> {
  const data = await request<{ waitlistIds: string[] }>(
    `/api/boards/${encodeURIComponent(id)}/waitlists`,
    { method: "PUT", body: JSON.stringify({ waitlistIds }) },
  );
  return Array.isArray(data.waitlistIds) ? data.waitlistIds : waitlistIds;
}

/** A board as the public workspace directory sees it. */
export type PublicBoardSummary = {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string | null;
  icon: string | null;
  isDefault: boolean;
  threadCount: number;
  memberCount: number;
  lastActivityAt: string | null;
};

function normalizePublicBoard(raw: unknown): PublicBoardSummary {
  const row = (raw ?? {}) as Partial<PublicBoardSummary>;
  return {
    id: String(row.id ?? row.slug ?? ""),
    name: String(row.name ?? "Board"),
    slug: String(row.slug ?? ""),
    description: String(row.description ?? ""),
    color: row.color ?? null,
    icon: row.icon ?? null,
    isDefault: row.isDefault === true,
    threadCount: Number(row.threadCount ?? 0),
    memberCount: Number(row.memberCount ?? 0),
    lastActivityAt: row.lastActivityAt ?? null,
  };
}

/** Public active boards for a workspace, used by the board switcher. */
export async function fetchPublicBoards(workspaceSlug: string): Promise<PublicBoardSummary[]> {
  const data = await request<{ boards?: unknown[] }>(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/boards`,
  );
  return Array.isArray(data.boards)
    ? data.boards.map(normalizePublicBoard).filter((board) => board.slug)
    : [];
}
