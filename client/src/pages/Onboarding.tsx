import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { useQueryClient } from "@tanstack/react-query";
import { prefetchAppData, activateEncryptedCache, resetSignedInCache } from "@/lib/queryClient";
import { useUser } from "@/hooks/use-user";
import { AuthBootScreen } from "@/components/auth/AuthBootScreen";
import { AuthOnboardingShell } from "@/components/onboarding/AuthOnboardingShell";
import { ProjectNameStep } from "@/components/onboarding/ProjectNameStep";
import { WaitlistStep } from "@/components/onboarding/WaitlistStep";
import { normalizeDomainInput } from "@/hooks/use-project-autofill";
import type { OnboardingClientSession } from "@/components/onboarding/types";
import { DEFAULT_BRAND_COLOR } from "@shared/color";
import { WAITLIST_PICKABLE_TEMPLATES, type WaitlistTemplate } from "@shared/waitlist";
import { isAuthHost, navigateToApp, appUrl } from "@/lib/auth-hosts";
import { fetchWithTimeout } from "@/lib/http";
import { HANDLE_PATTERN, handleFromEmail } from "@/lib/handles";

function serverStepToVisualIndex(session: OnboardingClientSession): number {
  const map: Record<string, number> = {
    signup: 0,
    email_verification: 0,
    profile_name: 0,
    // No workspace exists yet, so keep the user on the workspace form.
    project: 0,
    // The workspace exists but the first waitlist has not been made.
    finalizing: 1,
    complete: 2,
  };
  return map[session.currentStep] ?? 0;
}

async function parseMutationResponse(res: Response): Promise<OnboardingClientSession> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = body?.message ?? "Request failed";
    const err = new Error(message);
    (err as any).status = res.status;
    throw err;
  }
  return body;
}

