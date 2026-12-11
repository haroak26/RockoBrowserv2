import type { Express, Request, Response } from "express";
import { getBlob, isObjectStorageConfigured } from "../blob-storage";
import { isInlineImageContentType } from "../lib/uploads";

// Public, unauthenticated: avatars and workspace logos are rendered directly
// by <img> tags from the same origin (proxied through Cloudflare Pages).
// Bytes live in Neon Object Storage and are streamed through here so the
// bucket can stay private.
export function registerObjectRoutes(app: Express): void {
  app.get(/^\/api\/objects\/(.+)$/, async (req: Request, res: Response) => {
    try {
      const raw = Array.isArray(req.params[0]) ? req.params[0][0] : String(req.params[0] ?? "");
      let pathname: string;
      try {
        pathname = decodeURIComponent(raw);
      } catch {
        return res.status(400).json({ message: "Invalid object path" });
      }
      if (pathname.includes("..") || pathname.startsWith("/")) {
        return res.status(400).json({ message: "Invalid object path" });
      }

      if (!isObjectStorageConfigured()) {
        return res.status(503).json({ message: "Object storage is not configured" });
      }

      const object = await getBlob(pathname);
      if (!object) return res.status(404).json({ message: "Object not found" });

      const etag = object.etag;
      if (etag && req.headers["if-none-match"] === etag) return res.status(304).end();

      const inline = isInlineImageContentType(object.contentType);
      res.setHeader("Content-Type", inline ? object.contentType : "application/octet-stream");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Disposition",
        inline ? "inline" : 'attachment; filename="download"',
      );
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      if (typeof object.contentLength === "number") {
        res.setHeader("Content-Length", String(object.contentLength));
      }
      res.setHeader("Cache-Control", object.cacheControl ?? "public, max-age=31536000, immutable");
      if (etag) res.setHeader("ETag", etag);

      object.body.on("error", (err) => {
        console.error("[objects] failed to stream object:", err);
        res.destroy(err as Error);
      });
      return object.body.pipe(res);
    } catch (err) {
      console.error("[objects] failed to serve object:", err);
      return res.status(500).json({ message: "Failed to load object" });
    }
  });
}
