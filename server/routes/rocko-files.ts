import type { Express, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { User } from "@shared/schema";
import { rockbotConfig } from "../../rockbot/config";
import { RockoSandbox } from "../../rockbot/sandbox/remote_backend";
import { readSandboxBytes } from "../lib/sandbox";
import { requireAuth } from "./helpers";

const MAX_PREVIEW_BYTES = 1_500_000;

const fileLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

const pathSchema = z.object({
  path: z.string().trim().min(1).max(600),
});

const saveSchema = pathSchema.extend({
  content: z.string().max(MAX_PREVIEW_BYTES),
});

const downloadSchema = pathSchema.extend({
  sandbox: z.string().trim().max(128).optional(),
});

const TEXT_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".csv",
  ".json",
  ".html",
  ".css",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".py",
  ".rb",
  ".go",
  ".rs",
  ".java",
  ".c",
  ".h",
  ".cpp",
  ".sh",
  ".yml",
  ".yaml",
  ".toml",
  ".xml",
  ".svg",
]);

const MIME: Record<string, string> = {
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".jsx": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".py": "text/x-python",
  ".sh": "text/x-shellscript",
  ".yml": "text/yaml",
  ".yaml": "text/yaml",
  ".toml": "text/plain",
  ".xml": "text/xml",
  ".svg": "image/svg+xml",
};

function extensionOf(target: string): string {
  const name = target.split("/").pop() ?? target;
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index).toLowerCase() : "";
}

function mimeOf(target: string): string {
  return MIME[extensionOf(target)] ?? "text/plain";
}

function editable(target: string): boolean {
  return TEXT_EXTENSIONS.has(extensionOf(target));
}

function sandboxFor(user: User): RockoSandbox {
  const config = rockbotConfig();
  return new RockoSandbox(user.id, user.id, config.sandbox.workspaceRoot);
}

function failure(res: Response, message: string, status = 500) {
  return res.status(status).json({ message });
}

export function registerRockoFileRoutes(app: Express): void {
  app.get("/api/rocko/files/download", fileLimiter, requireAuth, async (req, res) => {
    const parsed = downloadSchema.safeParse(req.query);
    if (!parsed.success) {
      return failure(res, "A workspace path is required.", 400);
    }
    try {
      const user = req.user as User;
      const result = await readSandboxBytes(
        user.id,
        parsed.data.path,
        parsed.data.sandbox || null,
      );
      const name = (parsed.data.path.split("/").pop() || "download").replace(
        /["\r\n]/g,
        "",
      );
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-store");
      return res.send(Buffer.from(result.bytes));
    } catch (error) {
      const detail = error instanceof Error ? error.message : "File unavailable.";
      return failure(res, detail.slice(0, 240), 404);
    }
  });

  app.get("/api/rocko/files", fileLimiter, requireAuth, async (req, res) => {
    const parsed = pathSchema.safeParse(req.query);
    if (!parsed.success) {
      return failure(res, "A workspace path is required.", 400);
    }
    if (!editable(parsed.data.path)) {
      return failure(res, "This file type cannot be previewed.", 415);
    }
    try {
      const user = req.user as User;
      const sandbox = sandboxFor(user);
      const content = await sandbox.readFile(parsed.data.path);
      if (content.length > MAX_PREVIEW_BYTES) {
        return failure(res, "This file is too large to preview.", 413);
      }
      return res.json({
        path: parsed.data.path,
        mime: mimeOf(parsed.data.path),
        content,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "File unavailable.";
      return failure(res, detail.slice(0, 240), 404);
    }
  });

  app.put("/api/rocko/files", fileLimiter, requireAuth, async (req, res) => {
    const parsed = saveSchema.safeParse(req.body);
    if (!parsed.success) {
      return failure(res, "A path and text content are required.", 400);
    }
    if (!editable(parsed.data.path)) {
      return failure(res, "This file type cannot be edited here.", 415);
    }
    try {
      const user = req.user as User;
      const sandbox = sandboxFor(user);
      await sandbox.writeFile(parsed.data.path, parsed.data.content);
      return res.json({ ok: true, path: parsed.data.path });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "File unavailable.";
      return failure(res, detail.slice(0, 240), 400);
    }
  });
}