export default function Onboarding() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { data: user, isLoading: userLoading } = useUser();
  const mountedRef = useRef(true);

  const [session, setSession] = useState<OnboardingClientSession | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [visualStep, setVisualStep] = useState<number | null>(null);
  const [projectDomain, setProjectDomain] = useState("");
  const [projectName, setProjectName] = useState("");
  const [projectTagline, setProjectTagline] = useState("");
  const [projectDescription, setProjectDescription] = useState("");
  const [projectBrandColor, setProjectBrandColor] = useState(DEFAULT_BRAND_COLOR);
  const [projectLogoUrl, setProjectLogoUrl] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [template, setTemplate] = useState<WaitlistTemplate>(WAITLIST_PICKABLE_TEMPLATES[0]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [sharePath, setSharePath] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const applySession = useCallback(async (incoming: OnboardingClientSession, options?: { initial?: boolean }) => {
    if (!mountedRef.current) return;

    const nextSession = incoming;

    queryClient.setQueryData(["/api/onboarding/session"], nextSession);

    if (nextSession.currentStep === "complete") {
      // The app has its own origin (and its own cache). On the auth host the
      // shared session cookie is all the app needs, so hand off immediately.
      if (isAuthHost()) {
        navigateToApp("/workspaces/home");
        return;
      }
      // Drop every query left over from the landing demo or a previous
      // account, then load the freshly created workspace before navigating.
      const meRes = await fetch("/api/me", { credentials: "include" });
      const me = meRes.ok ? await meRes.json() : queryClient.getQueryData(["/api/me"]);
      resetSignedInCache(me);
      await activateEncryptedCache();
      await prefetchAppData(queryClient);
      setLocation("/workspaces/home");
      return;
    }

    setSession(nextSession);
    setDisplayName(nextSession.profile.displayName ?? "");
    setUsername(nextSession.profile.username ?? "");
    if (options?.initial) {
      if (nextSession.project.name) setProjectName(nextSession.project.name);
      if (nextSession.project.brandColor) setProjectBrandColor(nextSession.project.brandColor);
      if (nextSession.project.logoUrl) setProjectLogoUrl(nextSession.project.logoUrl);
    }
    const stepIdx = serverStepToVisualIndex(nextSession);
    setVisualStep((current) => current === null ? stepIdx : Math.max(current, stepIdx));
  }, [queryClient, setLocation]);

  const mutateSession = useCallback(async (url: string, body?: unknown) => {
    setIsLoading(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const nextSession = await parseMutationResponse(res);
      await applySession(nextSession);
      return nextSession;
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [applySession]);

  useEffect(() => {
    if (!user) return;

    // No one-shot guard here: StrictMode remounts effects (and aborts the
    // first request), so a "tried once" ref would leave this screen stuck on
    // the boot bar forever. Each mount gets its own request and abort scope.
    const controller = new AbortController();
    let active = true;

    fetchWithTimeout("/api/onboarding/session", {
      credentials: "include",
      signal: controller.signal,
    })
      .then(parseMutationResponse)
      .then((nextSession) => {
        if (!active) return;
        // The signup route generates a placeholder handle from the email.
        // Mirror it here for accounts that predate that, so the field is
        // never blank when onboarding opens.
        const initial = nextSession.profile.username?.trim()
          ? nextSession
          : {
              ...nextSession,
              profile: {
                ...nextSession.profile,
                username: handleFromEmail(user?.email),
              },
            };
        return applySession(initial, { initial: true });
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (mountedRef.current) setError(err instanceof Error ? err.message : "Failed to load onboarding");
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [user, applySession]);

  const handleWorkspaceNameChange = useCallback((value: string) => {
    setProjectName(value);
    setError("");
  }, []);

  const handleProjectNext = useCallback(async () => {
    if (isLoading) return;
    const profileName = displayName.trim();
    if (!profileName) {
      setError("Enter your name");
      return;
    }
    const profileUsername = (username || handleFromEmail(user?.email) || "")
      .trim()
      .toLowerCase();
    if (!HANDLE_PATTERN.test(profileUsername)) {
      setError("Choose a handle with 3-24 letters, numbers or underscores");
      return;
    }
    if (!projectName.trim()) {
      setError("Enter a workspace name");
      return;
    }
    setError("");
    setIsLoading(true);
    const projectPayload = {
      name: projectName.trim(),
      domain: normalizeDomainInput(projectDomain) ?? undefined,
      tagline: projectTagline.trim() || null,
      description: projectDescription.trim() || null,
      brandColor: projectBrandColor,
      logoUrl: projectLogoUrl ?? undefined,
    };
    try {
      // Account details and the first workspace save together, so the form
      // never waits on a profile round trip before creating the workspace.
      const res = await fetchWithTimeout("/api/onboarding/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          displayName: profileName,
          username: profileUsername,
          project: projectPayload,
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | (OnboardingClientSession & { message?: string })
        | null;
      if (res.ok && body && typeof body.currentStep === "string") {
        await applySession(body);
        if (body.project?.id) setProjectId(body.project.id);
        return;
      }
      if (res.status !== 404 && res.status !== 200) {
        throw new Error(body?.message ?? "Failed to save your workspace");
      }
      // Rolling deploys can pair this client with an older API process. Save
      // the two records separately rather than blocking onboarding.
      await mutateSession("/api/onboarding/profile", {
        displayName: profileName,
        username: profileUsername,
      });
      const next = await mutateSession("/api/onboarding/project", projectPayload);
      if (next.project.id) setProjectId(next.project.id);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to save workspace");
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [applySession, displayName, username, user?.email, projectDomain, projectName, projectTagline, projectDescription, projectBrandColor, projectLogoUrl, isLoading, mutateSession]);

  const handleWaitlistNext = useCallback(async () => {
    if (isLoading) return;
    const id = projectId ?? session?.project.id;
    if (!id) { setError("Create your workspace first"); return; }
    setError("");
    setIsLoading(true);
    try {
      let waitlist: { id: string; slug: string; status: string } | undefined;
      const listRes = await fetch(`/api/waitlists?projectId=${encodeURIComponent(id)}`, {
        credentials: "include",
      });
      if (listRes.ok) {
        const rows = (await listRes.json()) as Array<{ id: string; slug: string; status: string }>;
        waitlist = rows[0];
      }
      if (!waitlist) {
        const createRes = await fetch("/api/waitlists", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            projectId: id,
            name: projectName.trim() || session?.project.name || "Waitlist",
            template,
          }),
        });
        const created = await createRes.json().catch(() => null);
        if (!createRes.ok || !created?.id) {
          throw new Error(created?.message ?? "Could not create the waitlist");
        }
        waitlist = created;
      }
      if (!waitlist) throw new Error("Could not create the waitlist");
      if (waitlist.status !== "published") {
        const publishRes = await fetch(`/api/waitlists/${waitlist.id}/status`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ status: "published" }),
        });
        if (!publishRes.ok) {
          const body = await publishRes.json().catch(() => null);
          throw new Error(body?.message ?? "Could not publish the waitlist");
        }
      }
      // The session already carries the workspace slug, so the share link can
      // be assembled without another round trip to /api/projects.
      let workspaceSlug = session?.project.slug ?? "";
      if (!workspaceSlug) {
        const projectsRes = await fetch("/api/projects", { credentials: "include" });
        if (projectsRes.ok) {
          const projects = (await projectsRes.json()) as Array<{ id: string; slug: string }>;
          workspaceSlug = projects.find((project) => project.id === id)?.slug ?? "";
        }
      }
      if (!workspaceSlug) throw new Error("Could not resolve the workspace URL");
      setProjectId(id);
      setSharePath(`/${workspaceSlug}/w/${waitlist.slug}`);
      setVisualStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the waitlist");
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [isLoading, projectId, session, projectName, template]);

  const handleFinish = useCallback(async () => {
    if (isLoading) return;
    setError("");
    try {
      await mutateSession("/api/onboarding/complete");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not finish onboarding");
    }
  }, [isLoading, mutateSession]);

  const copyShareLink = useCallback(async () => {
    if (!sharePath) return;
    const url = new URL(appUrl(sharePath), window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Copy the link manually: " + url);
    }
  }, [sharePath]);

  const step = session ? visualStep ?? serverStepToVisualIndex(session) : null;
  const stepTitles = ["Your account", "Create your first waitlist", "Publish and share"];
  const stepSubtitles = [
    "Your name, handle and first workspace.",
    "Pick a design. We publish it in one click, and everything stays editable.",
    "Your waitlist is live. Copy the link or open the workspace.",
  ];

  if (error && !session) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4 max-w-sm mx-auto text-center px-6">
        <p className="text-[13px] text-[hsl(var(--danger))] font-medium">{error}</p>
        <Button design="primary" size="sm" onClick={() => window.location.reload()}>Retry</Button>
      </div>
    );
  }

  if (userLoading || step === null) {
    return <AuthBootScreen />;
  }

  const shareUrl = sharePath
    ? new URL(appUrl(sharePath), window.location.origin).toString()
    : "";

  return (
    <AuthOnboardingShell
      currentStep={step}
      stepTitles={stepTitles}
      stepSubtitles={stepSubtitles}
      error={error}
    >
      {step === 0 && (
        <ProjectNameStep
          domain={projectDomain}
          onDomainChange={setProjectDomain}
          projectName={projectName}
          onNameChange={handleWorkspaceNameChange}
          displayName={displayName}
          onDisplayNameChange={(value) => {
            setDisplayName(value);
            setError("");
          }}
          username={username}
          onUsernameChange={(value) => {
            setUsername(value);
            setError("");
          }}
          email={user?.email}
          tagline={projectTagline}
          onTaglineChange={setProjectTagline}
          description={projectDescription}
          onDescriptionChange={setProjectDescription}
          logoUrl={projectLogoUrl}
          onLogoChange={setProjectLogoUrl}
          brandColor={projectBrandColor}
          onBrandColorChange={setProjectBrandColor}
          onSubmit={handleProjectNext}
          isLoading={isLoading}
        />
      )}
      {step === 1 && (
        <WaitlistStep
          workspaceName={projectName || session?.project.name || "Your product"}
          brandColor={projectBrandColor}
          template={template}
          onTemplateChange={setTemplate}
          onSubmit={() => void handleWaitlistNext()}
          onSkip={() => void handleFinish()}
          isLoading={isLoading}
        />
      )}
      {step === 2 && (
        <div className="space-y-5">
          <div className="rounded-xl border border-border bg-surface-subtle p-4">
            <p className="text-[13px] font-medium text-foreground">Your waitlist is live</p>
            <p className="mt-1 text-[12px] leading-relaxed text-fg-muted">
              Share this link. Every confirmed signup becomes a member you can talk to.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <TextInput
                readOnly
                value={shareUrl}
                aria-label="Public waitlist link"
                size="sm"
                className="h-9 min-w-0 flex-1"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button design="pill-secondary" size="sm" onClick={() => void copyShareLink()}>
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <Button design="primary" size="sm" className="w-full" isLoading={isLoading} onClick={() => void handleFinish()}>
            Open my workspace
          </Button>
          <a
            href={shareUrl}
            target="_blank"
            rel="noreferrer"
            className="block text-center text-[12px] font-medium text-fg-muted underline-offset-4 hover:text-foreground hover:underline"
          >
            View the public page
          </a>
        </div>
      )}
    </AuthOnboardingShell>
  );
}
