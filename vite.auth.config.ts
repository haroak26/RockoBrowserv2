import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { readFileSync } from "node:fs";

/**
 * Build configuration for the standalone auth + onboarding bundle served at
 * https://auth.askrocko.com (`waitimo-auth` Cloudflare Pages project).
 *
 * The entry only pulls in the credential pages and Onboarding; marketing,
 * dashboard, admin and the app shell are not reachable from this build.
 */
export default defineConfig({
  plugins: [
    react(),
    {
      // Pages rejects files over 25 MiB. The credential bundle never runs
      // browser inference, so drop the ONNX runtime assets like the app build.
      name: "drop-onnx-runtime-assets",
      generateBundle(_options, bundle) {
        for (const key of Object.keys(bundle)) {
          if (/ort-wasm.*\.(?:wasm|mjs)$/i.test(key)) delete bundle[key];
        }
      },
    },
    {
      // The auth layout uses the shared mark from client/public, but the auth
      // bundle intentionally does not copy the whole marketing public folder.
      name: "waitimo-auth-assets",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "RockoSymbol.png",
          source: readFileSync(
            path.resolve(import.meta.dirname, "client/public/RockoSymbol.png"),
          ),
        });
      },
    },
  ],
  resolve: {
    alias: {
      // The shared query client warms dashboard chunks after sign-in. On the
      // auth origin that work is wasted and would ship dashboard code in the
      // auth bundle, so resolve the warm import to an empty module.
      "@/pages/HomePage": path.resolve(
        import.meta.dirname,
        "client/src/lib/auth-warm-stub.ts",
      ),
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
    dedupe: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "wouter",
      "wouter/memory-location",
    ],
  },
  root: path.resolve(import.meta.dirname, "client/auth"),
  publicDir: path.resolve(import.meta.dirname, "client/auth/public"),
  css: {
    postcss: path.resolve(import.meta.dirname, "postcss.config.js"),
  },
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/auth"),
    emptyOutDir: true,
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
