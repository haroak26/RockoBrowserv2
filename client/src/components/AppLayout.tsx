import React, { Suspense, useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { Loading01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from "@hugeicons/react";
import { SidebarContent } from '@/components/Sidebar';
import { MobileMenuButton } from '@/components/MobileMenuButton';
import { MobileAccountButton } from '@/components/MobileAccountButton';
import { CreateProjectPopup } from '@/components/CreateProjectPopup';
import { useProject } from '@/contexts/project-context';
import { useIsMobile } from '@/hooks/use-mobile';
import { canonicalRecentPath, recentPageLabel, useRecentPageTracking } from '@/hooks/use-recent-pages';
import { useMobileNav } from '@/contexts/mobile-nav-context';
import { cn } from '@/lib/utils';
import { PageSkeleton, pageSkeletonVariant } from '@/components/PageSkeleton';
import { prefetchAppRoutes } from '@/lib/route-preload';
import { FEATURE_FLAGS, useFeatureFlag } from '@/lib/feature-flags';

const SIDEBAR_W = 240;

/** Mobile header titles for the shared /workspaces/configure/:tab route. */
const CONFIGURE_PAGE_LABELS: Record<string, string> = {
  brand: 'Brand',
  domain: 'Domain',
  audience: 'Audience',
  access: 'Access',
  broadcast: 'Broadcast',
  billing: 'Billing',
  usage: 'Usage',
  rewards: 'Rewards',
  share: 'Share',
  developer: 'Dev',
  danger: 'Danger Zone',
};

/** Page-shaped fallback: the shell stays put while only the content loads. */
function MainContentFallback() {
  const [path] = useLocation();
  return <PageSkeleton variant={pageSkeletonVariant(path)} />;
}

export function AppLayout({
  children,
  subNav,
  embedded = false,
  disableAccountNav = false,
}: {
  children: React.ReactNode;
  subNav?: React.ReactNode;
  /** Renders the shell inside a fixed-height frame (landing demo) instead of full-viewport. */
  embedded?: boolean;
  /** Makes the account footer a silent no-op (landing demo has no account screens). */
  disableAccountNav?: boolean;
}) {
  const [locationPath] = useLocation();
  const { switchingProject, switchingWsPhase, switchingWsName } = useProject();
  const isMobile = useIsMobile();
  // Settings tabs all share /workspaces/configure; the mobile header should
  // name the open tab ("Brand", "Domain", …) instead of the generic settings
  // title.
  const configureTab = locationPath.startsWith('/workspaces/configure/')
    ? locationPath.slice('/workspaces/configure/'.length).split(/[/?#]/)[0]
    : null;
  const pageLabel =
    locationPath === '/workspaces/configure'
      ? CONFIGURE_PAGE_LABELS.brand
      : configureTab
        ? (CONFIGURE_PAGE_LABELS[configureTab] ?? recentPageLabel(configureTab))
        : recentPageLabel(canonicalRecentPath(locationPath));
  /**
   * Which nav the open mobile drawer shows, `null` when closed. The menu
   * follows the current page so editor, community and settings sidebars all
   * open on mobile; the avatar is the one deliberate shortcut to the account
   * nav.
   */
  const { mobileDrawer, setMobileDrawer } = useMobileNav();
  const [drawerClosing, setDrawerClosing] = useState(false);
  const drawerCloseTimer = useRef<number | null>(null);
  const drawerWasOpen = useRef(Boolean(mobileDrawer));
  const drawerOpening = Boolean(mobileDrawer) && !drawerWasOpen.current;
  drawerWasOpen.current = Boolean(mobileDrawer);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const canCreateWorkspace = useFeatureFlag(FEATURE_FLAGS.createWorkspace);

  // Record in-app visits for the home dashboard's Recent column. The landing
  // demo never records.
  useRecentPageTracking(!embedded);

  useEffect(() => {
    if (embedded) return;
    document.title = `${pageLabel} | Rocko`;
  }, [embedded, pageLabel]);

  useEffect(() => {
    if (embedded) return;
    prefetchAppRoutes();
  }, [embedded]);

  useEffect(() => {
    if (!mobileDrawer || !drawerCloseTimer.current) return;
    window.clearTimeout(drawerCloseTimer.current);
    drawerCloseTimer.current = null;
  }, [mobileDrawer]);

  useEffect(
    () => () => {
      if (drawerCloseTimer.current) window.clearTimeout(drawerCloseTimer.current);
    },
    [],
  );

  const closeMobileDrawer = () => {
    if (drawerClosing) return;
    setDrawerClosing(true);
    drawerCloseTimer.current = window.setTimeout(() => {
      setMobileDrawer(null);
      setDrawerClosing(false);
      drawerCloseTimer.current = null;
    }, 180);
  };

  return (
      <div className={cn('bg-background flex flex-col overflow-hidden', embedded ? 'h-full' : 'lds-app-shell h-dvh overscroll-none')}>
        {/* ── Body: sidebar + main ── */}
        <div className={cn('flex-1 min-h-0 flex', embedded ? 'overflow-hidden' : 'mobile-body-row')}>
          {/* Sidebar, desktop only */}
          {!isMobile && (
            <aside className="h-full shrink-0" style={{ width: SIDEBAR_W, minWidth: SIDEBAR_W }}>
              <SidebarContent
                location={locationPath}
                disableAccountNav={disableAccountNav}
                embedded={embedded}
                onNewProject={
                  embedded || !canCreateWorkspace
                    ? undefined
                    : () => setCreateProjectOpen(true)
                }
              />
            </aside>
          )}

          {/* Main content. min-w-0 is load-bearing: without it a page can
              force the whole column wider than the viewport (the widget
              snippet's long script URL did), clipping every page on mobile. */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {isMobile && (
              <div className="shrink-0 flex items-center h-[48px] pl-1.5 pr-4">
                <MobileMenuButton
                  label={pageLabel}
                  active={mobileDrawer === 'context'}
                  onOpen={() => setMobileDrawer('context')}
                />
                <div className="ml-auto shrink-0">
                  <MobileAccountButton
                    disabled={disableAccountNav || embedded}
                    onOpen={() => setMobileDrawer('account')}
                  />
                </div>
              </div>
            )}
            {subNav && (
              <div className="sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur">
                {subNav}
              </div>
            )}
            <main className="flex-1 min-w-0 min-h-0 md:overflow-hidden flex flex-col bg-page">
              <Suspense fallback={<MainContentFallback />}>
                {children}
              </Suspense>
            </main>
          </div>
        </div>

      {!embedded && switchingProject && (
        <div className="fixed inset-0 z-[9999] bg-background flex flex-col items-center justify-center gap-4">
              <HugeiconsIcon icon={ Loading01Icon } className="h-6 w-6 animate-spin text-foreground"  />
          <div className="text-center">
            {switchingWsPhase === 'logging-out' && (
              <>
                <p className="text-[16px] font-semibold text-foreground">Logging out of {switchingWsName}...</p>
                <p className="text-[12px] text-fg-muted font-medium mt-1.5">Closing your current workspace session</p>
              </>
            )}
            {switchingWsPhase === 'signing-in' && (
              <>
                <p className="text-[16px] font-semibold text-foreground">Signing into {switchingWsName}...</p>
                <p className="text-[12px] text-fg-muted font-medium mt-1.5">Authenticating your workspace connection</p>
              </>
            )}
          </div>
        </div>
      )}
      {/* Mobile sidebar overlay */}
      {isMobile && mobileDrawer && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className={cn(
              "absolute inset-0 bg-transparent backdrop-blur-sm",
              drawerClosing
                ? "animate-fade-out"
                : drawerOpening
                  ? "animate-fade-in"
                  : undefined,
            )}
            onClick={closeMobileDrawer}
          />
          <div
            className={cn(
              "relative flex h-full w-[240px] flex-col bg-sidebar-bg",
              drawerClosing
                ? "animate-slide-out-left"
                : drawerOpening
                  ? "animate-slide-in-left"
                  : undefined,
            )}
          >
            <div className="flex-1 min-h-0 overflow-hidden">
              <SidebarContent
                location={locationPath}
                disableAccountNav={disableAccountNav}
                embedded={embedded}
                navOverride={mobileDrawer === 'account' ? 'account' : undefined}
                onNavigate={closeMobileDrawer}
                onNewProject={embedded || !canCreateWorkspace ? undefined : () => {
                  setMobileDrawer(null);
                  setCreateProjectOpen(true);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {!embedded && canCreateWorkspace && (
        <>
          <CreateProjectPopup open={createProjectOpen} onClose={() => setCreateProjectOpen(false)} />
        </>
      )}
      </div>
  );
}
