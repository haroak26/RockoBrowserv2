import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import { z } from "zod";
import {
  workspaceSiteCommunityUrl,
  workspaceSiteOrigin,
  workspaceSiteWaitlistUrl,
} from "@shared/public-urls";

interface Env {
  /** Base URL for Rocko's public API. Defaults to https://askrocko.com. */
  WAITIMO_API_ORIGIN?: string;
  /** Base URL for Rocko's marketing site and Markdown files. */
  WAITIMO_SITE_ORIGIN?: string;
  MCP_SERVER_NAME?: string;
  MCP_SERVER_VERSION?: string;
}

const DEFAULT_API_ORIGIN = "https://askrocko.com";
const DEFAULT_SITE_ORIGIN = "https://askrocko.com";
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "content-type, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version",
  "access-control-max-age": "86400",
};

type Launch = {
  id: string;
  waitlistId?: string;
  waitlistName: string;
  waitlistSlug: string;
  workspaceName: string;
  workspaceSlug: string;
  workspaceLogoUrl?: string | null;
  imageUrls?: string[];
  title: string;
  description: string;
  usersNeeded: number;
  joined: number;
  votes: number;
  comments: number;
  createdAt: string;
};

type PublicWaitlist = {
  slug: string;
  workspaceSlug: string;
  name: string;
  status: string;
  template: string;
  config?: {
    brand?: {
      name?: string;
      logoUrl?: string | null;
      accent?: string;
      theme?: string;
    };
    content?: {
      eyebrow?: string;
      headline?: string;
      subheadline?: string;
      ctaLabel?: string;
      note?: string;
      heroImageUrl?: string | null;
    };
    sections?: {
      type?: string;
      heading?: string;
      body?: string;
      imageUrl?: string;
      items?: unknown[];
    }[];
  };
  subscriberCount?: number;
  acceptingSignups?: boolean;
  full?: boolean;
  cap?: number | null;
  productUrl?: string | null;
  communitySlug?: string | null;
};

type PublicCommunity = {
  community?: {
    name?: string;
    slug?: string;
    tagline?: string;
    about?: string;
    visibility?: string;
    accent?: string;
    logoUrl?: string | null;
    launchedAt?: string | null;
  };
  workspaceSlug?: string;
  stats?: Record<string, number>;
  changelog?: {
    id: string;
    date: string;
    tag?: string;
    title: string;
    body?: string;
    points?: string[];
  }[];
  roadmap?: {
    id: string;
    title: string;
    body?: string;
    tag?: string;
    stage?: string;
  }[];
  posts?: {
    id: string;
    title: string;
    body?: string;
    tag?: string;
    votes?: number;
    comments?: number;
    createdAt?: string;
    author?: { name?: string };
  }[];
};

type Workspace = {
  id: string;
  name: string;
  slug: string;
  role?: string;
  stage?: string;
  domain?: string | null;
  logoUrl?: string | null;
  createdAt?: string;
};

type WaitlistRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  template?: string;
  publishedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  subscriberCount?: number;
  pendingCount?: number;
};

type MemberRow = {
  id: string;
  email: string;
  name?: string | null;
  status: string;
  position?: number;
  communityStatus?: string;
  createdAt?: string;
};

function requireApiKey(apiKey: string | null): string {
  if (!apiKey) {
    throw new Error(
      "This tool needs an MCP API key. Open Rocko → Account → MCP, generate a key, and connect with the generated URL.",
    );
  }
  return apiKey;
}

function apiKeyFromRequest(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  const bearer =
    typeof authorization === "string" && authorization.toLowerCase().startsWith("bearer ")
      ? authorization.slice(7).trim()
      : "";
  const headerKey = request.headers.get("x-api-key")?.trim() ?? "";
  const urlKey = new URL(request.url).searchParams.get("key")?.trim() ?? "";
  return bearer || headerKey || urlKey || null;
}

function origin(value: string | undefined, fallback: string): string {
  return (value?.trim() || fallback).replace(/\/+$/, "");
}

function apiUrl(env: Env, path: string): string {
  return `${origin(env.WAITIMO_API_ORIGIN, DEFAULT_API_ORIGIN)}${path}`;
}

function siteUrl(env: Env, path: string): string {
  return `${origin(env.WAITIMO_SITE_ORIGIN, DEFAULT_SITE_ORIGIN)}${path}`;
}

function clampLimit(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(value as number)));
}

