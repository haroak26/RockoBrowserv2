/* ─────────────────────────────────────────────────────────────────────────
   Landing-page demo.

   Mounts the real app shell (AppLayout + SidebarContent) and every sidebar
   page inside an isolated environment:
   - its own seeded QueryClient (no requests for demo data),
   - a static project context value (no /api/projects, no localStorage),
   - an in-memory wouter router (navigation stays inside the frame),
   - fetch + interaction guards that keep it read-only.

   Every page is imported eagerly and mounted up front. Inactive pages are
   hidden but stay mounted, so switching tabs never triggers a chunk load,
   a query fetch or a skeleton, the demo is always already loaded.
   ───────────────────────────────────────────────────────────────────────── */

import { useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Router, useLocation } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { AppLayout } from '@/components/AppLayout';
import { ProjectProvider, type ProjectContextType } from '@/contexts/project-context';
import { setToastSilenced } from '@/hooks/use-toast';
import { DEMO_PROJECTS, DEMO_PROJECT_ID, seedDemoQueryClient } from './demo-data';
import { DemoInteractionGuard, installDemoFetchGuard } from './demo-guards';

import HomePage from '@/pages/HomePage';
import WaitlistsPage from '@/pages/WaitlistsPage';
import MembersPage from '@/pages/MembersPage';
import MemberDetailPage from '@/pages/MemberDetailPage';
import RewardsPage from '@/pages/RewardsPage';
import RewardEditorPage from '@/pages/RewardEditorPage';
import AnalyticsPage from '@/pages/AnalyticsPage';
import BoardsPage from '@/pages/BoardsPage';
import BroadcastPage from '@/pages/BroadcastPage';
import BroadcastEditorPage from '@/pages/BroadcastEditorPage';
import CommunityEditorPage from '@/pages/CommunityEditorPage';
import CommunityFeedbackPage from '@/pages/CommunityFeedbackPage';
import CommunityRoadmapPage from '@/pages/CommunityRoadmapPage';
import CommunityChangelogPage from '@/pages/CommunityChangelogPage';
import ProjectSettingsPage from '@/pages/ProjectSettingsPage';

/** A mounted page. Inactive panes stay in the tree (warm) but are inert. */
function Pane({ active, children }: { active: boolean; children: React.ReactNode }) {
  return (
    <div
      aria-hidden={!active}
      className={
        active
          ? 'relative h-full min-h-0'
          : 'pointer-events-none invisible absolute inset-0 h-full overflow-hidden'
      }
    >
      {children}
    </div>
  );
}

