import { Component, Suspense, useEffect, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeController } from "@/hooks/use-theme-controller";
import { usePublicAuthConfig } from "@/hooks/use-auth-enabled";
import { AuthBootScreen } from "@/components/auth/AuthBootScreen";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { Button } from "@/components/button";
import { captureClientException } from "@/lib/observability";
import { appUrl, navigateToApp } from "@/lib/auth-hosts";
import LoginPage from "@/pages/Login";
import SignUpPage from "@/pages/SignUp";
import VerifyEmailPage from "@/pages/VerifyEmail";
import ForgotPasswordPage from "@/pages/ForgotPassword";
import ResetPasswordPage from "@/pages/ResetPassword";
import LoadingVerificationPage from "@/pages/LoadingVerification";
import TwoFactorPage from "@/pages/TwoFactor";

const AUTH_TITLES: Record<string, string> = {
  "/auth/login": "Sign in | Rocko",
  "/auth/signup": "Create your account | Rocko",
  "/auth/verify-email": "Verify your email | Rocko",
  "/auth/forgot-password": "Reset your password | Rocko",
  "/auth/reset-password": "Set a new password | Rocko",
  "/auth/loading-verification": "Signing you in | Rocko",
  "/auth/two-factor": "Two-factor authentication | Rocko",
  "/auth/onboarding": "Rocko",
  "/auth/unavailable": "Sign in unavailable | Rocko",
};

/** Keeps every auth route visually and historically distinct in the tab bar. */
function AuthPageTitle() {
  const [location] = useLocation();
  useEffect(() => {
    const path = location.split("?")[0];
    document.title = AUTH_TITLES[path] ?? "Sign in | Rocko";
  }, [location]);
  return null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    captureClientException(error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center px-6 text-center">
          <div className="space-y-4">
            <h1 className="text-[20px] font-medium text-foreground">Something went wrong</h1>
            <p className="text-[13px] text-fg-muted">Reload the page to try again.</p>
            <Button design="primary" size="sm" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AuthUnavailablePage() {
  const { authAccessReason } = usePublicAuthConfig();

  return (
    <AuthLayout centerOnMobile>
      <div className="space-y-3 text-center">
        <h1 className="text-[22px] font-medium tracking-[-0.4px] text-foreground">
          Authentication unavailable
        </h1>
        <p className="text-[13px] leading-relaxed text-fg-muted">
          Sign in, account creation and password recovery are temporarily disabled.
        </p>
        {authAccessReason ? (
          <p className="text-[12.5px] font-medium leading-relaxed text-fg-muted">
            {authAccessReason}
          </p>
        ) : null}
        <a
          href={appUrl("/browser")}
          className="inline-flex h-10 w-full items-center justify-center rounded-[10px] bg-primary text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Back to Rocko
        </a>
      </div>
    </AuthLayout>
  );
}

function AuthGate({ children }: { children: ReactNode }) {
  const { authEnabled } = usePublicAuthConfig();
  if (!authEnabled) return <AuthUnavailablePage />;
  return <>{children}</>;
}

function AppRedirect({ to }: { to: string }) {
  useEffect(() => {
    navigateToApp(to);
  }, [to]);
  return <AuthBootScreen />;
}

function CatchAllRedirect() {
  const [location] = useLocation();
  return <AppRedirect to={location || "/browser"} />;
}

function AuthHome() {
  return <Redirect to="/auth/login" />;
}

function AuthApp() {
  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <TooltipProvider>
          <ThemeController />
          <AuthPageTitle />
          <Suspense fallback={<AuthBootScreen />}>
            <Switch>
              <Route path="/" component={AuthHome} />
              <Route path="/auth">{() => <Redirect to="/auth/login" />}</Route>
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
              <Route path="/auth/unavailable" component={AuthUnavailablePage} />
              <Route path="/auth/onboarding">{() => <AppRedirect to="/browser" />}</Route>
              <Route component={CatchAllRedirect} />
            </Switch>
          </Suspense>
        </TooltipProvider>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}

export default AuthApp;
