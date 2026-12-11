import React, { useState } from "react";
import { Redirect, useLocation } from "wouter";
import { useUser } from "@/hooks/use-user";
import { useProject } from "@/contexts/project-context";
import { AuthBootScreen } from "@/components/auth/AuthBootScreen";
import { PageSkeleton, pageSkeletonVariant } from "@/components/PageSkeleton";
import { useDelayedVisible } from "@/hooks/use-delayed-visible";
import { CreateProjectPopup } from "@/components/CreateProjectPopup";
import { Button } from "@/components/button";
import { StatusAction, StatusPage } from "@/components/StatusPage";
import { WaitBaseAccountGate } from "@/components/account/WaitBaseAccountGate";
import { isDevbaseAccount } from "@shared/accounts";
import { stackPath } from "@/lib/stack-url";

const ONBOARDING_COMPLETE_STEP = 5;
const WORKSPACE_PATH = /^\/(?:workspaces|community|team)(?:\/|$)/;

interface ProtectedRouteProps {
  component: React.ComponentType;
}

function NoWorkspaceState() {
  const [createOpen, setCreateOpen] = useState(false);
  return (
    <>
      <StatusPage
        title="Create your first workspace"
        description="A workspace holds one product, its waitlists, community and members. It takes a minute to set up."
        actions={
          <Button design="pill" size="sm" onClick={() => setCreateOpen(true)}>
            Create workspace
          </Button>
        }
      />
      <CreateProjectPopup open={createOpen} onClose={() => setCreateOpen(false)} />
    </>
  );
}

function WorkspaceErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <StatusPage
      title="We couldn't load your workspaces"
      description="The connection dropped while loading your account. Your data is safe — try again."
      actions={<StatusAction onClick={onRetry}>Try again</StatusAction>}
    />
  );
}

function AccountErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <StatusPage
      title="We couldn't load your account"
      description="Check your connection and try again. You are still signed in."
      actions={<StatusAction onClick={onRetry}>Try again</StatusAction>}
    />
  );
}

export function ProtectedRoute({ component: Component }: ProtectedRouteProps) {
  const [currentPath] = useLocation();
  const {
    data: user,
    isLoading: userLoading,
    isError: userError,
  } = useUser();
  const {
    isLoading: projectLoading,
    isError: projectError,
    activeProjectId,
    refetchProjects,
  } = useProject();

  const isOnboardingPage = currentPath === "/auth/onboarding";
  const isWorkspacePath = WORKSPACE_PATH.test(currentPath);
  const loading = userLoading || (!isOnboardingPage && !!(user && projectLoading));
  const showLoading = useDelayedVisible(loading);

  if (loading) {
    // The app shell is already mounted around app routes, so only the content
    // area loads here. Onboarding owns the split auth shell and paints its
    // branded boot screen immediately.
    if (isOnboardingPage) return <AuthBootScreen />;
    return showLoading ? (
      <PageSkeleton variant={pageSkeletonVariant(currentPath)} />
    ) : null;
  }

  // A failed /api/me is not a signed-out user: never bounce them to login.
  if (userError) {
    return <AccountErrorState onRetry={() => window.location.reload()} />;
  }

  if (!user) {
    const next = `${window.location.pathname}${window.location.search}`;
    return <Redirect to={`/auth/login?next=${encodeURIComponent(next)}`} />;
  }

  const devbase = isDevbaseAccount(user as { accountKind?: string | null });
  if (devbase) {
    if (isOnboardingPage) return <Redirect to={stackPath("/home")} />;
    if (isWorkspacePath) {
      return (
        <>
          <WaitBaseAccountGate />
        </>
      );
    }
  }

  const onboardingStep = (user as { onboardingStep?: number }).onboardingStep ?? 0;
  const isOnboardingComplete = onboardingStep >= ONBOARDING_COMPLETE_STEP;

  if (!devbase && !isOnboardingComplete && !isOnboardingPage) {
    return <Redirect to="/auth/onboarding" />;
  }

  if (isOnboardingComplete && isOnboardingPage) {
    return <Redirect to="/workspaces/home" />;
  }

  if (isWorkspacePath && projectError) {
    return (
      <>
        <WorkspaceErrorState onRetry={() => void refetchProjects()} />
      </>
    );
  }

  if (isWorkspacePath && !projectLoading && !activeProjectId) {
    return (
      <>
        <NoWorkspaceState />
      </>
    );
  }

  return <Component />;
}
