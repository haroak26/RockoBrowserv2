import type { Express, Request, Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";

/*
 * Public system status for the footer status pill.
 *
 * Core components are checked for real: the database is pinged on each
 * refresh, and email reports degraded when no provider is configured.
 */

type ComponentStatus = "operational" | "degraded" | "down";

interface SystemComponent {
  id: string;
  name: string;
  status: ComponentStatus;
  latency: number | null;
  description: string;
}

interface SystemStatusPayload {
  overall: ComponentStatus;
  components: SystemComponent[];
  checkedAt: string;
}

/** The status page polls every 60s from every visitor — cache to spare the DB. */
const CACHE_TTL_MS = 15_000;

let cache: { payload: SystemStatusPayload; expiresAt: number } | null = null;

async function pingDatabase(): Promise<{ ok: boolean; latency: number | null }> {
  const start = performance.now();
  try {
    await db.execute(sql`SELECT 1`);
    return { ok: true, latency: Math.max(1, Math.round(performance.now() - start)) };
  } catch (error) {
    console.error("[status] database check failed:", error);
    return { ok: false, latency: null };
  }
}

function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

async function collectStatus(): Promise<SystemStatusPayload> {
  const database = await pingDatabase();
  const email = emailConfigured();

  const components: SystemComponent[] = [
    {
      id: "web-app",
      name: "Web App",
      status: "operational",
      latency: null,
      description: "The dashboard and marketing site you are reading this on.",
    },
    {
      id: "api",
      name: "API",
      status: "operational",
      latency: null,
      description: "Serves requests for accounts, projects, and waitlists.",
    },
    {
      id: "database",
      name: "Cloud",
      status: database.ok ? "operational" : "down",
      latency: database.latency,
      description: "Stores accounts, projects, and waitlists.",
    },
    {
      id: "email",
      name: "Email Delivery",
      status: email ? "operational" : "degraded",
      latency: null,
      description: email
        ? "Sends verification, invite, and notification email."
        : "No email provider is configured, so messages are logged instead of sent.",
    },
  ];

  const overall: ComponentStatus = components.some((c) => c.status === "down")
    ? "down"
    : components.some((c) => c.status === "degraded")
      ? "degraded"
      : "operational";

  return { overall, components, checkedAt: new Date().toISOString() };
}

export function registerStatusRoutes(app: Express): void {
  app.get("/api/system/status", async (_req: Request, res: Response) => {
    try {
      if (!cache || cache.expiresAt <= Date.now()) {
        cache = { payload: await collectStatus(), expiresAt: Date.now() + CACHE_TTL_MS };
      }
      return res.json(cache.payload);
    } catch (error) {
      console.error("[status] failed to collect system status:", error);
      return res.status(500).json({ message: "Failed to load system status" });
    }
  });
}
