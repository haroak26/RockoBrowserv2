import { Switch, Route, Redirect, useLocation } from "wouter";
import { usePostHog } from "@posthog/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ErrorPage } from "@/pages/error-page";
import { OfflinePage } from "@/pages/offline";
import { ThemeController } from "@/hooks/use-theme-controller";
import { SeoManager } from "@/components/SeoManager";
import { Component, Suspense, useEffect, useRef, type ReactNode } from "react";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import { useUser } from "@/hooks/use-user";
import { PublicPageSpinner } from "@/components/PublicPageSpinner";
import { DelayedFallback } from "@/components/DelayedFallback";
import { lazyWithRetry, isChunkLoadError, reloadForStaleChunk } from "@/lib/lazy-with-retry";
import { captureClientException } from "@/lib/observability";
import { analyticsUrl, posthogEnabled } from "@/lib/posthog";
import { authUrl } from "@/lib/auth-hosts";
import { usePublicAuthConfig } from "@/hooks/use-auth-enabled";

/* ── Browser shell ──
   The product is auth → /browser. ChatPage hosts the browser surface and the
   legacy build routes that still exist for old links. */
const ChatPage = lazyWithRetry(() => import("@/pages/chat/ChatPage"));

/* ── Design system showcase (hidden: unlinked, direct /design only) ── */
const DesignShowcase = lazyWithRetry(() => import("@/pages/DesignShowcase"));

/* ── Platform admin ── */
const AdminGate = lazyWithRetry(() => import("@/pages/private/AdminGate"));

/* ── Auth ── */
const WelcomePage = lazyWithRetry(() => import("@/pages/Welcome"));
const LoginPage = lazyWithRetry(() => import("@/pages/Login"));
const SignUpPage = lazyWithRetry(() => import("@/pages/SignUp"));
const VerifyEmailPage = lazyWithRetry(() => import("@/pages/VerifyEmail"));
const ForgotPasswordPage = lazyWithRetry(() => import("@/pages/ForgotPassword"));
const ResetPasswordPage = lazyWithRetry(() => import("@/pages/ResetPassword"));
const LoadingVerificationPage = lazyWithRetry(() => import("@/pages/LoadingVerification"));
const TwoFactorPage = lazyWithRetry(() => import("@/pages/TwoFactor"));
const AuthUnavailablePage = lazyWithRetry(() => import("@/pages/AuthUnavailable"));
const OAuthAuthorize = lazyWithRetry(() => import("@/pages/OAuthAuthorize"));

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: unknown) {
    captureClientException(error);
    // Safety net for any lazy chunk that isn't wrapped in lazyWithRetry: a
    // stale hashed chunk after a deploy reloads once to fetch the new bundle.
    if (isChunkLoadError(error)) reloadForStaleChunk();
  }
  render() {
    if (this.state.hasError) {
      return <ErrorPage />;
    }
    return this.props.children;
  }
}

/* ── Offline gate ── */
function OfflineGate({ children }: { children: ReactNode }) {
  const { isOnline } = useNetworkStatus();
  if (!isOnline) return <OfflinePage />;
  return <>{children}</>;
}

