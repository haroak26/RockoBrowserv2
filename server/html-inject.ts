// The injection logic lives in shared/seo-html.ts so the Express server, the
// Vite build and the Cloudflare Pages middleware all serve identical metadata.
export { injectMeta } from "../shared/seo-html";
