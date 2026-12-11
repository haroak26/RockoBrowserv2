import { createRoot } from "react-dom/client";
import AuthApp from "./AuthApp";
import "./index.css";
import "./lib/fetch";
import { initClientObservability } from "@/lib/observability";

initClientObservability();

/**
 * Entry for the standalone auth/onboarding bundle deployed to the
 * `waitimo-auth` Pages project (auth.askrocko.com). It deliberately excludes
 * the marketing, dashboard and admin routes: only the credential flow and
 * first-workspace onboarding are part of this build.
 */
createRoot(document.getElementById("root")!).render(<AuthApp />);
