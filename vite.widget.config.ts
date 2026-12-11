import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

/**
 * Build configuration for the embeddable widget bundle.
 *
 * Emits a single self-contained `widget.js` (IIFE) into `dist/public`, which
 * Cloudflare Pages serves at https://askrocko.com/widget.js. The widget CSS is
 * compiled from client/src/widget.css and inlined into the bundle, so the
 * snippet is one script tag with no additional requests.
 *
 * Run with `npm run build:widget`; `build:client` and script/build.ts chain it
 * after the app build so the two bundles never drift apart.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
    dedupe: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime"],
  },
  define: {
    "process.env.NODE_ENV": '"production"',
  },
  build: {
    lib: {
      entry: path.resolve(import.meta.dirname, "client", "src", "widget-main.tsx"),
      name: "RockoWidget",
      formats: ["iife"],
      fileName: () => "widget.js",
    },
    outDir: path.resolve(import.meta.dirname, "dist", "public"),
    // The app build owns dist/public; this pass only adds widget.js.
    emptyOutDir: false,
    cssCodeSplit: false,
    minify: "esbuild",
    sourcemap: false,
  },
});
