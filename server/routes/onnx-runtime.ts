import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { Express, Request, Response } from "express";

const FILE_PATTERN =
  /^ort-wasm-simd-threaded(?:\.(?:asyncify|jsep|jspi))?\.(?:wasm|mjs)$/;

export function registerOnnxRuntimeRoutes(app: Express): void {
  app.get("/api/onnx/:file", async (req: Request, res: Response) => {
    const file = String(req.params.file ?? "");
    if (!FILE_PATTERN.test(file)) {
      return res.status(400).json({ message: "Invalid runtime file" });
    }
    const filePath = path.resolve(
      process.cwd(),
      "node_modules/onnxruntime-web/dist",
      file,
    );
    try {
      const info = await stat(filePath);
      if (!info.isFile()) return res.status(404).end();
      res.setHeader(
        "Content-Type",
        file.endsWith(".wasm")
          ? "application/wasm"
          : "text/javascript; charset=utf-8",
      );
      res.setHeader("Content-Length", String(info.size));
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      const stream = createReadStream(filePath);
      stream.on("error", () => res.destroy());
      stream.pipe(res);
    } catch {
      res.status(404).json({ message: "Runtime file not found" });
    }
  });
}