async function fetchJson<T>(
  url: string,
  apiKey?: string | null,
  init?: RequestInit,
): Promise<T> {
  const headers: Record<string, string> = {
    accept: "application/json",
    "user-agent": "RockoMCP/1.0 (+https://askrocko.com)",
  };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  if (init?.body) headers["content-type"] = "application/json";
  const response = await fetch(url, { ...init, headers: { ...headers, ...init?.headers } });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Rocko request failed (${response.status}) for ${url}: ${body.slice(0, 300)}`,
    );
  }
  return (await response.json()) as T;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: {
      accept: "text/plain, text/markdown;q=0.9, */*;q=0.8",
      "user-agent": "RockoMCP/1.0 (+https://askrocko.com)",
    },
  });
  if (!response.ok) {
    throw new Error(`Rocko request failed (${response.status}) for ${url}`);
  }
  return response.text();
}

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

function json(value: unknown) {
  return text(JSON.stringify(value, null, 2));
}

function launchSummary(launch: Launch, siteOrigin: string) {
  return {
    id: launch.id,
    title: launch.title,
    description: launch.description,
    workspace: launch.workspaceName,
    workspaceSlug: launch.workspaceSlug,
    waitlist: launch.waitlistName,
    waitlistSlug: launch.waitlistSlug,
    joined: launch.joined,
    usersNeeded: launch.usersNeeded,
    votes: launch.votes,
    comments: launch.comments,
    createdAt: launch.createdAt,
    url: `${siteOrigin}/stack/${launch.id}`,
  };
}

function sameUtcDay(value: string): boolean {
  const date = new Date(value);
  const now = new Date();
  return (
    date.getUTCFullYear() === now.getUTCFullYear() &&
    date.getUTCMonth() === now.getUTCMonth() &&
    date.getUTCDate() === now.getUTCDate()
  );
}

function velocity(launch: Launch): number {
  const ageHours = Math.max(1, (Date.now() - new Date(launch.createdAt).getTime()) / 3_600_000);
  return (launch.votes + launch.joined) / ageHours;
}

function waitlistSummary(payload: PublicWaitlist) {
  const brand = payload.config?.brand ?? {};
  const content = payload.config?.content ?? {};
  return {
    name: payload.name,
    workspaceSlug: payload.workspaceSlug,
    status: payload.status,
    template: payload.template,
    subscriberCount: payload.subscriberCount ?? 0,
    acceptingSignups: Boolean(payload.acceptingSignups),
    full: Boolean(payload.full),
    cap: payload.cap ?? null,
    productUrl: payload.productUrl ?? null,
    communitySlug: payload.communitySlug ?? null,
    url: workspaceSiteWaitlistUrl(payload.workspaceSlug, payload.slug),
    brand: {
      name: brand.name ?? null,
      logoUrl: brand.logoUrl ?? null,
      accent: brand.accent ?? null,
      theme: brand.theme ?? null,
    },
    content: {
      eyebrow: content.eyebrow ?? "",
      headline: content.headline ?? payload.name,
      subheadline: content.subheadline ?? "",
      ctaLabel: content.ctaLabel ?? "",
      note: content.note ?? "",
      heroImageUrl: content.heroImageUrl ?? null,
    },
    sections: (payload.config?.sections ?? []).map((section) => ({
      type: section.type ?? "text",
      heading: section.heading ?? "",
      body: section.body ?? "",
      imageUrl: section.imageUrl ?? null,
      itemCount: section.items?.length ?? 0,
    })),
  };
}

function communitySummary(payload: PublicCommunity, limit: number) {
  const community = payload.community ?? {};
  const posts = (payload.posts ?? []).slice(0, limit);
  return {
    name: community.name ?? "",
    slug: community.slug ?? "",
    workspaceSlug: payload.workspaceSlug ?? "",
    tagline: community.tagline ?? "",
    about: community.about ?? "",
    visibility: community.visibility ?? "public",
    launchedAt: community.launchedAt ?? null,
    url: community.slug
      ? workspaceSiteCommunityUrl(payload.workspaceSlug ?? "", community.slug)
      : null,
    stats: payload.stats ?? {},
    posts: posts.map((post) => ({
      id: post.id,
      title: post.title,
      body: post.body ?? "",
      tag: post.tag ?? "",
      votes: post.votes ?? 0,
      comments: post.comments ?? 0,
      author: post.author?.name ?? "",
      createdAt: post.createdAt ?? null,
    })),
    roadmap: (payload.roadmap ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      body: item.body ?? "",
      tag: item.tag ?? "",
      stage: item.stage ?? "",
    })),
    changelog: (payload.changelog ?? []).map((entry) => ({
      id: entry.id,
      date: entry.date,
      tag: entry.tag ?? "",
      title: entry.title,
      body: entry.body ?? "",
      points: entry.points ?? [],
    })),
  };
}

async function getLaunches(env: Env): Promise<Launch[]> {
  const feed = await fetchJson<{ launches?: Launch[] }>(apiUrl(env, "/api/featured"));
  return Array.isArray(feed.launches) ? feed.launches : [];
}

function createServer(env: Env, apiKey: string | null): McpServer {
  const server = new McpServer(
    {
      name: env.MCP_SERVER_NAME?.trim() || "waitimo",
      version: env.MCP_SERVER_VERSION?.trim() || "1.3.0",
    },
    {
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
      instructions: [
        "Rocko is the early-access platform for product launches.",
        "Use list_workspaces to find a workspace, create_workspace to start a new one, create_waitlist to draft a page, and set_waitlist_status to publish or pause it.",
        "Read get_stack, get_launch, get_waitlist and get_community for public examples.",
        "Create or change data only when the user asks. Closing or deleting a workspace or waitlist is not available here.",
      ].join(" "),
    },
  );

  server.registerTool(
    "get_stack",
    {
      title: "Get Stack launches",
      description:
        "Browse Stack: launches, waitlists, upvotes, join counts and links. Optionally search by product, workspace or waitlist name.",
      inputSchema: {
        query: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe("Optional text to match against launch title, description, workspace or waitlist."),
        view: z
          .enum(["today", "all", "best", "popular"])
          .optional()
          .describe(
            "Stack view: today (newest today), all (newest first), best (top 10 by upvotes), popular (fastest growing with room left).",
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .optional()
          .describe(`Maximum launches to return (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}).`),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, view, limit }) => {
      const term = query?.toLowerCase() ?? "";
      let launches = await getLaunches(env);
      if (term) {
        launches = launches.filter((launch) =>
          [launch.title, launch.description, launch.workspaceName, launch.waitlistName].some(
            (value) => value?.toLowerCase().includes(term),
          ),
        );
      }

      const selectedView = view ?? "all";
      if (selectedView === "today") {
        launches = launches.filter((launch) => sameUtcDay(launch.createdAt));
      }
      if (selectedView === "best") {
        launches.sort(
          (a, b) => b.votes - a.votes || b.joined - a.joined,
        );
        launches = launches.slice(0, 10);
      } else if (selectedView === "popular") {
        launches = launches
          .filter((launch) => launch.usersNeeded > 0 && launch.joined < launch.usersNeeded)
          .sort((a, b) => velocity(b) - velocity(a));
      } else {
        launches.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        );
      }

      const rows = launches.slice(0, clampLimit(limit)).map((launch) =>
        launchSummary(launch, origin(env.WAITIMO_SITE_ORIGIN, DEFAULT_SITE_ORIGIN)),
      );
      return json({ view: selectedView, count: rows.length, launches: rows });
    },
  );

  server.registerTool(
    "get_launch",
    {
      title: "Get a launch",
      description:
        "Get one Stack launch by id, or look up a public waitlist by workspace and waitlist slug.",
      inputSchema: {
        id: z.string().trim().optional().describe("Stack launch id."),
        workspaceSlug: z.string().trim().optional().describe("Workspace slug."),
        waitlistSlug: z.string().trim().optional().describe("Waitlist slug."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ id, workspaceSlug, waitlistSlug }) => {
      if (id) {
        const launch = (await getLaunches(env)).find((entry) => entry.id === id);
        if (!launch) {
          return text(`No Stack launch found with id ${id}.`);
        }
        return json({
          ...launchSummary(launch, origin(env.WAITIMO_SITE_ORIGIN, DEFAULT_SITE_ORIGIN)),
          imageUrls: launch.imageUrls ?? [],
          workspaceLogoUrl: launch.workspaceLogoUrl ?? null,
        });
      }

      if (!workspaceSlug || !waitlistSlug) {
        return text("Provide a launch id, or both workspaceSlug and waitlistSlug.");
      }

      const payload = await fetchJson<PublicWaitlist>(
        apiUrl(
          env,
          `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/waitlists/${encodeURIComponent(waitlistSlug)}`,
        ),
      );
      return json(waitlistSummary(payload));
    },
  );

  server.registerTool(
    "get_waitlist",
    {
      title: "Get a public waitlist",
      description:
        "Get a public Rocko waitlist: brand, headline, sections, subscriber count, signup state and canonical URL.",
      inputSchema: {
        workspaceSlug: z.string().trim().min(1).describe("Workspace slug."),
        waitlistSlug: z.string().trim().min(1).describe("Waitlist slug."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ workspaceSlug, waitlistSlug }) => {
      const payload = await fetchJson<PublicWaitlist>(
        apiUrl(
          env,
          `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/waitlists/${encodeURIComponent(waitlistSlug)}`,
        ),
      );
      return json(waitlistSummary(payload));
    },
  );

  server.registerTool(
    "get_community",
    {
      title: "Get a public community",
      description:
        "Get a public Rocko community board: stats, recent posts, roadmap and changelog entries.",
      inputSchema: {
        slug: z.string().trim().min(1).describe("Community slug."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum posts to return (default 10, max 50)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ slug, limit }) => {
      const payload = await fetchJson<PublicCommunity>(
        apiUrl(env, `/api/communities/${encodeURIComponent(slug)}`),
      );
      return json(communitySummary(payload, Math.min(50, clampLimit(limit ?? 10))));
    },
  );

  server.registerTool(
    "search_waitimo_docs",
    {
      title: "Search Rocko docs",
      description:
        "Search Rocko's documentation and public marketing content for a keyword or phrase.",
      inputSchema: {
        query: z.string().trim().min(2).max(160).describe("Text to search for."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .optional()
          .describe("Maximum snippets to return (default 8, max 20)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, limit }) => {
      const textBody = await fetchText(siteUrl(env, "/llms-full.txt"));
      const lines = textBody.split("\n");
      const needle = query.toLowerCase();
      const max = Math.min(20, clampLimit(limit ?? 8));
      const snippets: string[] = [];

      for (let index = 0; index < lines.length && snippets.length < max; index += 1) {
        if (!lines[index].toLowerCase().includes(needle)) continue;
        const start = Math.max(0, index - 2);
        const end = Math.min(lines.length, index + 3);
        snippets.push(lines.slice(start, end).join("\n").trim());
        index = end;
      }

      if (snippets.length === 0) {
        return text(`No Rocko docs matched "${query}".`);
      }
      return json({ query, count: snippets.length, snippets });
    },
  );

  server.registerTool(
    "get_waitimo_page",
    {
      title: "Get a Rocko page as Markdown",
      description:
        "Read a Rocko marketing or documentation page as Markdown. Supported paths: /, /about, /features, /pricing, /docs, /changelog, /ai, /contact.",
      inputSchema: {
        path: z
          .enum(["/", "/about", "/features", "/pricing", "/docs", "/changelog", "/ai", "/contact"])
          .describe("Page path."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ path }) => {
      const file = path === "/" ? "/index.md" : `${path}.md`;
      const markdown = await fetchText(siteUrl(env, file));
      return text(markdown);
    },
  );

  server.registerTool(
    "get_waitimo_facts",
    {
      title: "Get Rocko facts",
      description:
        "Get Rocko's machine-readable fact sheet: product summary, plans, features, pages and citation guidance.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      const facts = await fetchJson<unknown>(siteUrl(env, "/agent.json"));
      return json(facts);
    },
  );

  server.registerTool(
    "create_workspace",
    {
      title: "Create a workspace",
      description:
        "Create a Rocko workspace with a name and optional domain, tagline, description, brand colour and logo. Returns the workspace id to pass to create_waitlist. Requires a Rocko connection with write access.",
      inputSchema: {
        name: z.string().trim().min(2).max(80).describe("Workspace name."),
        domain: z
          .string()
          .trim()
          .max(300)
          .optional()
          .describe("Optional product domain, e.g. acme.com."),
        tagline: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe("Optional one-line tagline."),
        description: z
          .string()
          .trim()
          .max(600)
          .optional()
          .describe("Optional longer workspace description."),
        brandColor: z
          .string()
          .trim()
          .max(20)
          .optional()
          .describe("Optional hex brand colour, e.g. #2E933C."),
        logoUrl: z
          .string()
          .trim()
          .max(1000)
          .optional()
          .describe("Optional public https logo URL."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ name, domain, tagline, description, brandColor, logoUrl }) => {
      const key = requireApiKey(apiKey);
      const created = await fetchJson<
        Workspace & {
          tagline?: string | null;
          description?: string | null;
          brandColor?: string | null;
        }
      >(apiUrl(env, "/api/projects"), key, {
        method: "POST",
        body: JSON.stringify({ name, domain, tagline, description, brandColor, logoUrl }),
      });
      return json({
        created: true,
        id: created.id,
        name: created.name,
        slug: created.slug,
        role: created.role ?? "owner",
        domain: created.domain ?? null,
        tagline: created.tagline ?? null,
        description: created.description ?? null,
        brandColor: created.brandColor ?? null,
        siteUrl: workspaceSiteOrigin(created.slug),
        next: "Create the first waitlist with create_waitlist using this workspace id.",
      });
    },
  );

  server.registerTool(
    "list_workspaces",
    {
      title: "List my workspaces",
      description:
        "List the Rocko workspaces this connection can access. Requires a Rocko OAuth connection or MCP API key.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      const key = requireApiKey(apiKey);
      const projects = await fetchJson<Workspace[]>(apiUrl(env, "/api/projects"), key);
      return json({
        count: projects.length,
        workspaces: projects.map((project) => ({
          id: project.id,
          name: project.name,
          slug: project.slug,
          role: project.role ?? null,
          stage: project.stage ?? null,
          domain: project.domain ?? null,
          logoUrl: project.logoUrl ?? null,
        })),
      });
    },
  );

  server.registerTool(
    "list_waitlists",
    {
      title: "List workspace waitlists",
      description:
        "List every waitlist in one of your Rocko workspaces, including status and subscriber counts. Requires a Rocko OAuth connection or MCP API key.",
      inputSchema: {
        projectId: z.string().uuid().describe("Workspace id from list_workspaces."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ projectId }) => {
      const key = requireApiKey(apiKey);
      const rows = await fetchJson<WaitlistRow[]>(
        apiUrl(env, `/api/waitlists?projectId=${encodeURIComponent(projectId)}`),
        key,
      );
      return json({
        count: rows.length,
        waitlists: rows.map((row) => ({
          id: row.id,
          name: row.name,
          slug: row.slug,
          status: row.status,
          template: row.template ?? null,
          subscriberCount: row.subscriberCount ?? 0,
          pendingCount: row.pendingCount ?? 0,
          publishedAt: row.publishedAt ?? null,
          createdAt: row.createdAt ?? null,
          updatedAt: row.updatedAt ?? null,
        })),
      });
    },
  );

  server.registerTool(
    "create_waitlist",
    {
      title: "Create a waitlist",
      description:
        "Create a draft waitlist in a workspace with a name, optional hero copy, content sections and signup form fields. Use set_waitlist_status to publish it. Requires a Rocko OAuth connection or MCP API key with write access.",
      inputSchema: {
        projectId: z.string().uuid().describe("Workspace id from list_workspaces."),
        name: z.string().trim().min(2).max(60).describe("Waitlist name."),
        template: z
          .enum(["round", "launch"])
          .optional()
          .describe("Page template: round (classic card) or launch (split layout)."),
        content: z
          .object({
            eyebrow: z.string().max(60).optional().describe("Small label above the headline."),
            headline: z.string().max(140).optional().describe("Main headline."),
            subheadline: z.string().max(400).optional().describe("Supporting copy."),
            ctaLabel: z.string().max(40).optional().describe("Signup button label."),
            note: z.string().max(200).optional().describe("Small note below the form."),
          })
          .optional()
          .describe("Optional hero copy."),
        sections: z
          .array(
            z.object({
              type: z
                .enum([
                  "text",
                  "features",
                  "faq",
                  "quote",
                  "steps",
                  "stats",
                  "testimonials",
                  "image",
                  "cta",
                  "footer",
                ])
                .optional()
                .describe("Section layout."),
              heading: z.string().max(90).optional().describe("Section heading."),
              body: z.string().max(600).optional().describe("Section body copy."),
              items: z
                .array(
                  z.object({
                    title: z.string().trim().max(90).describe("Item title."),
                    body: z.string().max(400).optional().describe("Item body."),
                    role: z.string().max(80).optional().describe("Optional role or label."),
                  }),
                )
                .max(8)
                .optional()
                .describe("Items for list-style sections."),
            }),
          )
          .max(10)
          .optional()
          .describe("Content sections shown below the hero."),
        fields: z
          .array(
            z.object({
              key: z
                .string()
                .trim()
                .min(1)
                .max(40)
                .regex(/^[a-z][a-z0-9_]*$/)
                .describe("Field variable, e.g. name or company."),
              label: z.string().trim().min(1).max(60).describe("Field label."),
              type: z
                .enum(["text", "email", "url", "select", "longtext"])
                .optional()
                .describe("Input type."),
              required: z.boolean().optional().describe("Whether the field is required."),
              placeholder: z.string().max(120).optional().describe("Placeholder text."),
              options: z
                .array(z.string().trim().min(1).max(60))
                .max(12)
                .optional()
                .describe("Choices for a select field."),
            }),
          )
          .min(1)
          .max(8)
          .optional()
          .describe("Signup form fields. A required email field is added if omitted."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ projectId, name, template, content, sections, fields }) => {
      const key = requireApiKey(apiKey);
      const created = await fetchJson<WaitlistRow & { projectId?: string }>(
        apiUrl(env, "/api/waitlists"),
        key,
        {
          method: "POST",
          body: JSON.stringify({ projectId, name, template, content, sections, fields }),
        },
      );
      const projects = await fetchJson<Workspace[]>(apiUrl(env, "/api/projects"), key);
      const workspace = projects.find((project) => project.id === created.projectId);
      return json({
        created: true,
        id: created.id,
        name: created.name,
        slug: created.slug,
        status: created.status,
        url: workspace
          ? workspaceSiteWaitlistUrl(workspace.slug, created.slug)
          : null,
        next: "Publish with set_waitlist_status when the page is ready.",
      });
    },
  );

  server.registerTool(
    "set_waitlist_status",
    {
      title: "Publish or pause a waitlist",
      description:
        "Move a waitlist between draft, published and paused. Publishing makes the page live and accepts signups; pausing stops new signups. Closing is permanent and is not available through the connector. Requires a Rocko OAuth connection or MCP API key with write access.",
      inputSchema: {
        waitlistId: z
          .string()
          .uuid()
          .describe("Waitlist id from list_waitlists or create_waitlist."),
        status: z
          .enum(["draft", "published", "paused"])
          .describe("Target status. Closed is not permitted."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ waitlistId, status }) => {
      const key = requireApiKey(apiKey);
      const updated = await fetchJson<WaitlistRow>(
        apiUrl(env, `/api/waitlists/${encodeURIComponent(waitlistId)}/status`),
        key,
        { method: "PATCH", body: JSON.stringify({ status }) },
      );
      return json({
        updated: true,
        id: updated.id,
        name: updated.name,
        slug: updated.slug,
        status: updated.status,
        acceptingSignups: updated.status === "published",
      });
    },
  );

  server.registerTool(
    "get_workspace_stats",
    {
      title: "Get workspace stats",
      description:
        "Get waitlist and subscriber totals, the last seven days of signups, and recent members for a workspace. Requires a Rocko OAuth connection or MCP API key.",
      inputSchema: {
        projectId: z.string().uuid().describe("Workspace id from list_workspaces."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ projectId }) => {
      const key = requireApiKey(apiKey);
      const stats = await fetchJson<unknown>(
        apiUrl(env, `/api/projects/waitlist-stats?projectId=${encodeURIComponent(projectId)}`),
        key,
      );
      return json(stats);
    },
  );

  server.registerTool(
    "list_waitlist_members",
    {
      title: "List waitlist members",
      description:
        "List members on one waitlist, with email, name, status, position and community status. Requires a Rocko OAuth connection or MCP API key. Contains personal data.",
      inputSchema: {
        waitlistId: z.string().uuid().describe("Waitlist id from list_waitlists."),
        page: z.number().int().min(1).optional().describe("Page number (default 1)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Members per page (default 20, max 50)."),
        status: z
          .enum(["pending", "confirmed", "unsubscribed"])
          .optional()
          .describe("Filter by waitlist status."),
        q: z.string().trim().max(120).optional().describe("Search email or name."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ waitlistId, page, limit, status, q }) => {
      const key = requireApiKey(apiKey);
      const params = new URLSearchParams({
        page: String(page ?? 1),
        limit: String(limit ?? 20),
      });
      if (status) params.set("status", status);
      if (q) params.set("q", q);
      const data = await fetchJson<{
        rows?: MemberRow[];
        total?: number;
        page?: number;
        limit?: number;
        hasMore?: boolean;
      }>(
        apiUrl(
          env,
          `/api/waitlists/${encodeURIComponent(waitlistId)}/subscribers?${params.toString()}`,
        ),
        key,
      );
      return json({
        total: data.total ?? 0,
        page: data.page ?? 1,
        limit: data.limit ?? 20,
        hasMore: Boolean(data.hasMore),
        members: (data.rows ?? []).map((row) => ({
          id: row.id,
          email: row.email,
          name: row.name ?? null,
          status: row.status,
          position: row.position ?? null,
          communityStatus: row.communityStatus ?? null,
          createdAt: row.createdAt ?? null,
        })),
      });
    },
  );

  server.registerTool(
    "list_stack_choices",
    {
      title: "List my Stack choices",
      description:
        "List your workspaces and waitlists that can be published to Stack, including live launch state, plan limits and images. Requires a Rocko OAuth connection or MCP API key.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      const key = requireApiKey(apiKey);
      const data = await fetchJson<unknown>(apiUrl(env, "/api/featured/choices"), key);
      return json(data);
    },
  );

  server.registerTool(
    "create_launch",
    {
      title: "Create a Stack launch",
      description:
        "Publish a launch card for one of your published waitlists. Requires a Rocko OAuth connection or MCP API key. Use usersNeeded 0 for no audience limit.",
      inputSchema: {
        projectId: z.string().uuid().describe("Workspace id from list_workspaces."),
        waitlistId: z
          .string()
          .uuid()
          .describe("Published waitlist id from list_stack_choices."),
        title: z.string().trim().min(1).max(80).describe("Launch title."),
        description: z.string().trim().max(400).optional().describe("Launch description."),
        usersNeeded: z
          .number()
          .int()
          .min(0)
          .max(1_000_000)
          .describe("Target audience size. Use 0 for no limit."),
        imageUrls: z
          .array(z.string().trim().min(1).max(2048))
          .max(4)
          .optional()
          .describe("Up to four public image URLs, first one is the cover."),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ projectId, waitlistId, title, description, usersNeeded, imageUrls }) => {
      const key = requireApiKey(apiKey);
      const data = await fetchJson<{ launch?: unknown }>(
        apiUrl(env, "/api/featured/launches"),
        key,
        {
          method: "POST",
          body: JSON.stringify({
            projectId,
            waitlistId,
            title,
            description: description ?? "",
            usersNeeded,
            imageUrls: imageUrls ?? [],
          }),
        },
      );
      return json({
        created: true,
        url: `${origin(env.WAITIMO_SITE_ORIGIN, DEFAULT_SITE_ORIGIN)}/stack/${
          (data.launch as { id?: string } | undefined)?.id ?? ""
        }`,
        launch: data.launch ?? null,
      });
    },
  );

  server.registerTool(
    "update_launch",
    {
      title: "Update a Stack launch",
      description:
        "Update the title, description, audience target and images of an existing Stack launch. Requires a Rocko OAuth connection or MCP API key.",
      inputSchema: {
        projectId: z.string().uuid().describe("Workspace id from list_workspaces."),
        waitlistId: z.string().uuid().describe("Waitlist id of the launch to update."),
        title: z.string().trim().min(1).max(80).describe("Launch title."),
        description: z.string().trim().max(400).optional().describe("Launch description."),
        usersNeeded: z
          .number()
          .int()
          .min(0)
          .max(1_000_000)
          .describe("Target audience size. Use 0 for no limit."),
        imageUrls: z
          .array(z.string().trim().min(1).max(2048))
          .max(4)
          .optional()
          .describe("Up to four public image URLs, first one is the cover."),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ projectId, waitlistId, title, description, usersNeeded, imageUrls }) => {
      const key = requireApiKey(apiKey);
      const data = await fetchJson<{ launch?: unknown }>(
        apiUrl(env, `/api/featured/mine/${encodeURIComponent(waitlistId)}`),
        key,
        {
          method: "PUT",
          body: JSON.stringify({
            projectId,
            title,
            description: description ?? "",
            usersNeeded,
            imageUrls: imageUrls ?? [],
          }),
        },
      );
      return json({ updated: true, launch: data.launch ?? null });
    },
  );

  server.registerTool(
    "delete_launch",
    {
      title: "Remove a Stack launch",
      description:
        "Remove a launch from Stack. The waitlist and its members are not deleted. Requires a Rocko OAuth connection or MCP API key.",
      inputSchema: {
        projectId: z.string().uuid().describe("Workspace id from list_workspaces."),
        waitlistId: z.string().uuid().describe("Waitlist id of the launch to remove."),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ projectId, waitlistId }) => {
      const key = requireApiKey(apiKey);
      await fetchJson<unknown>(
        apiUrl(
          env,
          `/api/featured/mine/${encodeURIComponent(waitlistId)}?projectId=${encodeURIComponent(projectId)}`,
        ),
        key,
        { method: "DELETE" },
      );
      return json({ removed: true, waitlistId });
    },
  );

  server.registerResource(
    "waitimo-facts",
    "waitimo://facts",
    {
      title: "Rocko facts",
      description: "Machine-readable Rocko product, pricing and citation facts.",
      mimeType: "application/json",
    },
    async () => ({
      contents: [
        {
          uri: "waitimo://facts",
          mimeType: "application/json",
          text: await fetchText(siteUrl(env, "/agent.json")),
        },
      ],
    }),
  );

  server.registerResource(
    "waitimo-llms",
    "waitimo://llms",
    {
      title: "Rocko llms.txt",
      description: "The concise Rocko guide for AI assistants.",
      mimeType: "text/plain",
    },
    async () => ({
      contents: [
        {
          uri: "waitimo://llms",
          mimeType: "text/plain",
          text: await fetchText(siteUrl(env, "/llms.txt")),
        },
      ],
    }),
  );

  server.registerResource(
    "waitimo-stack",
    "waitimo://stack",
    {
      title: "Stack",
      description: "The current Stack feed as JSON.",
      mimeType: "application/json",
    },
    async () => ({
      contents: [
        {
          uri: "waitimo://stack",
          mimeType: "application/json",
          text: JSON.stringify(await getLaunches(env), null, 2),
        },
      ],
    }),
  );

  server.registerPrompt(
    "plan_launch",
    {
      title: "Plan a Rocko launch",
      description: "Create a launch plan using Rocko's waitlist, referral and community features.",
      argsSchema: {
        product: z.string().trim().min(1).describe("What are you launching?"),
        audience: z.string().trim().optional().describe("Who is it for?"),
        goal: z.string().trim().optional().describe("What does success look like?"),
      },
    },
    ({ product, audience, goal }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Plan a Rocko launch for: ${product}.`,
              audience ? `Target audience: ${audience}.` : "",
              goal ? `Goal: ${goal}.` : "",
              "Use the Rocko tools to check Stack examples and read the docs.",
              "Return a concise launch plan covering waitlist setup, referral rewards, confirmation email, community, launch-day checklist and success metrics.",
            ]
              .filter(Boolean)
              .join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "write_waitlist_copy",
    {
      title: "Write waitlist copy",
      description: "Draft a waitlist headline, subheadline, CTA and confirmation note.",
      argsSchema: {
        product: z.string().trim().min(1).describe("What are you launching?"),
        audience: z.string().trim().optional().describe("Who is it for?"),
        tone: z.string().trim().optional().describe("Tone of voice, e.g. calm, bold, technical."),
      },
    },
    ({ product, audience, tone }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Write waitlist copy for ${product}.`,
              audience ? `Audience: ${audience}.` : "",
              tone ? `Tone: ${tone}.` : "",
              "Use the Rocko tools to review the docs and a few Stack examples.",
              "Return: eyebrow, headline, subheadline, CTA label, short note, and a confirmation message.",
            ]
              .filter(Boolean)
              .join("\n"),
          },
        },
      ],
    }),
  );

  return server;
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS_HEADERS },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (
      url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return jsonResponse({
        resource: url.origin,
        authorization_servers: [origin(env.WAITIMO_SITE_ORIGIN, DEFAULT_SITE_ORIGIN)],
        scopes_supported: ["read", "write"],
        bearer_methods_supported: ["header"],
        resource_name: "Rocko MCP",
        resource_documentation: siteUrl(env, "/docs#mcp"),
      });
    }

    if (url.pathname === "/" || url.pathname === "/health") {
      return jsonResponse({
        status: "ok",
        service: env.MCP_SERVER_NAME?.trim() || "waitimo-mcp",
        endpoint: "/mcp",
        transport: "streamable-http",
      });
    }

    if (url.pathname !== "/mcp") {
      return jsonResponse({ error: "Not found. Use /mcp for the MCP endpoint." }, 404);
    }

    try {
      const apiKey = apiKeyFromRequest(request);
      let mcpRequest = request;
      if (url.searchParams.has("key")) {
        const cleanUrl = new URL(request.url);
        cleanUrl.searchParams.delete("key");
        mcpRequest = new Request(cleanUrl.toString(), request);
      }
      const server = createServer(env, apiKey);
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      const response = await transport.handleRequest(mcpRequest);
      return withCors(response);
    } catch (error) {
      console.error("[waitimo-mcp] request failed:", error);
      return jsonResponse({ error: "Internal server error" }, 500);
    }
  },
};