/* ── Auth gate ── */
function AuthGate({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  // Production app hosts hand auth off to the standalone auth deployment. The
  // edge handles direct loads; this covers client-side navigation too.
  if (authUrl(location) !== location) return <PublicPageSpinner label="Loading…" />;
  const { authEnabled } = usePublicAuthConfig();
  if (!authEnabled) return <AuthUnavailablePage />;
  return <>{children}</>;
}

/** Global fallback for /auth links reached via SPA navigation on the app host. */
function AuthHostRedirect() {
  const [location] = useLocation();
  const isAuthPath = location === "/auth" || location.startsWith("/auth/");
  const target = isAuthPath ? authUrl(location) : location;
  useEffect(() => {
    if (isAuthPath && target !== location) window.location.replace(target);
  }, [isAuthPath, location, target]);
  return null;
}

/* ── Root / auth entry ──
   The product is auth → browser. Signed-out visitors get the sign-in page at
   /; once authenticated (including the emailed code) the app hands off to
   /browser. */
function RootRoute() {
  const { isLoading } = useUser();
  if (isLoading) return <RouteFallback />;
  // Code-first front door: signed-out visitors redeem an invitation code and
  // signed-in visitors are greeted by name before the browser.
  return <WelcomePage />;
}

/* ── Route fallback ──
   Chat and auth chunks are tiny; a delayed spinner avoids a flash on warm
   loads while still giving a cold navigation something to show. */
function RouteFallback() {
  return (
    <DelayedFallback>
      <PublicPageSpinner label="Loading…" />
    </DelayedFallback>
  );
}

/* ── PostHog pageviews + identity ──
   The provider mounts only when a project token is configured. Pageviews are
   captured manually because this SPA uses wouter, not the History API alone.
   Query strings are stripped before sending so tokens never reach PostHog. */
function PostHogTracking() {
  const posthog = usePostHog();
  const [location] = useLocation();
  const { data: user } = useUser();
  const lastPageUrl = useRef<string | null>(null);
  const identifiedUserId = useRef<string | null>(null);

  useEffect(() => {
    const url = analyticsUrl();
    if (lastPageUrl.current === url) return;
    // Defer one tick so the provider's init effect has completed.
    const timer = window.setTimeout(() => {
      lastPageUrl.current = url;
      posthog.capture("$pageview", { $current_url: url });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [location, posthog]);

  useEffect(() => {
    if (user?.id) {
      if (identifiedUserId.current === user.id) return;
      identifiedUserId.current = user.id;
      posthog.identify(user.id, {
        account_kind: user.accountKind,
        email_verified: user.emailVerified,
      });
      return;
    }
    if (identifiedUserId.current) {
      identifiedUserId.current = null;
      posthog.reset();
    }
  }, [posthog, user]);

  return null;
}

/* ── Legacy /chat redirect ──
   The builder used to live under /chat; keep old links working by forwarding
   them to the matching /build path (and /chat itself to /build). */
function LegacyChatRedirect() {
  const [location] = useLocation();
  return <Redirect to={location.replace(/^\/chat/, "/build")} />;
}

/* ── Router ──
   Auth is the front door: / shows the sign-in page and hands off to /browser
   once the user is authenticated. Anything unmatched goes back to / so old
   links never 404 into a broken surface. */
function Router() {
  return (
    <>
      <ThemeController />
      <AuthHostRedirect />
      <SeoManager />
      {posthogEnabled ? <PostHogTracking /> : null}
      <Suspense fallback={<RouteFallback />}>
        <Switch>
          <Route path="/">{() => <RootRoute />}</Route>
          <Route path="/browser">{() => <ChatPage />}</Route>
          <Route path="/welcome">{() => <WelcomePage />}</Route>
          <Route path="/build">{() => <Redirect to="/" />}</Route>
          <Route path="/design">{() => <DesignShowcase />}</Route>
          <Route path="/build/apps/new">{() => <Redirect to="/browser" />}</Route>
          <Route path="/build/apps/:id">{() => <ChatPage />}</Route>
          <Route path="/build/apps">{() => <ChatPage />}</Route>
          <Route path="/build/invite">{() => <ChatPage />}</Route>
          <Route path="/build/code/new">{() => <Redirect to="/browser" />}</Route>
          <Route path="/build/code/:id">{() => <Redirect to="/browser" />}</Route>
          <Route path="/build/code">{() => <Redirect to="/browser" />}</Route>
          <Route path="/build/projects/new">{() => <ChatPage />}</Route>
          <Route path="/build/skills/new">{() => <ChatPage />}</Route>
          <Route path="/build/connectors/new">{() => <ChatPage />}</Route>
          <Route path="/build/projects/:id">{() => <ChatPage />}</Route>
          <Route path="/build/projects">{() => <ChatPage />}</Route>
          <Route path="/build/routines/:id">{() => <ChatPage />}</Route>
          <Route path="/build/routines">{() => <ChatPage />}</Route>
          <Route path="/build/browser">{() => <Redirect to="/browser" />}</Route>
          <Route path="/build/legacy">{() => <ChatPage legacy />}</Route>
          <Route path="/build/legacy/:id">{() => <ChatPage legacy />}</Route>
          <Route path="/build/:id">{() => <ChatPage />}</Route>
          <Route path="/chat">{() => <Redirect to="/build" />}</Route>
          <Route path="/chat/*">{() => <LegacyChatRedirect />}</Route>
          <Route path="/account">{() => <ChatPage />}</Route>
          <Route path="/account/:section">{() => <ChatPage />}</Route>
          <Route path="/account/:section/*">{() => <ChatPage />}</Route>

          <Route path="/auth/login">
            {() => (
              <AuthGate>
                <LoginPage />
              </AuthGate>
            )}
          </Route>
          <Route path="/auth/signup">
            {() => (
              <AuthGate>
                <SignUpPage />
              </AuthGate>
            )}
          </Route>
          <Route path="/auth/verify-email">
            {() => (
              <AuthGate>
                <VerifyEmailPage />
              </AuthGate>
            )}
          </Route>
          <Route path="/auth/forgot-password">
            {() => (
              <AuthGate>
                <ForgotPasswordPage />
              </AuthGate>
            )}
          </Route>
          <Route path="/auth/reset-password">
            {() => (
              <AuthGate>
                <ResetPasswordPage />
              </AuthGate>
            )}
          </Route>
          <Route path="/auth/loading-verification">
            {() => (
              <AuthGate>
                <LoadingVerificationPage />
              </AuthGate>
            )}
          </Route>
          <Route path="/auth/two-factor">
            {() => (
              <AuthGate>
                <TwoFactorPage />
              </AuthGate>
            )}
          </Route>
          <Route path="/auth/onboarding">{() => <Redirect to="/browser" />}</Route>
          <Route path="/auth/unavailable" component={AuthUnavailablePage} />
          <Route path="/oauth/authorize">{() => <OAuthAuthorize />}</Route>
          <Route path="/private/admin">{() => <AdminGate />}</Route>
          <Route path="/private/admin/*">{() => <AdminGate />}</Route>

          <Route>{() => <Redirect to="/" />}</Route>
        </Switch>
      </Suspense>
    </>
  );
}

/* ── App ── */
function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <TooltipProvider>
          <Toaster />
          <OfflineGate>
            <Router />
          </OfflineGate>
        </TooltipProvider>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}

export default App;