function DemoRoutes() {
  const [location] = useLocation();
  const match = (prefix: string) => location === prefix || location.startsWith(`${prefix}/`);

  const isFeedback = match('/boards/feedback');
  const isRoadmap = match('/boards/roadmap');
  const isChangelog = match('/boards/changelog');
  const isBroadcastEditor = location.startsWith('/workspaces/broadcast/');
  const isBroadcast = match('/workspaces/broadcast') && !isBroadcastEditor;

  const isWaitlists = match('/workspaces/waitlists');
  const isMemberDetail = location.startsWith('/workspaces/members/');
  const isMembers = match('/workspaces/members') && !isMemberDetail;
  const isRewardEditor = location.startsWith('/workspaces/rewards/');
  const isRewards =
    (match('/workspaces/rewards') && !isRewardEditor) || match('/workspaces/configure/rewards');
  const isAnalytics = match('/workspaces/analytics');
  const isBoards = match('/workspaces/boards');
  const isConfigure =
    match('/workspaces/configure') && !isRewards;
  const isCommunityEditor =
    (match('/community') || match('/boards')) && !isFeedback && !isRoadmap && !isChangelog;

  const anyMatch =
    isWaitlists ||
    isMembers ||
    isRewards ||
    isRewardEditor ||
    isAnalytics ||
    isBoards ||
    isBroadcast ||
    isBroadcastEditor ||
    isConfigure ||
    isCommunityEditor ||
    isFeedback ||
    isRoadmap ||
    isChangelog;
  const isHome = location === '/workspaces/home' || !anyMatch;

  return (
    <div className="relative h-full min-h-0 flex-1">
      <Pane active={isHome}><HomePage generatedAvatars /></Pane>
      <Pane active={isWaitlists}><WaitlistsPage /></Pane>
      <Pane active={isMembers}><MembersPage /></Pane>
      <Route path="/workspaces/members/:memberId">
        {() => (
          <Pane active={isMemberDetail}>
            <MemberDetailPage />
          </Pane>
        )}
      </Route>
      <Pane active={isRewards}><RewardsPage /></Pane>
      <Pane active={isAnalytics}><AnalyticsPage /></Pane>
      <Pane active={isBoards}><BoardsPage /></Pane>
      <Pane active={isBroadcast}><BroadcastPage /></Pane>
      <Pane active={isCommunityEditor}><CommunityEditorPage /></Pane>
      <Pane active={isFeedback}><CommunityFeedbackPage /></Pane>
      <Pane active={isRoadmap}><CommunityRoadmapPage /></Pane>
      <Pane active={isChangelog}><CommunityChangelogPage /></Pane>
      <Pane active={isConfigure}><ProjectSettingsPage /></Pane>

      <Route path="/workspaces/rewards/:id">
        {() => (
          <Pane active={isRewardEditor}>
            <RewardEditorPage />
          </Pane>
        )}
      </Route>
      <Route path="/workspaces/broadcast/:id">
        {() => (
          <Pane active={isBroadcastEditor}>
            <BroadcastEditorPage />
          </Pane>
        )}
      </Route>
    </div>
  );
}

export default function DemoApp() {
  const [queryClient] = useState(() => {
    const client = new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: Infinity,
          gcTime: Infinity,
          retry: false,
          refetchOnMount: false,
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
          refetchInterval: false,
          networkMode: 'offlineFirst',
        },
        mutations: { retry: false },
      },
    });
    seedDemoQueryClient(client);
    return client;
  });

  const [router] = useState(() => memoryLocation({ path: '/workspaces/home' }));
  const [stage, setStage] = useState<'collect' | 'live'>(DEMO_PROJECTS[0]?.stage ?? 'collect');

  // Prime the checklist's local-only "shared" flag before the home page
  // mounts so the demo opens with the public-link step already complete.
  useState(() => {
    try {
      window.localStorage.setItem(`waitimo:setup-shared:${DEMO_PROJECT_ID}`, '1');
    } catch {
      // Storage can be unavailable; the checklist simply stays unchecked.
    }
    return null;
  });

  const projectValue = useMemo<ProjectContextType>(
    () => ({
      projects: DEMO_PROJECTS.map((project) =>
        project.id === DEMO_PROJECT_ID ? { ...project, stage } : project,
      ),
      activeProjectId: DEMO_PROJECT_ID,
      activeProject: DEMO_PROJECTS[0] ? { ...DEMO_PROJECTS[0], stage } : null,
      setActiveProjectId: () => {},
      isLoading: false,
      isError: false,
      error: null,
      refetchProjects: () => {},
      updateProjectStage: setStage,
      switchingProject: false,
      switchingWsPhase: 'idle',
      switchingWsName: '',
    }),
    [stage],
  );

  // Installed during the first render, not in an effect: child effects (and
  // their queries) run before the parent's, so waiting for useEffect lets a
  // real API request escape with the demo fixture's project id.
  const uninstallGuardRef = useRef<(() => void) | null>(null);
  if (!uninstallGuardRef.current) {
    uninstallGuardRef.current = installDemoFetchGuard({ onStageChange: setStage });
  }

  useEffect(() => {
    setToastSilenced(true);
    return () => {
      uninstallGuardRef.current?.();
      uninstallGuardRef.current = null;
      setToastSilenced(false);
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <ProjectProvider value={projectValue}>
        <Router hook={router.hook}>
          <AppLayout embedded disableAccountNav>
            <DemoInteractionGuard>
              <DemoRoutes />
            </DemoInteractionGuard>
          </AppLayout>
        </Router>
      </ProjectProvider>
    </QueryClientProvider>
  );
}
