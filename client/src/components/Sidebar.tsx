import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useSearchParams } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import {
  Home09Icon, Home10Icon, ShieldBanIcon, Analytics01Icon,
  AiContentGenerator01Icon, UserMultiple02Icon,
  SquareUserRoundIcon, UserAccountIcon,
  CreditCardIcon,
  Alert02Icon, BuildingIcon,
  UserGroup02Icon, MapIcon, Megaphone03Icon,
  InternetIcon, Settings01Icon, MailAdd01Icon, GiftIcon,
  Share08Icon, CodeXmlIcon,
  AuthorizedIcon, Notification01Icon, CommentAdd01Icon, DocumentCodeIcon, Activity01Icon,
  Add01Icon, Layers01Icon,
  ArrowLeft01Icon, ArrowRight01Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from "@hugeicons/react";
import { ProjectMark } from '@/components/ProjectMark';
import { useProject, type Project } from '@/contexts/project-context';
import { useLogout, usePlan, useUser } from '@/hooks/use-user';
import { useNotifications, useMarkNotificationsRead } from '@/hooks/use-notifications';
import { Button } from '@/components/button';
import { ModalCard } from '@/components/ds';
import { useEditorSaveState } from '@/hooks/use-editor-save-status';
import { SaveStatus } from '@/components/save-status';
import { InfoChipHover } from '@/components/info-chip';
import { CreatePostDialog } from '@/components/community/CreatePostDialog';
import { FEATURE_FLAGS, useFeatureFlag } from '@/lib/feature-flags';
import { prefetchRoute, prefetchRouteData } from '@/lib/route-preload';
import {
  isWaitlistEditorPath,
} from '@/components/waitlist/editor/config-nav';

function initials(name: string | null | undefined): string {
  const str = (name || '?').trim();
  const parts = str.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return str[0].toUpperCase();
}

/** Compact relative timestamp for the notifications feed. */
function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

type Tab = {
  id: string;
  label: string;
  icon?: typeof Home09Icon;
  /** Custom icon renderer for tabs that don't use a Hugeicons glyph. */
  renderIcon?: (className: string) => React.ReactNode;
  href: string | null;
  /** Visible but not yet available; the tab stays inert. */
  comingSoon?: boolean;
};

const HOME_TAB: Tab = { id: 'home', label: 'Home', icon: Home09Icon, href: '/workspaces/home' };
const WAITLIST_TAB: Tab = { id: 'waitlists', label: 'Waitlists', icon: AiContentGenerator01Icon, href: '/workspaces/waitlists' };
const MEMBERS_TAB: Tab = { id: 'members', label: 'Members', icon: UserMultiple02Icon, href: '/workspaces/members' };
const COMMUNITY_TAB: Tab = { id: 'community', label: 'Boards', icon: Home10Icon, href: '/workspaces/boards' };
const ROADMAP_TAB: Tab = { id: 'feedback-roadmap', label: 'Roadmap', icon: MapIcon, href: '/boards/roadmap' };
const CHANGELOG_TAB: Tab = { id: 'feedback-releases', label: 'Changelog', icon: Megaphone03Icon, href: '/boards/changelog' };
const ACCESS_TAB: Tab = { id: 'access', label: 'Access', icon: AuthorizedIcon, href: '/workspaces/configure/access' };
const BROADCAST_TAB: Tab = { id: 'broadcast', label: 'Broadcast', icon: MailAdd01Icon, href: '/workspaces/broadcast' };
const REWARDS_TAB: Tab = { id: 'rewards', label: 'Rewards', icon: GiftIcon, href: '/workspaces/rewards' };

/** Status glyphs for the live feedback pipeline. */
function StatusCircleIcon({
  fill = 0,
  dashed = false,
  className,
}: {
  fill?: number;
  dashed?: boolean;
  className?: string;
}) {
  const cx = 8;
  const cy = 8;
  const r = 6;
  if (fill >= 1) {
    return (
      <svg viewBox="0 0 16 16" width="16" height="16" className={className} aria-hidden="true">
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="currentColor"
          stroke="currentColor"
          strokeWidth={1.5}
        />
      </svg>
    );
  }
  const endAngle = fill * 2 * Math.PI;
  const x = cx + r * Math.sin(endAngle);
  const y = cy - r * Math.cos(endAngle);
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" className={className} aria-hidden="true">
      {fill > 0 && (
        <path
          d={`M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${fill > 0.5 ? 1 : 0} 1 ${x} ${y} Z`}
          fill="currentColor"
        />
      )}
      <circle
        cx={cx}
        cy={cy}
        r={r}
        stroke="currentColor"
        strokeWidth={1.5}
        strokeDasharray={dashed ? '2.5 2.5' : undefined}
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Live feedback pipeline: one tab per status. */
const FEEDBACK_STATUS_TABS: Tab[] = [
  { id: 'feedback-under_review', label: 'Under review', href: '/boards/feedback?status=under_review', renderIcon: (className) => <StatusCircleIcon className={className} dashed /> },
  { id: 'feedback-planned', label: 'Planned', href: '/boards/feedback?status=planned', renderIcon: (className) => <StatusCircleIcon className={className} fill={0.5} /> },
  { id: 'feedback-in_progress', label: 'In Progress', href: '/boards/feedback?status=in_progress', renderIcon: (className) => <StatusCircleIcon className={className} fill={0.75} /> },
  { id: 'feedback-shipped', label: 'Shipped', href: '/boards/feedback?status=shipped', renderIcon: (className) => <StatusCircleIcon className={className} fill={1} /> },
  { id: 'feedback-closed', label: 'Closed', href: '/boards/feedback?status=closed', renderIcon: (className) => <StatusCircleIcon className={className} /> },
];

/**
 * Collect keeps the waitlist front and centre; feedback, roadmap and the
 * changelog only appear after the workspace goes live. Live leads with the
 * boards and the feedback pipeline.
 */
const COLLECT_NAV_GROUPS: Tab[][] = [
  [HOME_TAB, MEMBERS_TAB, WAITLIST_TAB],
  [ACCESS_TAB, BROADCAST_TAB, REWARDS_TAB],
];

const LIVE_NAV_GROUPS: Tab[][] = [
  [HOME_TAB, COMMUNITY_TAB, WAITLIST_TAB],
  FEEDBACK_STATUS_TABS,
  [ROADMAP_TAB, CHANGELOG_TAB],
];

const ACCOUNT_NAV: { label: string; tabs: Tab[] }[] = [
  {
    label: 'Account',
    tabs: [
      { id: 'account-profile', label: 'Profile', href: '/account/profile', icon: SquareUserRoundIcon },
      { id: 'account-sessions', label: 'Sessions', href: '/account/sessions', icon: UserAccountIcon },
      { id: 'account-security', label: 'Security', href: '/account/security', icon: ShieldBanIcon },
    ],
  },
  {
    label: 'Data',
    tabs: [
      { id: 'account-data', label: 'Data & privacy', href: '/account/data', icon: DocumentCodeIcon },
      { id: 'account-audit', label: 'Activity', href: '/account/audit', icon: Activity01Icon },
    ],
  },
  {
    label: 'Danger Zone',
    tabs: [
      { id: 'account-actions', label: 'Danger zone', href: '/account/actions', icon: Alert02Icon },
    ],
  },
];

/** Workspace settings tabs shown in place of the main nav while settings are open. */
const PROJECT_NAV: { label: string; tabs: Tab[] }[] = [
  {
    label: 'Workspace',
    tabs: [
      { id: 'brand',   label: 'Brand',   href: null, icon: BuildingIcon },
      { id: 'domain',  label: 'Domain',  href: null, icon: InternetIcon },
      { id: 'billing', label: 'Billing', href: null, icon: CreditCardIcon },
      { id: 'usage',   label: 'Usage',   href: null, icon: Analytics01Icon },
      { id: 'tags',    label: 'Tags',    href: null, icon: Layers01Icon },
      { id: 'changelog', label: 'Changelog', href: null, icon: Megaphone03Icon },
    ],
  },
  {
    label: 'Access',
    tabs: [
      { id: 'access', label: 'Access', href: null, icon: AuthorizedIcon },
    ],
  },
  {
    label: 'Build',
    tabs: [
      { id: 'developer', label: 'Dev',  href: null, icon: CodeXmlIcon },
      { id: 'team',      label: 'Team', href: null, icon: UserGroup02Icon },
    ],
  },
  {
    label: 'More',
    tabs: [
      { id: 'share',  label: 'Share',       href: null, icon: Share08Icon },
      { id: 'danger', label: 'Danger Zone', href: null, icon: Alert02Icon },
    ],
  },
];

const PROJECT_TAB_IDS = new Set(PROJECT_NAV.flatMap((group) => group.tabs.map((tab) => tab.id)));

function useActiveTab(): string {
  const [location] = useLocation();
  if (location === '/workspaces/home') return 'home';
  if (location.startsWith('/workspaces/boards')) return 'community';
  if (location.startsWith('/workspaces/waitlists')) return 'waitlists';
  if (location.startsWith('/workspaces/members')) return 'members';
  if (location.startsWith('/boards/feedback')) return 'feedback-inbox';
  if (location.startsWith('/boards/roadmap')) return 'feedback-roadmap';
  if (location.startsWith('/boards/changelog')) return 'feedback-releases';
  if (location.startsWith('/boards')) return 'community';
  if (location.startsWith('/workspaces/configure/access')) return 'access';
  if (location.startsWith('/workspaces/broadcast')) return 'broadcast';
  if (location.startsWith('/workspaces/rewards')) return 'rewards';
  if (location.startsWith('/workspaces/configure')) return 'settings-workspace';
  if (location === '/workspace' || location.startsWith('/workspace/')) return 'home';
  if (location.startsWith('/account/profile')) return 'account-profile';
  if (location.startsWith('/account/sessions')) return 'account-sessions';
  if (location.startsWith('/account/security')) return 'account-security';
  if (location.startsWith('/account/mcp')) return 'account-mcp';
  if (location.startsWith('/account/api')) return 'account-api';
  if (location.startsWith('/account/connectors') || location.startsWith('/account/integrations')) return 'account-connectors';
  if (location.startsWith('/account/data')) return 'account-data';
  if (location.startsWith('/account/audit')) return 'account-audit';
  if (location.startsWith('/account/actions')) return 'account-actions';
  if (location.startsWith('/account')) return 'account-profile';
  return 'home';
}

function NavGroup({ first, children }: { first?: boolean; children: React.ReactNode }) {
  return (
    <div className={first ? undefined : 'mt-2'}>
      {!first && <div className="h-px bg-[hsl(var(--sidebar-hairline))] -mx-2" />}
      <div className="pt-2">
        {children}
      </div>
    </div>
  );
}

function TabRow({ tabs, activeTab, onNavigate, onAction }: { tabs: Tab[]; activeTab: string | string[]; onNavigate?: () => void; onAction?: (tabId: string) => void }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { activeProjectId } = useProject();
  const activeTabIds = Array.isArray(activeTab) ? activeTab : [activeTab];
  return (
    <div className="flex flex-col space-y-2">
      {tabs.map((tab) => {
        const isActive = activeTabIds.includes(tab.id);
        const Icon = tab.icon;
        const iconClass = cn(
          "shrink-0 transition-colors duration-100",
          isActive ? "text-fg-strong" : "text-fg-muted group-hover:text-foreground"
        );
        const content = (
          <>
            {tab.renderIcon
              ? tab.renderIcon(iconClass)
              : Icon && (
                  <HugeiconsIcon
                    icon={Icon}
                    size={16}
                    strokeWidth={2}
                    className={iconClass}
                  />
                )}
            <span
              className={cn(
                'truncate leading-snug transition-colors duration-100',
                isActive
                  ? 'font-medium text-fg-strong'
                  : 'font-medium text-fg-muted group-hover:text-foreground'
              )}
            >
              {tab.label}
            </span>
            {tab.comingSoon && (
              <span className="ml-auto shrink-0 rounded-full bg-surface-hover px-1.5 py-[2px] text-[9px] font-semibold uppercase tracking-[0.04em] text-fg-faint">
                Soon
              </span>
            )}
          </>
        );
        const classes = cn(
          'group flex items-center gap-2 h-[32px] px-2.5 rounded-[10px] text-[13px] select-none transition-colors duration-100',
          tab.comingSoon
            ? 'cursor-default opacity-70'
            : cn('cursor-pointer', isActive ? 'bg-sidebar-hover' : 'hover:bg-sidebar-hover')
        );
        const warm = () => {
          if (tab.comingSoon || !tab.href) return;
          prefetchRoute(tab.href);
          prefetchRouteData(queryClient, tab.href, activeProjectId);
        };
        return (
          <InfoChipHover key={tab.id} label={tab.label} className="flex w-full">
            <button
              type="button"
              onClick={() => {
                if (tab.comingSoon) return;
                if (tab.href) navigate(tab.href);
                else onAction?.(tab.id);
                onNavigate?.();
              }}
              onMouseEnter={warm}
              onFocus={warm}
              onTouchStart={warm}
              aria-current={isActive ? 'page' : undefined}
              aria-disabled={tab.comingSoon || undefined}
              className={cn(classes, 'w-full text-left border-none')}
            >
              {content}
            </button>
          </InfoChipHover>
        );
      })}
    </div>
  );
}

/** Auto-save state of the open editor, sectioned just above the account row. */
function EditorSaveRow() {
  const { active, dirty, saving, error, save } = useEditorSaveState();
  if (!active) return null;
  const label = saving ? 'Saving' : error ? "Couldn't save" : dirty ? 'Unsaved' : 'Saved';
  const detail = saving
    ? 'Storing your changes'
    : error
      ? 'Click the icon to retry'
      : dirty
        ? 'Saves automatically'
        : 'Everything is up to date';
  return (
    <div className="mt-3">
      <div className="h-px bg-[hsl(var(--sidebar-hairline))] -mx-2" />
      <div className="mt-2 flex items-center gap-2.5 p-2.5">
        <SaveStatus dirty={dirty} saving={saving} error={!!error} onSave={save ?? undefined} />
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'block truncate text-[12.5px] font-medium leading-tight',
              error ? 'text-danger' : 'text-foreground',
            )}
          >
            {label}
          </span>
          <span className="mt-0.5 block truncate text-[11px] leading-tight text-fg-muted">
            {detail}
          </span>
        </span>
      </div>
    </div>
  );
}

