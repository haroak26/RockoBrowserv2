import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

/**
 * Build configuration for the customer-domain bundle deployed to the
 * `waitimo-custom-domain` and `waitimo-site` Cloudflare Pages projects.
 *
 * The entry only pulls in the public/member surface (see TenantApp); none of
 * the app routes, providers or query-client persistence are reachable from
 * this build. That is the whole point: the app is physically absent from
 * customer domains.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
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
  root: path.resolve(import.meta.dirname, "client/tenant"),
  css: {
    postcss: path.resolve(import.meta.dirname, "postcss.config.js"),
  },
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/tenant"),
    emptyOutDir: true,
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
