import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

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

const fileEnv = {
  ...readEnvFile(".env"),
  ...readEnvFile(".env.local"),
};

const token =
  process.env.VITE_POSTHOG_PROJECT_TOKEN ||
  process.env.POSTHOG_PROJECT_TOKEN ||
  fileEnv.VITE_POSTHOG_PROJECT_TOKEN ||
  fileEnv.POSTHOG_PROJECT_TOKEN;

if (!token) {
  console.error(
    "Missing VITE_POSTHOG_PROJECT_TOKEN. Add it to .env.local or export it, then rerun `npm run posthog:test`.",
  );
  process.exit(1);
}

const host = (
  process.env.VITE_POSTHOG_HOST ||
  fileEnv.VITE_POSTHOG_HOST ||
  "https://us.i.posthog.com"
).replace(/\/+$/, "");

const distinctId = `waitimo-setup-test-${randomUUID()}`;

const response = await fetch(`${host}/capture/`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    api_key: token,
    event: "waitimo_posthog_setup_test",
    distinct_id: distinctId,
    properties: {
      source: "scripts/test-posthog.mjs",
      $lib: "waitimo-test",
    },
    timestamp: new Date().toISOString(),
  }),
});

const body = await response.text();
console.log(`PostHog capture: HTTP ${response.status} ${body}`.trim());
console.log(`distinct_id: ${distinctId}`);

if (!response.ok) process.exit(1);
