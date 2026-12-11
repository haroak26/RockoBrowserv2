import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PostHogProvider } from "@posthog/react";
import App from "./App";
import "./index.css";
import "./lib/fetch";
import { restoreEncryptedCacheOnBoot } from "./lib/queryClient";
import { initClientObservability } from "./lib/observability";
import { FeatureFlagsProvider } from "./lib/feature-flags";
import {
  posthogEnabled,
  posthogOptions,
  posthogProjectToken,
} from "./lib/posthog";

initClientObservability();

// OpenUI's devtools auto-mounts a floating Inspect circle in development.
// Rocko renders OpenUI inside chat messages only, so disable the overlay.
(globalThis as unknown as Record<symbol, boolean>)[
  Symbol.for("openui.devtools.autoMount")
] = true;

// The browser shell is the front door after auth. Start its chunk while React
// mounts so a direct /browser load does not sit behind the fallback spinner.
if (
  window.location.pathname.startsWith("/browser") ||
  window.location.pathname.startsWith("/build") ||
  window.location.pathname.startsWith("/account")
) {
  void import("./pages/chat/ChatPage");
}

async function boot() {
  const app = (
    <FeatureFlagsProvider>
      <App />
    </FeatureFlagsProvider>
  );

  // Render first: restoring the encrypted cache can involve WebCrypto and a
  // large localStorage blob, and it must never delay first paint.
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {posthogEnabled ? (
        <PostHogProvider
          apiKey={posthogProjectToken}
          options={posthogOptions}
        >
          {app}
        </PostHogProvider>
      ) : (
        app
      )}
    </StrictMode>,
  );
  void restoreEncryptedCacheOnBoot();
}

void boot();