function StageToggle({ inSettingsNav = false }: { inSettingsNav?: boolean }) {
  const { activeProject, refetchProjects, updateProjectStage } = useProject();
  const { data: user } = useUser();
  const queryClient = useQueryClient();
  const [location, navigate] = useLocation();
  const [stage, setStage] = useState<"collect" | "live">(activeProject?.stage ?? "collect");
  const requestRef = useRef(0);

  useEffect(() => {
    setStage(activeProject?.stage ?? "collect");
  }, [activeProject?.id, activeProject?.stage]);

  if (!activeProject) return null;
  if (!["owner", "admin"].includes(activeProject.role)) return null;

  const change = (next: "collect" | "live") => {
    if (next === stage) return;
    const previous = stage;
    const projectsKey = ["/api/projects", user?.id ?? "signed-out"] as const;
    const previousProjects = queryClient.getQueryData<Project[]>(projectsKey);
    const requestId = ++requestRef.current;

    // Paint the new mode before the network call. The nav, Home and the
    // persisted query cache all read this value, so the switch is instant.
    setStage(next);
    updateProjectStage?.(next);
    queryClient.setQueryData<Project[]>(projectsKey, (current) =>
      current?.map((project) =>
        project.id === activeProject.id ? { ...project, stage: next } : project,
      ),
    );

    // Access is a main-nav page in Collect but a settings page in Live. Keep
    // the mode switch on a main page instead of letting the sidebar jump into
    // the settings nav automatically.
    if (!inSettingsNav && next === "live" && location.startsWith("/workspaces/configure/access")) {
      navigate("/workspaces/home");
    } else if (inSettingsNav && next === "collect" && location.startsWith("/workspaces/configure/access")) {
      // Access is a main-nav page in Collect. Keep the user inside Settings
      // when they slide from Live, rather than bouncing them into main nav.
      navigate("/workspaces/configure");
    }

    // Persist in the background. The toggle is already settled locally; a
    // failed latest request rolls the UI back, older responses are ignored.
    void fetch(`/api/projects/${activeProject.id}/stage`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: next }),
    })
      .then((res) => {
        if (!res.ok) throw new Error("stage update failed");
        if (requestId === requestRef.current) void refetchProjects();
      })
      .catch(() => {
        if (requestId !== requestRef.current) return;
        setStage(previous);
        updateProjectStage?.(previous);
        if (previousProjects) {
          queryClient.setQueryData(projectsKey, previousProjects);
        } else {
          void queryClient.invalidateQueries({ queryKey: projectsKey });
        }
      });
  };

  return (
    <div className="mt-2 px-0 pb-2">
      <div className="relative flex items-center rounded-full border border-sidebar-hairline bg-card p-0.5">
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-full bg-foreground shadow-[0_1px_2px_rgba(0,0,0,0.16)]",
            "transition-transform duration-150 ease-spring will-change-transform motion-reduce:transition-none",
            stage === "live" ? "translate-x-full" : "translate-x-0",
          )}
        />
        {(["collect", "live"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={stage === option}
            onClick={() => void change(option)}
            title={option === "collect" ? "Collect first members" : "Live product"}
            className={cn(
              "relative z-10 h-[28px] flex-1 rounded-full px-2 text-[11.5px] capitalize transition-colors duration-150",
              stage === option
                ? "font-semibold text-background"
                : "font-medium text-fg-muted hover:text-foreground",
            )}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

function AccountFooter({
  user,
  userLoading,
  onNavigate,
  disableAccountNav,
}: {
  user?: {
    displayName?: string | null;
    username?: string | null;
    email?: string | null;
    avatarUrl?: string | null;
  } | null;
  userLoading?: boolean;
  onNavigate?: () => void;
  disableAccountNav?: boolean;
}) {
  const [location, navigate] = useLocation();
  const rawName =
    user?.displayName?.trim() || user?.email?.split('@')[0] || user?.username || 'Account';
  // First and second name only, so the row stays readable beside the split
  // utility buttons.
  const nameParts = rawName.split(/\s+/).filter(Boolean);
  const accountName = nameParts.slice(0, 2).join(' ') || 'Account';
  // Plans are per workspace now, so the account row shows the username instead.
  const accountHandle = user?.username || user?.email || '';
  const onAccountPage = location.startsWith('/account');
  /* Hovering Docs lights the whole split pair (like the workspace settings
     side); hovering Feedback alone lights only itself. */
  const [docsHover, setDocsHover] = useState(false);
  return (
    <div>
      <div className="h-px bg-[hsl(var(--sidebar-hairline))] -mx-2" />
      <div className="pt-2">
        {/* Mirrors the workspace header: the account block hugs its content
            while the utility buttons stay pinned right and stretch to the
            block's height. Slightly taller than the header because the avatar
            sits at the full two-line text height. */}
        <div className="flex w-full select-none items-stretch gap-0.5">
          <button
            type="button"
            onClick={() => {
              if (disableAccountNav) return;
              onNavigate?.();
              navigate('/account/profile');
            }}
            aria-disabled={disableAccountNav || undefined}
            className={cn(
              /* Concentric with the avatar: the highlight keeps a constant 6px
                 gap around the 8px-rounded picture, so its corners round at
                 8 + 6 = 14px. */
              'flex min-w-0 items-center gap-2 rounded-[14px] border-none py-1.5 pl-1.5 pr-2 text-left transition-colors duration-100',
              disableAccountNav ? 'cursor-default' : 'cursor-pointer',
              onAccountPage
                ? 'bg-sidebar-hover'
                : 'bg-transparent hover:bg-sidebar-hover active:bg-sidebar-hover',
            )}
          >
            {userLoading ? (
              <span className="skeleton h-[30px] w-[30px] shrink-0 rounded-[8px]" />
            ) : user?.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={accountName}
                className="h-[30px] w-[30px] shrink-0 rounded-[8px] object-cover"
              />
            ) : (
              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] bg-foreground text-[12px] font-bold text-background">
                {initials(accountName)}
              </span>
            )}
            {/* 15 + 1 + 14 = 30px of line boxes, exactly the avatar's height,
                so the name's top and the handle's bottom line up with it. */}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-sans text-[12.5px] font-semibold leading-[15px] text-foreground">
                {accountName}
              </span>
              <span className="mt-px block truncate font-sans text-[10.5px] font-medium leading-[14px] text-fg-muted">
                {accountHandle}
              </span>
            </span>
          </button>

          {/* Keeps the utility buttons pinned to the right while the account
              block hugs its content. */}
          <div aria-hidden className="min-w-0 flex-1" />

          {/* Feedback + Docs are one split pair, exactly like the workspace
              bell + gear: sharp inner corners, the same 1px hairline, and the
              avatar's 8px rounding. Hovering Docs lights the whole pair;
              hovering Feedback alone lights only itself. Both stretch to the
              account block's height. */}
          <a
            href="https://community.askrocko.com"
            target="_blank"
            rel="noopener noreferrer"
            title="Feedback"
            aria-label="Feedback community"
            aria-disabled={disableAccountNav || undefined}
            onClick={(event) => {
              if (disableAccountNav) event.preventDefault();
            }}
            className={cn(
              'grid w-[42px] shrink-0 place-items-center rounded-l-[14px] border-none no-underline transition-colors duration-100 hover:bg-sidebar-hover hover:text-foreground',
              docsHover ? 'bg-sidebar-hover text-foreground' : 'text-fg-muted',
              disableAccountNav ? 'cursor-default' : 'cursor-pointer',
            )}
          >
            <HugeiconsIcon icon={CommentAdd01Icon} size={16} strokeWidth={2} />
          </a>
          <button
            type="button"
            onClick={() => {
              if (disableAccountNav) return;
              onNavigate?.();
              navigate('/docs');
            }}
            onMouseEnter={() => setDocsHover(true)}
            onMouseLeave={() => setDocsHover(false)}
            aria-disabled={disableAccountNav || undefined}
            title="Docs"
            aria-label="Documentation"
            className={cn(
              'grid -ml-px w-[42px] shrink-0 place-items-center rounded-r-[14px] border-none transition-colors duration-100 hover:bg-sidebar-hover hover:text-foreground',
              docsHover ? 'bg-sidebar-hover text-foreground' : 'text-fg-muted',
              disableAccountNav ? 'cursor-default' : 'cursor-pointer',
            )}
          >
            <HugeiconsIcon icon={DocumentCodeIcon} size={16} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function SidebarContent({ location: _location, onNavigate, collapsed, disableAccountNav, navOverride, onNewProject, embedded }: { location: string; onNavigate?: () => void; collapsed?: boolean; disableAccountNav?: boolean; /** Mobile drawer: the avatar forces the account nav; when omitted the nav follows the current page. */ navOverride?: 'main' | 'account'; onNewProject?: () => void; embedded?: boolean }) {
  const activeTab = useActiveTab();
  const [searchParams] = useSearchParams();
  const feedbackStatusTab =
    _location.startsWith('/boards/feedback') && searchParams.get('status')
      ? `feedback-${searchParams.get('status')}`
      : '';
  const [, navigate] = useLocation();
  const logout = useLogout();
  const canEditWorkspace = useFeatureFlag(FEATURE_FLAGS.editWorkspace);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [postComposerOpen, setPostComposerOpen] = useState(false);
  const { projects, activeProject, activeProjectId, setActiveProjectId } = useProject();
  /**
   * The nav follows the workspace's real lifecycle: Collect is the waitlist
   * workspace, Live is the shipped product. It never fakes the environment on
   * the client.
   */
  const isAccountPage = activeTab.startsWith('account-');
  const isEditorPage = isWaitlistEditorPath(_location);
  const isMembersSettingsPage =
    activeProject?.stage === 'live' && _location.startsWith('/workspaces/members');
  const isBroadcastSettingsPage =
    activeProject?.stage === 'live' && _location.startsWith('/workspaces/broadcast');
  const isProjectPage =
    isMembersSettingsPage ||
    isBroadcastSettingsPage ||
    (_location.startsWith('/workspaces/configure') &&
      !(activeProject?.stage !== 'live' && _location.startsWith('/workspaces/configure/access')));
  const requestedProjectTab =
    _location.startsWith('/workspaces/configure/')
      ? _location.slice('/workspaces/configure/'.length).split('/')[0]
      : null;
  // "stacks" was the old name of the Tags tab; keep old links highlighting it.
  const normalizedProjectTab = requestedProjectTab === 'stacks' ? 'tags' : requestedProjectTab;
  const projectTab = isMembersSettingsPage
    ? 'members'
    : isBroadcastSettingsPage
      ? 'broadcast'
      : normalizedProjectTab && PROJECT_TAB_IDS.has(normalizedProjectTab)
        ? normalizedProjectTab
        : 'brand';
  /**
   * Which nav the sidebar shows. Settings swaps in its own tabs; everywhere
   * else uses the 2.0 main nav. The mobile avatar opens the account nav.
   */
  const navMode: 'account' | 'project' | 'main' =
    navOverride ??
    (isAccountPage ? 'account' : isProjectPage ? 'project' : 'main');
  const isSubNav = navMode !== 'main';
  const canWriteCommunity = Boolean(
    activeProject && ['owner', 'admin', 'editor'].includes(activeProject.role),
  );
  const showPostButton = navMode === 'main' && canWriteCommunity;
  const { data: planInfo } = usePlan(activeProjectId);
  const projectNavGroups =
    activeProject?.stage === 'live'
      ? (() => {
          const accessGroup = PROJECT_NAV.find((group) =>
            group.tabs.some((tab) => tab.id === 'access'),
          );
          const groupsWithoutAccess = PROJECT_NAV.filter(
            (group) => !group.tabs.some((tab) => tab.id === 'access'),
          );
          return [
            groupsWithoutAccess[0],
            {
              label: 'People',
              tabs: [MEMBERS_TAB, BROADCAST_TAB, ...(accessGroup?.tabs ?? [])],
            },
            ...groupsWithoutAccess.slice(1),
          ];
        })()
      : PROJECT_NAV.map((group) => ({
          ...group,
          tabs: group.tabs.filter((tab) => tab.id !== 'access'),
        })).filter((group) => group.tabs.length > 0);
  const { data: user, isLoading: userLoading } = useUser();
  const { data: notificationsData } = useNotifications();
  const markRead = useMarkNotificationsRead();
  const notifications = notificationsData?.notifications ?? [];
  const unreadCount = notificationsData?.unreadCount ?? 0;
  const [wsOpen, setWsOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  /** Remount counter so the bell re-triggers its ring on every click. */
  const [bellRing, setBellRing] = useState(0);
  /** Gear angle in degrees; -90 while on the settings page. */
  const [gearRotation, setGearRotation] = useState(isProjectPage ? -90 : 0);

  /* The shell is persistent now, so the current angle is already on screen.
     One state change per enter/leave lets CSS play the quarter-turn. */
  useEffect(() => {
    setGearRotation(isProjectPage ? -90 : 0);
  }, [isProjectPage]);

  /* The split segment shows the menu chevron on the main nav and the Back
     control on sub-nav pages. The persistent shell lets the width and
     crossfade transition play from the state that is already rendered. */
  const rowExpandedTarget = isSubNav;
  const [rowExpanded, setRowExpanded] = useState(isSubNav);
  useEffect(() => {
    setRowExpanded(rowExpandedTarget);
  }, [rowExpandedTarget]);
  /** Hovering the gear lights the whole bell + gear pair. */
  const [gearHover, setGearHover] = useState(false);
  const settingsGroupActive = isProjectPage || gearHover;
  const [wsFlyoutOpen, setWsFlyoutOpen] = useState(false);
  const [flyoutPos, setFlyoutPos] = useState<{ top: number; left: number } | null>(null);
  const allWsBtnRef = useRef<HTMLButtonElement | null>(null);
  const wsMenuRef = useRef<HTMLDivElement | null>(null);
  const flyoutRef = useRef<HTMLDivElement | null>(null);
  const flyoutCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelFlyoutClose = () => {
    if (flyoutCloseTimer.current) {
      clearTimeout(flyoutCloseTimer.current);
      flyoutCloseTimer.current = null;
    }
  };

  const scheduleFlyoutClose = () => {
    cancelFlyoutClose();
    flyoutCloseTimer.current = setTimeout(() => setWsFlyoutOpen(false), 180);
  };

  const openWsFlyout = () => {
    const btn = allWsBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    // Align the flyout's top edge with the workspace dropdown it belongs to,
    // not with the "All Workspaces" row inside it.
    const menuTop = wsMenuRef.current?.getBoundingClientRect().top ?? rect.top - 4;
    setFlyoutPos({ top: menuTop, left: rect.right + 8 });
    setWsFlyoutOpen(true);
  };

  useEffect(() => {
    if (!wsFlyoutOpen || !flyoutPos || !flyoutRef.current || !allWsBtnRef.current) return;
    const width = flyoutRef.current.offsetWidth;
    const vw = window.innerWidth;
    let left = flyoutPos.left;
    if (left + width > vw - 8) {
      const btnRect = allWsBtnRef.current.getBoundingClientRect();
      left = Math.max(8, btnRect.left - width - 8);
    }
    setFlyoutPos((p) => (p && p.left === left ? p : p ? { ...p, left } : p));
  }, [wsFlyoutOpen, flyoutPos]);

  useEffect(() => {
    if (!wsFlyoutOpen) return;
    const close = () => setWsFlyoutOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [wsFlyoutOpen]);

  /* Compact project row: the name area opens the switcher, the chevron rides
     with the name, and on sub-nav pages the row (plus the trailing Back
     button) heads back to the main navigation. */
  const handleProjectRowClick = () => {
    if (isSubNav) {
      setWsOpen(false);
      setWsFlyoutOpen(false);
      setNotifOpen(false);
      onNavigate?.();
      navigate(isEditorPage ? '/workspaces/waitlists' : '/workspaces/home');
      return;
    }
    setNotifOpen(false);
    setWsOpen((current) => !current);
  };

  const openProjectSettings = () => {
    setWsOpen(false);
    setWsFlyoutOpen(false);
    setNotifOpen(false);
    onNavigate?.();
    // The gear toggles settings: clicking it again closes the settings nav
    // and heads home, so it retracts the same way leaving does.
    navigate(isProjectPage ? '/workspaces/home' : '/workspaces/configure');
  };

  if (collapsed) return null;

  return (
    <div className="h-full bg-sidebar-bg border-r border-[hsl(var(--sidebar-hairline))] flex flex-col">
      {/* Project selector, logo with the name and plan stacked exactly to its
          height, then a split-off chevron segment (sharp inner corners, rounded
          outer ones) and the utility icons. The square icon buttons set the row
          height and every box stretches to it, so they all match. */}
      <div className="relative shrink-0 px-2 pt-2">
        <div className="flex w-full select-none items-stretch gap-0.5">
          <button
            type="button"
            onClick={handleProjectRowClick}
            aria-label={isEditorPage ? 'Back to waitlists' : isSubNav ? 'Back to main navigation' : 'Select workspace'}
            aria-expanded={isSubNav ? undefined : wsOpen}
            className={cn(
              /* Hugs its content (shrinking when the name is long) so the
                 segment sits right up against the workspace block; the extra
                 right padding keeps the chevron from crowding the name. */
              'peer flex min-w-0 cursor-pointer items-center gap-2 rounded-l-[10px] border-none pl-[7px] pr-2.5 text-left transition-colors duration-100',
              wsOpen && !isSubNav ? 'bg-sidebar-hover' : 'bg-transparent hover:bg-sidebar-hover',
            )}
          >
            {activeProject?.logoUrl ? (
              <img
                src={activeProject.logoUrl}
                alt={activeProject.name}
                className="h-[22px] w-[22px] shrink-0 rounded-[6px] object-cover"
              />
            ) : (
              <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] bg-foreground text-[10px] font-bold text-background">
                {initials(activeProject?.name)}
              </span>
            )}
            {/* 12 + 10 = 22px of line boxes, exactly the logo's height, so the
                name's top and the plan's bottom line up with the image. */}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-semibold leading-[12px] text-foreground">
                {activeProject?.name ?? 'Select workspace'}
              </span>
              <span className="block truncate text-[10px] font-medium leading-[10px] text-fg-muted">
                {planInfo?.limits.label ?? 'Free'} plan
              </span>
            </span>
          </button>

          {/* The split segment: the switcher chevron in the main nav, and the
              same slot (and hover) carries the Back control on workspace
              sub-nav pages. The width animates between the two so entering/
              leaving a sub-nav crossfades smoothly instead of swapping.
              peer-hover lights it while the workspace half is hovered, hovering
              only the segment leaves the workspace half alone. -ml-px keeps the
              split hairline. */}
          <div
            className={cn(
              'relative -ml-px shrink-0 cursor-pointer overflow-hidden rounded-r-[10px] transition-[width,background-color,color] duration-300 ease-spring',
              rowExpanded ? 'w-[48px]' : 'w-6',
              wsOpen && !rowExpanded
                ? 'bg-sidebar-hover text-foreground'
                : 'text-fg-muted hover:bg-sidebar-hover hover:text-foreground peer-hover:bg-sidebar-hover peer-hover:text-foreground',
            )}
          >
            <button
              type="button"
              onClick={handleProjectRowClick}
              aria-label="Workspace menu"
              aria-expanded={isSubNav ? undefined : wsOpen}
              tabIndex={isSubNav ? -1 : undefined}
              className={cn(
                'absolute inset-0 flex cursor-pointer items-center justify-center border-none bg-transparent transition-opacity duration-300 ease-spring',
                rowExpanded
                  ? 'pointer-events-none opacity-0'
                  : 'delay-75',
              )}
            >
              <HugeiconsIcon
                icon={ArrowRight01Icon}
                size={14}
                strokeWidth={2}
                aria-hidden
                className={cn('transition-transform duration-200', wsOpen && 'rotate-90')}
              />
            </button>
            <button
              type="button"
              onClick={handleProjectRowClick}
              aria-label="Back"
              tabIndex={isSubNav ? undefined : -1}
              className={cn(
                'absolute inset-y-0 right-0 flex w-[48px] cursor-pointer items-center justify-center gap-0.5 border-none bg-transparent transition-opacity duration-300 ease-spring',
                rowExpanded
                  ? 'delay-75'
                  : 'pointer-events-none opacity-0',
              )}
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} size={11} strokeWidth={2} />
              <span className="text-[10.5px] font-medium leading-none">Back</span>
            </button>
          </div>

          {/* Keeps the utility icons pinned to the right while the workspace
              block hugs its content. */}
          <div aria-hidden className="min-w-0 flex-1" />

          {/* Bell + gear are one split pair: sharp inner corners and the same
              1px hairline as the workspace control. Hovering (or being on) the
              settings side lights the whole pair; the bell side only lights
              itself. */}
          <button
            type="button"
            onClick={() => {
              setWsOpen(false);
              setWsFlyoutOpen(false);
              const next = !notifOpen;
              setNotifOpen(next);
              setBellRing((ring) => ring + 1);
              if (next && unreadCount > 0) markRead.mutate();
            }}
            aria-label="Notifications"
            aria-expanded={notifOpen}
            title="Notifications"
            className={cn(
              'relative grid h-[36px] w-[36px] shrink-0 cursor-pointer place-items-center rounded-l-[10px] border-none transition-colors duration-100 hover:bg-sidebar-hover hover:text-foreground',
              notifOpen || settingsGroupActive
                ? 'bg-sidebar-hover text-foreground'
                : 'bg-transparent text-fg-muted',
            )}
          >
            <HugeiconsIcon
              key={bellRing}
              icon={Notification01Icon}
              size={16}
              strokeWidth={2}
              className={cn(bellRing > 0 && 'origin-top animate-bell-ring')}
            />
            {unreadCount > 0 && (
              <span
                aria-hidden
                className="absolute right-[7px] top-[7px] h-1.5 w-1.5 rounded-full bg-brand ring-2 ring-[hsl(var(--sidebar-bg))]"
              />
            )}
          </button>

          <button
            type="button"
            onClick={openProjectSettings}
            onMouseEnter={() => setGearHover(true)}
            onMouseLeave={() => setGearHover(false)}
            aria-label="Workspace settings"
            title="Workspace settings"
            className={cn(
              'grid -ml-px h-[36px] w-[36px] shrink-0 cursor-pointer place-items-center rounded-r-[10px] border-none transition-colors duration-100 hover:bg-sidebar-hover hover:text-foreground',
              isProjectPage || gearHover
                ? 'bg-sidebar-hover text-foreground'
                : 'bg-transparent text-fg-muted',
            )}
          >
            <HugeiconsIcon
              icon={Settings01Icon}
              size={16}
              strokeWidth={2}
              className="origin-center transition-transform duration-turn ease-turn"
              style={{ transform: `rotate(${gearRotation}deg)` }}
            />
          </button>

        </div>

        {wsOpen && !isSubNav && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => { setWsOpen(false); setWsFlyoutOpen(false); }} />
            <div
              ref={wsMenuRef}
              className="absolute left-2 right-2 top-[calc(100%+6px)] z-20 bg-background border border-border rounded-[14px] p-1 flex flex-col gap-1 shadow-md"
            >
              <div
                className="relative"
                onMouseEnter={cancelFlyoutClose}
                onMouseLeave={scheduleFlyoutClose}
              >
                <button
                  ref={allWsBtnRef}
                  onClick={openWsFlyout}
                  onMouseEnter={openWsFlyout}
                  onMouseLeave={scheduleFlyoutClose}
                  className={`flex w-full items-center px-2 py-1.5 rounded-[8px] text-[12.5px] font-medium text-fg-soft transition-colors border-none cursor-pointer text-left ${
                    wsFlyoutOpen ? 'bg-[hsl(var(--stone))]' : 'hover:bg-[hsl(var(--stone))]'
                  }`}
                >
                  All Workspaces
                </button>
                {wsFlyoutOpen && flyoutPos && createPortal(
                  <div
                    ref={flyoutRef}
                    onMouseEnter={cancelFlyoutClose}
                    onMouseLeave={scheduleFlyoutClose}
                    className="fixed z-[100] min-w-[170px] bg-background border border-border rounded-[14px] p-1 flex flex-col gap-1 shadow-md"
                    style={{ top: flyoutPos.top, left: flyoutPos.left }}
                  >
                    {projects.map((ws) => (
                      <button
                        key={ws.id}
                        onClick={() => {
                          setActiveProjectId(ws.id);
                          setWsOpen(false);
                          setWsFlyoutOpen(false);
                          onNavigate?.();
                        }}
                        className={`flex w-full items-center gap-2 px-2 py-1.5 rounded-[8px] text-[12.5px] font-medium text-fg-soft text-left transition-colors border-none cursor-pointer ${
                          ws.id === activeProjectId ? 'bg-[hsl(var(--stone))]' : 'hover:bg-[hsl(var(--stone))]'
                        }`}
                      >
                        <ProjectMark name={ws.name} logoUrl={ws.logoUrl} size={20} />
                        <span className="flex-1 min-w-0 truncate">{ws.name}</span>
                      </button>
                    ))}
                    {onNewProject && (
                      <>
                        <div className="h-px bg-[hsl(var(--sidebar-hairline))] mx-1.5 my-0.5" />
                        <button
                          onClick={() => {
                            setWsOpen(false);
                            setWsFlyoutOpen(false);
                            onNavigate?.();
                            onNewProject?.();
                          }}
                          className="flex w-full items-center gap-2 px-2 py-1.5 rounded-[8px] text-[12.5px] font-medium text-fg-soft hover:bg-[hsl(var(--stone))] transition-colors border-none bg-transparent cursor-pointer text-left"
                        >
                          Add Workspace
                        </button>
                      </>
                    )}
                  </div>,
                  document.body
                )}
              </div>
              {canEditWorkspace && (
                <button
                  onClick={() => {
                    setWsOpen(false);
                    setWsFlyoutOpen(false);
                    onNavigate?.();
                    navigate('/workspaces/configure');
                  }}
                  className="flex w-full items-center gap-2 px-2 py-1.5 rounded-[8px] text-[12.5px] font-medium text-fg-soft hover:bg-[hsl(var(--stone))] transition-colors border-none bg-transparent cursor-pointer text-left"
                >
                  Edit Workspace
                </button>
              )}
              {onNewProject && (
                <>
                  <div className="h-px bg-[hsl(var(--sidebar-hairline))] mx-1.5 my-0.5" />
                  <button
                    onClick={() => {
                      setWsOpen(false);
                      onNavigate?.();
                      onNewProject?.();
                    }}
                    className="flex w-full items-center gap-2 px-2 py-1.5 rounded-[8px] text-[12.5px] font-medium text-fg-soft hover:bg-[hsl(var(--stone))] transition-colors border-none bg-transparent cursor-pointer text-left"
                  >
                    Add Workspace
                  </button>
                </>
              )}
            </div>
          </>
        )}

        {/* Notifications, the live feed. Opening marks everything read. */}
        {notifOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setNotifOpen(false)} />
            <div className="absolute left-2 right-2 top-[calc(100%+6px)] z-20 flex max-h-[380px] flex-col overflow-hidden rounded-[14px] border border-border bg-background p-1.5 shadow-md">
              <div className="flex shrink-0 items-center justify-between gap-2 px-1.5 pb-3 pt-1.5">
                <span className="font-sans text-[13px] font-medium leading-none text-foreground">Notifications</span>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-brand/10 px-2 py-0.5 text-[10.5px] font-medium leading-none text-brand">
                    {unreadCount} new
                  </span>
                )}
              </div>
              <div className="-mx-1.5 h-px shrink-0 bg-[hsl(var(--sidebar-hairline))]" />
              {notifications.length === 0 ? (
                <div className="flex flex-col items-center gap-1 px-3 pb-5 pt-5 text-center">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-[hsl(var(--stone))] text-[hsl(var(--stone-ink))]">
                    <HugeiconsIcon icon={Notification01Icon} size={16} strokeWidth={1.8} />
                  </span>
                  <p className="mt-1.5 text-[12.5px] font-medium text-foreground">You&rsquo;re all caught up</p>
                  <p className="max-w-[220px] text-[11.5px] font-normal leading-relaxed text-fg-muted">
                    Updates about your waitlists, members and team will appear here.
                  </p>
                </div>
              ) : (
                <div className="min-h-0 flex-1 divide-y divide-[hsl(var(--sidebar-hairline))] overflow-y-auto">
                  {notifications.map((notification) => {
                    const icon =
                      notification.type === 'subscriber'
                        ? UserMultiple02Icon
                        : notification.type === 'member'
                          ? UserGroup02Icon
                          : Notification01Icon;
                    return (
                      <button
                        key={notification.id}
                        type="button"
                        onClick={() => {
                          if (notification.href) {
                            setNotifOpen(false);
                            onNavigate?.();
                            navigate(notification.href);
                          }
                        }}
                        className={cn(
                          'group flex w-full items-start gap-3 border-none bg-transparent px-2 py-2.5 text-left transition-colors',
                          notification.href && 'cursor-pointer hover:bg-surface-hover/70',
                          !notification.readAt && 'bg-surface-hover/30',
                        )}
                      >
                        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-[8px] bg-[hsl(var(--stone))] text-[hsl(var(--stone-ink))]">
                          <HugeiconsIcon icon={icon} size={13} strokeWidth={1.9} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start justify-between gap-3">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={cn(
                                  'truncate text-[12.5px] leading-snug',
                                  notification.readAt
                                    ? 'font-medium text-fg-soft'
                                    : 'font-medium text-foreground',
                                )}
                              >
                                {notification.title}
                              </span>
                              {!notification.readAt && (
                                <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                              )}
                            </span>
                            <span className="shrink-0 pt-px text-[10px] font-normal leading-none text-fg-faint">
                              {timeAgo(notification.createdAt)}
                            </span>
                          </span>
                          {notification.body && (
                            <span className="mt-1 line-clamp-2 block text-[11.5px] font-normal leading-relaxed text-fg-muted">
                              {notification.body}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      <div className="shrink-0 mt-2 h-px bg-[hsl(var(--sidebar-hairline))]" />

      {/* Navigation tabs */}
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none px-2 pb-2 flex flex-col">
        {navMode === 'account' ? (
          <>
            <div className="flex flex-col flex-1">
              {ACCOUNT_NAV.map((group, i) => (
                <NavGroup key={group.label} first={i === 0}>
                  <TabRow
                    tabs={group.tabs}
                    activeTab={activeTab}
                    onNavigate={onNavigate}
                    onAction={(tabId) => {
                      if (tabId === 'account-signout') setSignOutOpen(true);
                    }}
                  />
                </NavGroup>
              ))}
            </div>
            <AccountFooter user={user} userLoading={userLoading} onNavigate={onNavigate} disableAccountNav={disableAccountNav} />
          </>
        ) : navMode === 'project' ? (
          <>
            <div className="flex flex-col flex-1">
              {projectNavGroups.map((group, i) => (
                <NavGroup key={group.label} first={i === 0}>
                  <TabRow
                    tabs={group.tabs}
                    activeTab={projectTab}
                    onNavigate={onNavigate}
                    onAction={(tabId) =>
                      navigate(tabId === 'brand' ? '/workspaces/configure' : `/workspaces/configure/${tabId}`)
                    }
                  />
                </NavGroup>
              ))}
              <div className="flex-1" />
              <StageToggle inSettingsNav />
            </div>
            <AccountFooter user={user} userLoading={userLoading} onNavigate={onNavigate} disableAccountNav={disableAccountNav} />
          </>
        ) : (
          <div className="flex flex-col flex-1">
            {(activeProject?.stage === 'live' ? LIVE_NAV_GROUPS : COLLECT_NAV_GROUPS).map(
              (group, index) => (
                <NavGroup key={index} first={index === 0}>
                  <TabRow
                    tabs={group}
                    activeTab={[activeTab, feedbackStatusTab]}
                    onNavigate={onNavigate}
                  />
                  {index === 0 && showPostButton && (
                    <button
                      type="button"
                      onClick={() => {
                        if (embedded) return;
                        if (activeProject?.stage === 'live') {
                          setPostComposerOpen(true);
                          return;
                        }
                        onNavigate?.();
                        navigate('/boards/updates');
                      }}
                      className={cn(
                        'group mt-2 flex h-[32px] w-full cursor-pointer select-none items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] font-medium transition-colors duration-100',
                        _location.startsWith('/boards/updates')
                          ? 'bg-brand text-brand-foreground'
                          : 'text-brand hover:bg-sidebar-hover',
                      )}
                    >
                      <HugeiconsIcon
                        icon={Add01Icon}
                        size={16}
                        strokeWidth={2}
                        className={cn(
                          'shrink-0 transition-colors duration-100',
                          _location.startsWith('/boards/updates')
                            ? 'text-brand-foreground'
                            : 'text-brand',
                        )}
                      />
                      <span className="truncate leading-snug">
                        {activeProject?.stage === 'live' ? 'Create Post' : 'Create Update'}
                      </span>
                    </button>
                  )}
                </NavGroup>
              ),
            )}
            <div className="flex-1" />
            <StageToggle />
            <AccountFooter user={user} userLoading={userLoading} onNavigate={onNavigate} disableAccountNav={disableAccountNav} />
          </div>
        )}
      </div>

      <CreatePostDialog
        open={postComposerOpen}
        onClose={() => {
          setPostComposerOpen(false);
          onNavigate?.();
        }}
        projectId={activeProjectId}
        workspaceSlug={activeProject?.slug}
      />

      <ModalCard
        open={signOutOpen}
        onClose={() => setSignOutOpen(false)}
        size="sm"
        title="Sign out?"
        description="This ends your session on this device and you will need to sign in again. If you clicked by accident, cancel and you stay signed in."
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={logout.isPending}
              onClick={() => setSignOutOpen(false)}
            >
              Cancel
            </Button>
            <Button
              design="pill"
              size="sm"
              type="button"
              isLoading={logout.isPending}
              onClick={() => logout.mutate()}
            >
              Sign out
            </Button>
          </>
        }
      />
    </div>
  );
}
