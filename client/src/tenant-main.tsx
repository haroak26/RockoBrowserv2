import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TenantApp from "./tenant/TenantApp";
import "./index.css";
import "./lib/fetch";

/**
 * Entry for the tenant bundle deployed to the `waitimo-custom-domain` and
 * `waitimo-site` Pages projects. It intentionally does not import the app's query client,
 * providers or routes: none of the product surface (marketing, auth,
 * dashboard, admin) is part of this build.
 */

/** Evict any app cache the previous single-project setup wrote to this origin. */
function clearLegacyAppCache() {
  try {
    for (const key of [
      "waitimo.queryCache.v1",
      "waitimo.queryCache.v2",
      "waitimo.cacheUserId",
      "waitimo.activeProjectId",
    ]) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Storage can be unavailable (private mode); nothing to clean up then.
  }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 60_000 },
    mutations: { retry: false },
  },
});

clearLegacyAppCache();

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <TenantApp />
  </QueryClientProvider>,
);
