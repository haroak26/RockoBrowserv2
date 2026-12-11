import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import {
  drizzle as drizzleNode,
  type NodePgDatabase,
} from "drizzle-orm/node-postgres";
import { Pool as NeonPool, neonConfig } from "@neondatabase/serverless";
import { Pool as PgPool } from "pg";
import { WebSocket } from "ws";
import * as schema from "@shared/schema";
import { installSlowQueryLogging } from "./lib/observability";

neonConfig.webSocketConstructor = WebSocket;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

function normalizeConnectionString(url: string): string {
  const withSsl = url.replace(
    /sslmode=(prefer|require|verify-ca)/gi,
    "sslmode=verify-full",
  );
  // Neon's pooled endpoint (-pooler) forces an empty search_path on every
  // client, so unqualified table names — everything Drizzle generates — fail
  // with "relation ... does not exist" (see migrations/0028). A long-running
  // server doesn't need the transaction pooler, so connect directly and let
  // the role's search_path apply.
  try {
    const parsed = new URL(withSsl);
    if (parsed.hostname.includes("-pooler")) {
      parsed.hostname = parsed.hostname.replace("-pooler", "");
    }
    return parsed.toString();
  } catch {
    return withSsl;
  }
}

const connectionString = normalizeConnectionString(process.env.DATABASE_URL);

/**
 * Neon's serverless pool speaks its own WebSocket protocol, which a local
 * Postgres (CI, a developer machine) does not serve. Use the standard pg pool
 * for any non-Neon host so the same routes and tests work against both.
 */
const usesNeon = (() => {
  try {
    return new URL(connectionString).hostname.toLowerCase().includes("neon.tech");
  } catch {
    return false;
  }
})();

const statementTimeoutMs = Math.max(1_000, Number(process.env.STATEMENT_TIMEOUT_MS ?? 15_000));
const sessionStatementTimeoutMs = Math.max(
  1_000,
  Number(process.env.SESSION_STATEMENT_TIMEOUT_MS ?? 10_000),
);

export const pool = usesNeon
  ? new NeonPool({
      connectionString,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      options: `-c statement_timeout=${statementTimeoutMs}`,
    })
  : new PgPool({
      connectionString,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      options: `-c statement_timeout=${statementTimeoutMs}`,
    });

/**
 * Session reads and writes must never starve application queries. The session
 * store gets its own small pool instead of competing with API traffic.
 */
export const sessionPool = usesNeon
  ? new NeonPool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      options: `-c statement_timeout=${sessionStatementTimeoutMs}`,
    })
  : new PgPool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      options: `-c statement_timeout=${sessionStatementTimeoutMs}`,
    });

installSlowQueryLogging(pool);

export const db = (
  usesNeon
    ? drizzleNeon(pool as NeonPool, { schema })
    : drizzleNode(pool as PgPool, { schema })
) as unknown as NodePgDatabase<typeof schema>;
