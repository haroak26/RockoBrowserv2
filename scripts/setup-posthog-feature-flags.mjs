import { readFileSync } from "node:fs";

const FLAGS = [
  { key: "create_workspace", name: "Create workspace" },
  { key: "edit_workspace", name: "Edit workspace" },
  { key: "delete_workspace", name: "Delete workspace" },
  { key: "create_waitlist", name: "Create waitlist" },
  { key: "rename_waitlist", name: "Rename waitlist" },
  { key: "publish_waitlist", name: "Publish waitlist" },
  { key: "delete_waitlist", name: "Delete waitlist" },
  { key: "create_board", name: "Create board" },
  { key: "rename_board", name: "Rename board" },
  { key: "publish_board", name: "Publish board" },
  { key: "delete_board", name: "Delete board" },
  { key: "create_stack", name: "Create stack" },
  { key: "edit_stack", name: "Edit stack" },
  { key: "delete_stack", name: "Delete stack" },
  {
    key: "set_custom_colour_waitlist",
    name: "Set custom colour (waitlist)",
  },
];

function readEnvFile(path) {
  try {
    return Object.fromEntries(
      readFileSync(path, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#") && line.includes("="))
        .map((line) => {
          const index = line.indexOf("=");
          return [
            line.slice(0, index).trim(),
            line
              .slice(index + 1)
              .trim()
              .replace(/^["']|["']$/g, ""),
          ];
        }),
    );
  } catch {
    return {};
  }
}

const fileEnv = { ...readEnvFile(".env"), ...readEnvFile(".env.local") };
const apiKey =
  process.env.POSTHOG_PERSONAL_API_KEY || fileEnv.POSTHOG_PERSONAL_API_KEY;
if (!apiKey) {
  console.error(
    "Missing POSTHOG_PERSONAL_API_KEY. Export it or add it to .env.local, then rerun `npm run posthog:flags`.",
  );
  process.exit(1);
}

const appHost = (
  process.env.POSTHOG_APP_HOST ||
  fileEnv.POSTHOG_APP_HOST ||
  "https://us.posthog.com"
).replace(/\/+$/, "");
const projectToken =
  process.env.VITE_POSTHOG_PROJECT_TOKEN ||
  fileEnv.VITE_POSTHOG_PROJECT_TOKEN ||
  "";

async function api(path, init = {}) {
  const response = await fetch(`${appHost}/api${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${path} -> ${response.status} ${body}`);
  }
  return body ? JSON.parse(body) : null;
}

async function resolveProjectId() {
  const explicit =
    process.env.POSTHOG_PROJECT_ID || fileEnv.POSTHOG_PROJECT_ID;
  if (explicit) return Number(explicit);

  const projects = await api("/projects/");
  const results = projects.results ?? projects;
  const match = results.find((project) => project.api_token === projectToken);
  if (!match) {
    throw new Error(
      "Could not match a project to VITE_POSTHOG_PROJECT_TOKEN. Set POSTHOG_PROJECT_ID explicitly.",
    );
  }
  return match.id;
}

const projectId = await resolveProjectId();
const existing = await api(`/projects/${projectId}/feature_flags/?limit=200`);
const byKey = new Map((existing.results ?? []).map((flag) => [flag.key, flag]));

let created = 0;
let updated = 0;

for (const flag of FLAGS) {
  const current = byKey.get(flag.key);
  if (!current) {
    await api(`/projects/${projectId}/feature_flags/`, {
      method: "POST",
      body: JSON.stringify({
        name: flag.name,
        key: flag.key,
        active: true,
        filters: {
          groups: [
            {
              properties: [],
              rollout_percentage: 100,
              variant: null,
              aggregation_group_type_index: null,
            },
          ],
          payloads: {},
          multivariate: null,
        },
      }),
    });
    created += 1;
    console.log(`created ${flag.key}`);
    continue;
  }

  const groups = current.filters?.groups ?? [];
  const fullyReleased =
    groups.length > 0 &&
    groups.every((group) => group.rollout_percentage === 100);
  if (!current.active || !fullyReleased) {
    await api(`/projects/${projectId}/feature_flags/${current.id}/`, {
      method: "PATCH",
      body: JSON.stringify({
        active: true,
        filters: {
          ...current.filters,
          groups: groups.map((group) => ({ ...group, rollout_percentage: 100 })),
        },
      }),
    });
    updated += 1;
    console.log(`enabled ${flag.key} at 100%`);
  }
}

console.log(
  `\nPostHog project ${projectId}: ${created} created, ${updated} enabled, ${FLAGS.length} total.`,
);
