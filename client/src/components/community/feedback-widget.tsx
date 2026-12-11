import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useTransform,
  type Transition,
} from 'framer-motion';
import {
  ArrowUpBigIcon,
  ArrowUpRight01Icon,
  Cancel01Icon,
  ChatFeedback01Icon,
  CheckIcon,
  MapIcon,
  Megaphone03Icon,
  Message01Icon,
  UserAdd01Icon,
  UserMultiple02Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';
import { ArrowLeft, ArrowRight, ChevronRight, User } from 'lucide-react';
import { FeedbackComposer } from '@/components/community/feedback-composer';
import { PoweredByRocko } from '@/components/PoweredByRocko';
import { RockoLogoMark } from '@/components/RockoLogo';
import { Kanban } from '@/components/kanban';
import { buildAttachment, buildTagColors, TAG_PALETTE, type DemoAttachment } from '@/lib/community-demo';
import { ROADMAP_STAGES, ROADMAP_STAGE_META } from '@/lib/community-insights-store';
import {
  WIDGET_DEFAULT_ACCENT,
  emptyWidgetContent,
  widgetAccentTokens,
  type WidgetChangelogEntry,
  type WidgetCommunityInfo,
  type WidgetCommunityPost,
  type WidgetContent,
  type WidgetJoinField,
  type WidgetJoinWaitlist,
  type WidgetLauncherIcon,
  type WidgetLauncherMode,
  type WidgetMember,
  type WidgetRoadmapEntry,
  normalizeWidgetMember,
} from '@shared/widget';
import { cn, isEventWithin } from '@/lib/utils';
import { WIDGET_LAUNCHER_ICON_COMPONENTS } from '@/lib/widget-launcher-icons';

export type FeedbackSubmission = {
  stack: string;
  title: string;
  message: string;
  anonymous: boolean;
  attachments: DemoAttachment[];
  /** Signed widget session, when the visitor has one. */
  authToken?: string;
};

export type FeedbackSubmitResult =
  | { ok: true; postId?: string }
  | { ok: false; status?: number; message?: string };

const AUTH_STORAGE_PREFIX = 'waitimo.widget.auth.';

function isSameOrigin(base: string): boolean {
  if (!base) return true;
  try {
    return new URL(base, window.location.href).origin === window.location.origin;
  } catch {
    return true;
  }
}

type WidgetView = 'home' | 'compose' | 'community' | 'changelog' | 'roadmap' | 'join';

const STACKS = ['Feature', 'Bug', 'Improvement'];
const STACK_COLORS = buildTagColors(STACKS);

const VIEWS: {
  id: Exclude<WidgetView, 'home' | 'join'>;
  label: string;
  description: string;
  icon: IconSvgElement;
}[] = [
  {
    id: 'compose',
    label: 'Share feedback',
    description: 'Ideas, bugs and thoughts',
    icon: ChatFeedback01Icon,
  },
  {
    id: 'community',
    label: 'Community',
    description: 'What people are saying',
    icon: UserMultiple02Icon,
  },
  {
    id: 'changelog',
    label: 'Changelog',
    description: 'Latest updates',
    icon: Megaphone03Icon,
  },
  {
    id: 'roadmap',
    label: 'Roadmap',
    description: 'What we are building',
    icon: MapIcon,
  },
];

/* Demo content for surfaces that render the widget without a workspace (the
   marketing page). The embed and dashboard preview always pass real data. */
const DEMO_CONTENT: WidgetContent = {
  posts: [
    { id: 'p1', title: 'Expose the member count on the embed', body: 'The tally already shows on the community page, so surfacing it inside the widget too would save a click.', author: 'Maya Chen', tag: 'Feature', votes: 34, createdAt: new Date(Date.now() - 2 * 864e5).toISOString(), comments: 12 },
    { id: 'p2', title: 'Email notifications stopped firing', body: 'Confirmation emails are not arriving for new members. Resending from the dashboard works, so it looks like a delivery hiccup.', author: 'Jonas Weber', tag: 'Bug', votes: 9, createdAt: new Date(Date.now() - 4 * 864e5).toISOString(), comments: 5 },
    { id: 'p3', title: 'Referral links should support UTM tags', body: 'We track campaigns in analytics, so campaign parameters on referral links would make attribution much easier.', author: 'Priya Nair', tag: 'Improvement', votes: 17, createdAt: new Date(Date.now() - 7 * 864e5).toISOString(), comments: 8 },
    { id: 'p4', title: 'Dark mode for the embed', body: 'Our site is dark themed and the widget stays light. A dark variant would sit much more naturally on the page.', author: 'Sara Lindqvist', tag: 'Feature', votes: 21, createdAt: new Date(Date.now() - 7 * 864e5).toISOString(), comments: 4 },
    { id: 'p5', title: 'Webhook retries pile up in the log', body: 'Failed webhooks keep retrying and flood the logs. A retry cap with backoff would keep things readable.', author: 'Tom Becker', tag: 'Bug', votes: 13, createdAt: new Date(Date.now() - 14 * 864e5).toISOString(), comments: 7 },
  ],
  changelog: [
    { id: 'c1', tag: 'New', date: '2026-09-18', title: 'Choice fields on signup forms', body: 'Ask people a question on the way in and let them pick from a list.' },
    { id: 'c2', tag: 'Improved', date: '2026-09-04', title: 'Full control over template colours', body: 'Background, accent and button colours are now set separately, with logo upload.' },
    { id: 'c3', tag: 'Fixed', date: '2026-08-21', title: 'Referral links no longer double count', body: 'Confirmation and invite clicks are de-duplicated before a referral is credited.' },
    { id: 'c4', tag: 'Improved', date: '2026-08-07', title: 'Faster CSV exports', body: 'Large lists download in a fraction of the time, even at a hundred thousand members.' },
  ],
  roadmap: [
    { id: 'r1', stage: 'planned', title: 'Email sequences', body: 'Welcome and reminder emails you write once and let run.', tag: 'Email' },
    { id: 'r2', stage: 'planned', title: 'Zapier and webhooks', body: 'Push each signup into the rest of your stack.', tag: 'Integrations' },
    { id: 'r3', stage: 'in_progress', title: 'Referral rewards', body: 'Set one rule per reward: bring X confirmed referrals and unlock it.', tag: 'Referrals' },
    { id: 'r4', stage: 'in_progress', title: 'Custom domains', body: 'Serve your page at join.yourdomain.com.', tag: 'Publishing' },
    { id: 'r5', stage: 'complete', title: 'CSV import', body: 'Bring an existing list across in one go, with dedupe.', tag: 'Members' },
  ],
};

type RoadmapCard = WidgetRoadmapEntry;
type ChangelogEntry = WidgetChangelogEntry;
type CommunityPost = WidgetCommunityPost;

const FALLBACK_JOIN_FIELDS: WidgetJoinField[] = [
  {
    key: 'email',
    label: 'Email',
    type: 'email',
    required: true,
    placeholder: 'you@company.com',
  },
];

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase() || '?';
}

/** Compact guest/member identity pill used on the widget home and composer. */
function WidgetIdentityBadge({
  member,
  onSignIn,
  onSignOut,
}: {
  member: WidgetMember | null;
  onSignIn: () => void;
  onSignOut: () => void;
}) {
  if (member) {
    return (
      <div className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-border bg-surface-hover/60 p-1 pr-2">
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-background text-[8.5px] font-semibold text-fg-muted">
          {initialsFromName(member.name)}
        </span>
        <span className="min-w-0 max-w-[140px] truncate text-[11px] font-medium text-foreground">
          {member.name}
        </span>
        <span className="shrink-0 rounded-full bg-background px-1.5 py-0.5 text-[9.5px] font-semibold text-fg-muted">
          Member
        </span>
        <button
          type="button"
          onClick={onSignOut}
          className="shrink-0 cursor-pointer text-[10.5px] font-medium text-foreground underline underline-offset-2 decoration-fg-faint hover:decoration-foreground"
        >
          Sign out
        </button>
      </div>
    );
  }
  return (
    <div className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-background py-1 pl-1.5 pr-1">
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-surface-hover text-fg-muted">
        <User size={11} strokeWidth={2.2} aria-hidden />
      </span>
      <span className="text-[11px] font-medium text-fg-warm">Guest</span>
      <button
        type="button"
        onClick={onSignIn}
        className="ml-0.5 inline-flex h-5 cursor-pointer items-center rounded-full bg-brand px-2 text-[10.5px] font-semibold text-brand-foreground transition-opacity hover:opacity-90"
      >
        Sign in
      </button>
    </div>
  );
}

/** Split upvote / comments pill shared by the community list and its detail page. */
function CommunityEngagement({
  votes,
  comments,
  voted,
  onVote,
}: {
  votes: number;
  comments?: number;
  voted: boolean;
  onVote: () => void;
}) {
  return (
    <div className="flex h-8 shrink-0 items-stretch">
      <button
        type="button"
        onClick={onVote}
        aria-pressed={voted}
        aria-label="Upvote"
        title="Upvote"
        className={cn(
          'flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap border pl-3 pr-2.5 text-[12px] font-semibold tabular-nums transition-all active:brightness-95',
          comments === undefined ? 'rounded-full' : 'rounded-l-full border-r-0',
          voted
            ? 'border-border-strong bg-surface-hover text-foreground'
            : 'border-border bg-background text-fg-muted hover:bg-surface-hover hover:text-foreground',
        )}
      >
        <HugeiconsIcon
          icon={ArrowUpBigIcon}
          size={14}
          strokeWidth={voted ? 0 : 2}
          className={voted ? 'shrink-0 fill-current' : 'shrink-0'}
        />
        {votes + (voted ? 1 : 0)}
      </button>
      {comments !== undefined && (
        <>
          <span aria-hidden className="w-px shrink-0 bg-border" />
          <span
            aria-label={`${comments} comments`}
            className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-r-full border border-l-0 border-border bg-background pl-2.5 pr-3 text-[12px] font-semibold tabular-nums text-fg-muted"
          >
            <HugeiconsIcon icon={Message01Icon} size={13} strokeWidth={2} className="shrink-0" />
            {comments}
          </span>
        </>
      )}
    </div>
  );
}

function formatChangelogDate(value: string): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const days = Math.floor((Date.now() - date.getTime()) / 864e5);
  if (days <= 0) return 'Today';
  if (days === 1) return '1d ago';
  if (days < 7) return `${days}d ago`;
  if (days < 14) return '1w ago';
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

type ContentSnapshot = {
  view: WidgetView;
  sent: boolean;
  roadmapCard: RoadmapCard | null;
  changelogEntry: ChangelogEntry | null;
  communityPost: CommunityPost | null;
};

const ROADMAP_WIDTH = 778;
const PAGE_WIDTH = 378;

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** One spring for every structural size change (open, close, width swaps) so
    the panel background and the page inside it always settle together. */
const SIZE_SPRING = { type: 'spring', stiffness: 280, damping: 30, mass: 1 } as const;
const PANEL_TRANSITION: Transition = { duration: 0.2, ease: EASE };

/** Shared body height for the content pages (Submit, Community, Changelog,
    Roadmap and detail pages) so switching between them never resizes the
    panel. Home sizes to its menu instead of padding out an empty page. */
const PAGE_BODY_HEIGHT = 'h-[min(480px,calc(100dvh_-_220px))]';

/**
 * Embeddable feedback widget, the small panel visitors use to send an idea,
 * bug or quick note without leaving the host page, browse the community,
 * changelog and roadmap, and join a waitlist. Rendered inline so it can be
 * placed anywhere; the deploy snippet anchors it to the bottom-right corner.
 */
export function FeedbackWidget({
  title = 'Share feedback',
  subtitle = 'Tell us what’s working and what isn’t.',
  placeholder,
  accentColor = null,
  poweredByLabel = 'Powered by',
  hideBranding = false,
  communityUrl = '/',
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  onSubmit,
  content,
  demo = false,
  joinWaitlists = [],
  joinApiBase = '',
  community = null,
  logoUrl = null,
  projectName,
  launcherMode = 'icon',
  launcherIcon = 'chat',
  widgetKey,
  className,
}: {
  title?: string;
  subtitle?: string;
  placeholder?: string;
  /** Launcher/button colour override; null follows the host's brand token. */
  accentColor?: string | null;
  /** Small print shown before the Rocko lockup in the widget footer. */
  poweredByLabel?: string;
  /** Paid plans remove the Rocko lockup and mark from the widget. */
  hideBranding?: boolean;
  /** Base URL of the community page, "View in community" deep-links into it. */
  communityUrl?: string;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSubmit?: (submission: FeedbackSubmission) => FeedbackSubmitResult | Promise<FeedbackSubmitResult>;
  /** Real community content. Omit only for standalone demo surfaces. */
  content?: WidgetContent;
  /** Marketing/demo surfaces opt into the sample content explicitly. */
  demo?: boolean;
  /** Waitlists offered in the Join tab; an empty list hides the tab. */
  joinWaitlists?: WidgetJoinWaitlist[];
  /** API origin used to submit Join signups (the embed's host origin). */
  joinApiBase?: string;
  /** The community behind the widget; enables member sign-in and guest rules. */
  community?: WidgetCommunityInfo | null;
  /** Branding fallback for previews that do not carry a full community. */
  logoUrl?: string | null;
  projectName?: string;
  /** Launcher treatment: workspace logo or one of the preset marks. */
  launcherMode?: WidgetLauncherMode;
  launcherIcon?: WidgetLauncherIcon;
  /** Public widget key, needed to call the widget session API. */
  widgetKey?: string;
  className?: string;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = controlledOpen ?? uncontrolledOpen;
  const [view, setView] = useState<WidgetView>('home');
  const [postTitle, setPostTitle] = useState('');
  const [message, setMessage] = useState('');
  const [stack, setStack] = useState('');
  const [identity, setIdentity] = useState<'me' | 'anon'>('me');
  const [attachments, setAttachments] = useState<DemoAttachment[]>([]);
  /* Posts sent from this widget session, shown in the Community tab before
     the next config fetch brings the server's copy in. */
  const [submittedPosts, setSubmittedPosts] = useState<WidgetCommunityPost[]>([]);
  const [sent, setSent] = useState(false);
  const [lastSubmission, setLastSubmission] = useState<{
    stack: string;
    title: string;
    message: string;
    attachments: number;
  } | null>(null);
  const [roadmapCard, setRoadmapCard] = useState<RoadmapCard | null>(null);
  const [changelogEntry, setChangelogEntry] = useState<ChangelogEntry | null>(null);
  const [communityPost, setCommunityPost] = useState<CommunityPost | null>(null);
  const [voted, setVoted] = useState<Record<string, boolean>>({});
  /** Snapshot of the page that is fading out during a view change. */
  const [outgoing, setOutgoing] = useState<ContentSnapshot | null>(null);
  const [outgoingFade, setOutgoingFade] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1280 : window.innerWidth,
  );
  const heightMV = useMotionValue(0);
  /* The panel width is derived from the content width, so the shell and the
     page inside it are mathematically incapable of animating out of sync. */
  const contentWidthMV = useMotionValue(PAGE_WIDTH);
  const panelWidthMV = useTransform(contentWidthMV, (width) => width + 2);
  const measuredHeightRef = useRef(0);
  const widthTargetRef = useRef(PAGE_WIDTH);
  const prevInnerWidthRef = useRef(PAGE_WIDTH);
  const hasOpenedRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(false);
  const titleId = useId();

  const resolvedContent = content ?? (demo ? DEMO_CONTENT : emptyWidgetContent());
  const postsForDisplay = useMemo(() => {
    if (submittedPosts.length === 0) return resolvedContent.posts;
    const seen = new Set(submittedPosts.map((post) => post.id));
    return [...submittedPosts, ...resolvedContent.posts.filter((post) => !seen.has(post.id))];
  }, [submittedPosts, resolvedContent.posts]);
  const [joinWaitlistId, setJoinWaitlistId] = useState('');
  const [joinValues, setJoinValues] = useState<Record<string, string>>({});
  const [joinErrors, setJoinErrors] = useState<Record<string, string>>({});
  const [joining, setJoining] = useState(false);
  const [joinOutcome, setJoinOutcome] = useState<{
    status: 'idle' | 'success' | 'error';
    message?: string;
    position?: number;
  }>({ status: 'idle' });

  /* ── Community identity ────────────────────────────────────────────────
     The embed lives on the customer's site. A same-origin community session
     signs the visitor in automatically; otherwise a short token from the
     in-widget login keeps them signed in on this host. */
  const [member, setMember] = useState<WidgetMember | null>(null);
  const [authToken, setAuthToken] = useState<string>('');
  const [authChecked, setAuthChecked] = useState(!widgetKey);
  const [authOpen, setAuthOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [pendingSend, setPendingSend] = useState(false);

  const apiBase = joinApiBase.replace(/\/+$/, '');
  const authStorageKey = widgetKey ? `${AUTH_STORAGE_PREFIX}${widgetKey}` : '';
  const signedIn = Boolean(member);
  /* Guest posting off means an account is required before the composer can
     send. Signed-in members and same-origin Rocko sessions skip the prompt. */
  const needsSignIn = Boolean(
    community && authChecked && !signedIn && !community.guestPosting,
  );

  const selectedJoin = useMemo(
    () => joinWaitlists.find((waitlist) => waitlist.id === joinWaitlistId) ?? joinWaitlists[0] ?? null,
    [joinWaitlists, joinWaitlistId],
  );

  const views = useMemo(() => {
    const list: {
      id: WidgetView;
      label: string;
      description: string;
      icon: IconSvgElement;
    }[] = VIEWS.map((page) =>
      page.id === 'compose' ? { ...page, label: title.trim() || page.label } : page,
    );
    list.push({
      id: 'join',
      label: 'Join',
      description: 'Join a waitlist',
      icon: UserAdd01Icon,
    });
    return list;
  }, [title]);

  const activePageLabel =
    view === 'home' ? '' : views.find((page) => page.id === view)?.label ?? '';
  const firstName = member?.name.trim().split(/\s+/)[0] ?? '';
  const headerLogoUrl = community?.logoUrl ?? logoUrl;
  const headerName = community?.projectName ?? projectName ?? title;
  const showRockoMark = !headerLogoUrl && !community && !projectName && !hideBranding;

  const tags = useMemo(() => STACKS, []);
  const canSend = message.trim().length > 0;
  /* The accent override lives on the widget root as inline custom properties,
     so the exact same tokens drive the launcher, panel and composer in-app,
     in the dashboard preview and inside the embed's shadow root. */
  const accentStyle = useMemo(
    () => widgetAccentTokens(accentColor ?? WIDGET_DEFAULT_ACCENT) as CSSProperties,
    [accentColor],
  );

  /* The roadmap list is the only wide view, detail pages read like the other
     narrow pages so every "page" shares the same format. */
  const innerWidth = view === 'roadmap' && !roadmapCard ? ROADMAP_WIDTH : PAGE_WIDTH;
  const contentWidth = Math.min(innerWidth, Math.max(0, viewportWidth - 34));

  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (selectedJoin && joinWaitlistId !== selectedJoin.id) {
      setJoinWaitlistId(selectedJoin.id);
    }
  }, [selectedJoin, joinWaitlistId]);

  useEffect(() => {
    setJoinValues({});
    setJoinErrors({});
    setJoinOutcome({ status: 'idle' });
  }, [selectedJoin?.id]);

  /* Restore an in-widget sign-in first, then ask the API whether this
     browser already has a community session. Both paths are silent: a guest
     never sees an error just because they are not signed in. */
  useEffect(() => {
    if (!widgetKey || !community) {
      setAuthChecked(true);
      return;
    }
    let cancelled = false;
    const stored = (() => {
      try {
        return authStorageKey ? sessionStorage.getItem(authStorageKey) ?? '' : '';
      } catch {
        return '';
      }
    })();
    if (stored) setAuthToken(stored);

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (stored) headers.Authorization = `Bearer ${stored}`;

    void fetch(`${apiBase}/api/public/widgets/${encodeURIComponent(widgetKey)}/session`, {
      headers,
      credentials: isSameOrigin(apiBase) ? 'include' : 'omit',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as {
          signedIn?: boolean;
          member?: unknown;
          token?: unknown;
        } | null;
      })
      .then((data) => {
        if (cancelled) return;
        const nextMember = data?.signedIn ? normalizeWidgetMember(data.member) : null;
        const nextToken = typeof data?.token === 'string' ? data.token : '';
        if (nextMember) {
          /* A same-origin Rocko session signs in without a widget token;
             the cookie carries the identity on the submission request. */
          setMember(nextMember);
          setAuthToken(nextToken);
          try {
            if (authStorageKey && nextToken) sessionStorage.setItem(authStorageKey, nextToken);
          } catch {
            /* private mode */
          }
        } else {
          setMember(null);
          setAuthToken('');
          try {
            if (authStorageKey) sessionStorage.removeItem(authStorageKey);
          } catch {
            /* private mode */
          }
        }
      })
      .catch(() => {
        /* offline: keep the token and let the next send decide */
      })
      .finally(() => {
        if (!cancelled) setAuthChecked(true);
      });

    return () => {
      cancelled = true;
    };
  }, [widgetKey, community?.slug, apiBase, authStorageKey]);

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!widgetKey || authBusy) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch(
        `${apiBase}/api/public/widgets/${encodeURIComponent(widgetKey)}/auth/login`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          credentials: 'omit',
          body: JSON.stringify({ email: authEmail.trim(), password: authPassword }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        message?: string;
        token?: string;
        member?: unknown;
      } | null;
      if (!res.ok || !data?.token) {
        setAuthError(data?.message || 'Could not sign you in.');
        return;
      }
      const nextMember = normalizeWidgetMember(data.member);
      setMember(nextMember);
      setAuthToken(data.token);
      try {
        if (authStorageKey) sessionStorage.setItem(authStorageKey, data.token);
      } catch {
        /* private mode */
      }
      setAuthPassword('');
      setAuthOpen(false);
      if (pendingSend) {
        setPendingSend(false);
        void send(data.token);
      }
    } catch {
      setAuthError('Could not reach the community. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = () => {
    setMember(null);
    setAuthToken('');
    setAuthOpen(false);
    try {
      if (authStorageKey) sessionStorage.removeItem(authStorageKey);
    } catch {
      /* private mode */
    }
  };

  /* A board that requires an account opens straight onto sign-in instead of
     letting the visitor draft a note that could never be sent. */
  useEffect(() => {
    if (!open || view !== 'compose' || !needsSignIn) return;
    setAuthOpen(true);
  }, [open, view, needsSignIn]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (controlledOpen === undefined) setUncontrolledOpen(false);
      onOpenChange?.(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, controlledOpen, onOpenChange]);

  /* Clicking away only dismisses the widget while the draft is still empty -
     once there is a message or an attachment, the panel stays put. The check
     walks the event's composed path rather than `target.contains`: inside the
     embed's shadow root the target is retargeted to the shadow host, so a
     `contains` check would read every click, tab switches, the textarea -
     as an outside click and slam the panel shut. */
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const panel = panelRef.current;
      if (panel && isEventWithin(event, panel)) return;
      if (message.trim().length > 0 || attachments.length > 0) return;
      if (controlledOpen === undefined) setUncontrolledOpen(false);
      onOpenChange?.(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, message, attachments, controlledOpen, onOpenChange]);

  /* Warm the brand assets so the header logo never pops in after the panel
     has already opened. */
  useEffect(() => {
    ['/RockoSymbol.png?v=15', '/RockoFull.png?v=15'].forEach((src) => {
      const image = new Image();
      image.src = src;
    });
  }, []);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    /* preventScroll is essential: without it the browser scrolls the panel -
       an overflow-hidden box, to reveal the textarea, which drags the page
       inside the growing panel and ruins the open reveal. */
    if (open && !sent && view === 'compose') textareaRef.current?.focus({ preventScroll: true });
  }, [open, sent, view]);

  /* The panel is the only element that owns its size: its height follows the
     measured page, its width follows the active view. Measuring happens
     synchronously before paint so the open spring never waits a frame, and
     viewport-driven height changes snap in the same frame, which keeps the
     background and the page perfectly glued together. */
  useLayoutEffect(() => {
    if (!open) return;
    const el = contentRef.current;
    if (!el) return;
    /* The panel clips with overflow-hidden, which still allows a programmatic
       scroll offset (focus, scrollIntoView). Pin it to zero so the page can
       never slip inside the panel while it animates. */
    if (panelRef.current) panelRef.current.scrollTop = 0;
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const height = el.offsetHeight;
      if (height <= 0) return;
      measuredHeightRef.current = height;
      animate(heightMV, height, SIZE_SPRING);
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      cancelled = true;
    };
  }, [open, view, sent, roadmapCard, changelogEntry, communityPost, heightMV]);

  useEffect(() => {
    if (!open) return;
    const el = contentRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const height = el.offsetHeight;
      if (height <= 0) return;
      if (Math.abs(height - measuredHeightRef.current) < 0.5) return;
      measuredHeightRef.current = height;
      heightMV.set(height);
      /* Mirror the value onto the DOM in this same frame: framer batches
         motion-value renders to the next frame, which would leave the panel
         a frame behind the page while the viewport is resizing. */
      if (panelRef.current) panelRef.current.style.height = `${height}px`;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, heightMV]);

  useLayoutEffect(() => {
    const viewChanged = prevInnerWidthRef.current !== innerWidth;
    prevInnerWidthRef.current = innerWidth;
    if (!open) {
      widthTargetRef.current = contentWidth;
      contentWidthMV.set(contentWidth);
      return;
    }
    if (viewChanged) {
      widthTargetRef.current = contentWidth;
      animate(contentWidthMV, contentWidth, SIZE_SPRING);
      return;
    }
    if (Math.abs(contentWidth - widthTargetRef.current) < 0.5) return;
    widthTargetRef.current = contentWidth;
    contentWidthMV.set(contentWidth);
    /* Mirror the value onto the DOM in this same frame so a viewport change
       never leaves the panel a frame behind the page. */
    if (contentRef.current) contentRef.current.style.width = `${contentWidth}px`;
    if (panelRef.current) panelRef.current.style.width = `${contentWidth + 2}px`;
  }, [open, innerWidth, contentWidth, contentWidthMV]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useLayoutEffect(() => {
    if (open) {
      hasOpenedRef.current = true;
      return;
    }
    if (!hasOpenedRef.current) return;
    measuredHeightRef.current = 0;
  }, [open]);

  /* Equal widths crossfade the outgoing page out, the CSS transition
     guarantees it leaves at full transparency, while width changes keep it
     opaque and let the moving panel edge wipe it away. Either way it is
     dropped once the size spring has settled. */
  useEffect(() => {
    if (!outgoing) return;
    setOutgoingFade(false);
    const raf = requestAnimationFrame(() => setOutgoingFade(true));
    const timer = window.setTimeout(() => setOutgoing(null), 460);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [outgoing]);

  const handleExitComplete = () => {
    setView('home');
    setSent(false);
    setRoadmapCard(null);
    setChangelogEntry(null);
    setCommunityPost(null);
    setOutgoing(null);
    setOutgoingFade(false);
  };

  /* Snapshot the current page before switching so it stays mounted beneath the
     incoming one, fading out on an equal-width swap, or getting wiped away by
     the moving panel edge on a width change. */
  const transitionTo = (update: () => void) => {
    setOutgoing({ view, sent, roadmapCard, changelogEntry, communityPost });
    update();
  };

  const send = async (tokenOverride?: string) => {
    if (!canSend || sending) return;
    /* Boards without guest posting need an account. Gate on the board rule
       itself so a slow session check can never let a guest attempt to post. */
    const requiresAccount = Boolean(community && !community.guestPosting);
    if ((needsSignIn || (requiresAccount && !signedIn && !authToken)) && !tokenOverride) {
      setPendingSend(true);
      setAuthOpen(true);
      setSendError(null);
      return;
    }
    const token = tokenOverride ?? authToken;
    setSending(true);
    setSendError(null);
    const submission = {
      stack,
      title: postTitle.trim(),
      message: message.trim(),
      anonymous: identity === 'anon' && Boolean(community?.anonymousPosting),
      attachments,
      ...(token ? { authToken: token } : {}),
    };
    try {
      const result = await onSubmit?.(submission);
      if (result && result.ok === false) {
        if (result.status === 401) {
          signOut();
          setPendingSend(true);
          setAuthOpen(true);
          setAuthError('Sign in to send this.');
          return;
        }
        setSendError(result.message || 'Could not send that. Please try again.');
        return;
      }
      const sentTitle =
        postTitle.trim() ||
        message
          .trim()
          .split('\n')
          .map((line) => line.trim())
          .find(Boolean) ||
        'Widget feedback';
      const createdPostId = result?.ok ? result.postId : undefined;
      if (createdPostId) {
        setSubmittedPosts((prev) => [
          {
            id: createdPostId,
            title: sentTitle,
            body: message.trim(),
            author: identity === 'anon' && community?.anonymousPosting
              ? 'Anonymous'
              : member?.name || 'Website visitor',
            tag: stack || 'Feedback',
            votes: 0,
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      setLastSubmission({
        stack,
        title: postTitle.trim(),
        message: message.trim(),
        attachments: attachments.length,
      });
      transitionTo(() => {
        setSent(true);
        setPostTitle('');
        setMessage('');
        setIdentity('me');
        setAttachments([]);
      });
    } catch {
      setSendError('Could not send that. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const submitJoin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedJoin || !selectedJoin.acceptingSignups || joining) return;
    setJoining(true);
    setJoinErrors({});
    setJoinOutcome({ status: 'idle' });
    try {
      const base = joinApiBase.replace(/\/+$/, '');
      const res = await fetch(
        `${base}/api/public/workspaces/${encodeURIComponent(selectedJoin.workspaceSlug)}/waitlists/${encodeURIComponent(selectedJoin.slug)}/subscribe`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: joinValues }),
        },
      );
      const data = (await res.json().catch(() => null)) as {
        message?: string;
        errors?: Record<string, string>;
        position?: number;
      } | null;
      if (!res.ok) {
        setJoinErrors(data?.errors ?? {});
        setJoinOutcome({
          status: 'error',
          message: data?.message || 'Could not join this waitlist. Please try again.',
        });
        return;
      }
      setJoinOutcome({
        status: 'success',
        message: data?.message || 'Check your inbox to verify your email.',
        position: data?.position,
      });
      setJoinValues({});
    } catch {
      setJoinOutcome({
        status: 'error',
        message: 'Could not reach the waitlist. Please try again.',
      });
    } finally {
      setJoining(false);
    }
  };

  const selectView = (id: WidgetView) => {
    transitionTo(() => {
      setSent(false);
      setRoadmapCard(null);
      setChangelogEntry(null);
      setCommunityPost(null);
      setView(id);
    });
  };

  const openRoadmapCard = (card: RoadmapCard) => transitionTo(() => setRoadmapCard(card));
  const openChangelogEntry = (entry: ChangelogEntry) => transitionTo(() => setChangelogEntry(entry));
  const openCommunityPost = (post: CommunityPost) => transitionTo(() => setCommunityPost(post));

  const outgoingInnerWidth = outgoing
    ? outgoing.view === 'roadmap' && !outgoing.roadmapCard
      ? ROADMAP_WIDTH
      : PAGE_WIDTH
    : 0;
  const outgoingWidth = outgoing
    ? Math.min(outgoingInnerWidth, Math.max(0, viewportWidth - 34))
    : 0;
  /* A width change is a pure wipe: the outgoing page stays fully opaque and is
     revealed only as far as the panel edge has passed it, while the incoming
     page settles in behind the edge. Equal widths crossfade instead. */
  const resizing = Boolean(outgoing) && Math.abs(outgoingWidth - contentWidth) > 0.5;
  const bodyTransition: Transition = resizing
    ? { duration: 0.15, ease: EASE }
    : { duration: 0.2, ease: EASE };

  /* Extracted so the exact same roadmap board can stay mounted as the
     outgoing layer while the panel wipes it away on a shrink. */
  const roadmapList = (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3">
        <Kanban
          className="grid grid-cols-3 gap-5 pb-1"
          columnClassName="w-full min-w-0"
          cardClassName="border-[hsl(var(--card-divider))] bg-background"
          onItemClick={openRoadmapCard}
          columns={ROADMAP_STAGES.map((stage) => ({
            id: stage,
            label: ROADMAP_STAGE_META[stage].label,
            description: ROADMAP_STAGE_META[stage].description,
            items: resolvedContent.roadmap.filter((item) => item.stage === stage),
            empty: (
              <p className="rounded-[10px] border border-[hsl(var(--card-divider))] bg-background px-3 py-6 text-center text-[12px] text-fg-faint">
                Nothing here yet
              </p>
            ),
          }))}
          renderItem={(item) => (
            <div className="flex flex-col">
              <p className="text-[13px] font-medium leading-snug text-foreground">{item.title}</p>
              <p className="mt-1 text-[12px] leading-[1.6] text-fg-muted">{item.body}</p>
              <div className="-mx-3 -mb-3 mt-2.5 flex items-center rounded-b-[11px] border-t border-[hsl(var(--card-divider))] bg-surface-hover/40 px-3 py-2">
                <span className="inline-flex rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
                  {item.tag}
                </span>
              </div>
            </div>
          )}
        />
      </div>
      <div className="shrink-0 px-5 pb-4">
        {!hideBranding && <WidgetFooter label={poweredByLabel} />}
      </div>
    </div>
  );

  const sentView = (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-8">
        <div className="flex flex-col items-center text-center">
          <span className="grid h-12 w-12 place-items-center rounded-full bg-success/10 text-success">
            <HugeiconsIcon icon={CheckIcon} size={22} strokeWidth={2.6} />
          </span>
          <p className="mt-3.5 text-[15px] font-medium text-foreground">Thanks for the feedback</p>
          <p className="mt-1 max-w-[250px] text-[12.5px] leading-relaxed text-fg-muted">
            We read every note. It helps us make things better.
          </p>
        </div>

        {lastSubmission?.message ? (
          <div className="mt-5 rounded-[14px] border border-[hsl(var(--card-divider))] bg-page p-3.5 text-left">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold text-fg-faint">
                Your note
              </span>
              {lastSubmission.stack ? (
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: STACK_COLORS[lastSubmission.stack] ?? TAG_PALETTE[0] }}
                  />
                  {lastSubmission.stack}
                </span>
              ) : null}
            </div>
            {lastSubmission.title ? (
              <p className="mt-2 text-[12.5px] font-semibold leading-snug text-foreground">
                {lastSubmission.title}
              </p>
            ) : null}
            <p
              className={cn(
                'line-clamp-4 whitespace-pre-wrap text-[12.5px] leading-[1.6] text-foreground',
                lastSubmission.title ? 'mt-1' : 'mt-2',
              )}
            >
              {lastSubmission.message}
            </p>
            {lastSubmission.attachments > 0 && (
              <p className="mt-2 text-[11px] text-fg-faint">
                {lastSubmission.attachments} {lastSubmission.attachments === 1 ? 'attachment' : 'attachments'}
              </p>
            )}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center justify-center px-5 pb-5">
        <button
          type="button"
          onClick={() => transitionTo(() => setSent(false))}
          className="inline-flex h-9 cursor-pointer items-center rounded-full bg-brand px-4 text-[13px] font-medium text-brand-foreground transition-colors hover:bg-[hsl(var(--brand-hover))]"
        >
          Send another
        </button>
      </div>
    </div>
  );

  const roadmapDetailView = (card: RoadmapCard) => (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
            {card.tag}
          </span>
          <span className="text-[11px] text-fg-faint">{ROADMAP_STAGE_META[card.stage].label}</span>
        </div>
        <p className="mt-3 text-[15px] font-medium leading-snug text-foreground">{card.title}</p>
        <p className="mt-1.5 text-[12.5px] leading-[1.7] text-fg-muted">{card.body}</p>
      </div>
      <div className="shrink-0 px-5 pb-4">
        {!hideBranding && <WidgetFooter label={poweredByLabel} />}
      </div>
    </div>
  );

  const changelogDetailView = (entry: ChangelogEntry) => (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
            {entry.tag}
          </span>
          <span className="text-[11px] text-fg-faint">{formatChangelogDate(entry.date)}</span>
        </div>
        <p className="mt-3 text-[15px] font-medium leading-snug text-foreground">{entry.title}</p>
        <p className="mt-1.5 text-[12.5px] leading-[1.7] text-fg-muted">{entry.body}</p>
      </div>
      <div className="shrink-0 px-5 pb-4">
        {!hideBranding && <WidgetFooter label={poweredByLabel} />}
      </div>
    </div>
  );

  const communityPostDetailView = (post: CommunityPost) => {
    const postVoted = Boolean(voted[post.id]);
    return (
      <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-hover text-[12px] font-semibold leading-none text-fg-muted">
              {initialsFromName(post.author)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[12.5px] font-medium leading-tight text-foreground">
                {post.author}
              </span>
              <span className="mt-0.5 block text-[11px] text-fg-faint">{formatWhen(post.createdAt)}</span>
            </span>
            <span className="ml-auto shrink-0 rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
              {post.tag}
            </span>
          </div>
          <p className="mt-3.5 text-[15px] font-medium leading-snug text-foreground">{post.title}</p>
          <p className="mt-1.5 text-[12.5px] leading-[1.7] text-fg-muted">{post.body}</p>
          <div className="mt-4">
            <CommunityEngagement
              votes={post.votes}
              comments={post.comments}
              voted={postVoted}
              onVote={() => setVoted((prev) => ({ ...prev, [post.id]: !prev[post.id] }))}
            />
          </div>
        </div>
        <div className="shrink-0 px-5 pb-4">
          <a
            href={`${communityUrl}?post=${encodeURIComponent(post.id)}`}
            className="flex h-9 items-center justify-center gap-1.5 rounded-full border border-border bg-background text-[13px] font-medium text-foreground transition-colors hover:bg-surface-hover"
          >
            View in community
            <HugeiconsIcon icon={ArrowUpRight01Icon} size={14} strokeWidth={2.2} />
          </a>
          {!hideBranding && <WidgetFooter label={poweredByLabel} />}
        </div>
      </div>
    );
  };

  const homeView = (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mt-auto">
          <div className="px-4 pb-1">
            <p className="text-[19px] font-medium leading-[1.15] tracking-[-0.02em] text-foreground">
              {firstName ? `Welcome back, ${firstName}` : 'What should we build next?'}
            </p>
            <p className="mt-1 text-[12.5px] font-[450] leading-[1.4] text-fg-warm">
              Send an idea, flag a bug, or share a rough thought.
            </p>
            {community ? (
              <div className="mt-3">
                <WidgetIdentityBadge
                  member={signedIn ? member : null}
                  onSignIn={() => {
                    setPendingSend(false);
                    setAuthOpen(true);
                    selectView('compose');
                  }}
                  onSignOut={signOut}
                />
              </div>
            ) : null}
          </div>

          <div className="mt-6 px-4">
            {views.slice(0, 1).map(({ id, label, description, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => selectView(id)}
                className="group flex w-full cursor-pointer items-start gap-3 rounded-[12px] bg-surface-hover p-3.5 text-left transition-colors hover:bg-[hsl(220_14%_94%)]"
              >
                <HugeiconsIcon
                  icon={Icon}
                  size={18}
                  strokeWidth={1.8}
                  className="shrink-0 text-foreground"
                />
                <span className="-mt-0.5 min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium leading-tight text-fg-strong">
                    {label}
                  </span>
                  <span className="mt-1 block truncate text-[11.5px] font-[450] leading-tight text-fg-warm">
                    {description}
                  </span>
                </span>
                <ChevronRight
                  size={14}
                  strokeWidth={2}
                  className="shrink-0 text-fg-faint transition-transform group-hover:translate-x-0.5"
                />
              </button>
            ))}

            <div className="mt-2 grid grid-cols-2 gap-2">
              {views.slice(1).map(({ id, label, description, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectView(id)}
                  className="group flex min-h-[76px] cursor-pointer flex-col justify-between gap-2 rounded-[12px] bg-surface-hover p-3.5 text-left transition-colors hover:bg-[hsl(220_14%_94%)]"
                >
                  <span className="flex w-full items-start justify-between">
                    <HugeiconsIcon
                      icon={Icon}
                      size={17}
                      strokeWidth={1.8}
                      className="text-foreground"
                    />
                    <ChevronRight
                      size={14}
                      strokeWidth={2}
                      className="text-fg-faint transition-transform group-hover:translate-x-0.5"
                    />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium leading-tight text-fg-strong">
                      {label}
                    </span>
                    <span className="mt-1 block truncate text-[11.5px] font-[450] leading-tight text-fg-warm">
                      {description}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="shrink-0 px-4 pb-4">
        {!hideBranding && <WidgetFooter label={poweredByLabel} />}
      </div>
    </div>
  );

  const composeView = (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mt-auto shrink-0 px-4 pb-4 pt-3">
          <p className="text-[15px] font-medium leading-tight text-foreground">
            {needsSignIn
              ? `Sign in to ${community?.name ?? 'post'}`
              : 'Tell us what to build next'}
          </p>
          <p className="mt-1 text-[12px] font-[450] leading-snug text-fg-warm">
            {needsSignIn
              ? 'This community needs an account before you can post.'
              : subtitle || 'Ideas, bugs and rough thoughts all welcome. Every note reaches the team.'}
          </p>
          {community ? (
            signedIn && member ? (
              <div className="mt-2.5">
                <WidgetIdentityBadge member={member} onSignIn={() => {}} onSignOut={signOut} />
              </div>
            ) : authChecked && community.guestPosting ? (
              <div className="mt-2.5">
                <WidgetIdentityBadge
                  member={null}
                  onSignIn={() => {
                    setPendingSend(false);
                    setAuthOpen(true);
                  }}
                  onSignOut={signOut}
                />
              </div>
            ) : null
          ) : null}
        </div>

        <div className="shrink-0 border-t border-border bg-surface-hover/40 px-4 pb-4 pt-4">
          {authOpen && community ? (
            <form onSubmit={signIn} className="space-y-2.5">
              <div className="pb-0.5">
                <p className="text-[13px] font-semibold leading-tight text-foreground">
                  Sign in to post
                </p>
                <p className="mt-0.5 text-[11.5px] leading-snug text-fg-muted">
                  Use your {community.name} account.
                </p>
              </div>
              <input
                type="email"
                value={authEmail}
                onChange={(event) => setAuthEmail(event.target.value)}
                required
                autoFocus
                autoComplete="email"
                placeholder="you@company.com"
                aria-label="Email"
                className="h-9 w-full rounded-[10px] border border-border bg-background px-3 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-fg-faint focus:border-border-strong focus:ring-1 focus:ring-ring/20"
              />
              <input
                type="password"
                value={authPassword}
                onChange={(event) => setAuthPassword(event.target.value)}
                required
                autoComplete="current-password"
                placeholder="Password"
                aria-label="Password"
                className="h-9 w-full rounded-[10px] border border-border bg-background px-3 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-fg-faint focus:border-border-strong focus:ring-1 focus:ring-ring/20"
              />
              {authError ? (
                <p className="text-[11.5px] leading-snug text-danger">{authError}</p>
              ) : null}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center rounded-full bg-brand px-4 text-[13px] font-medium text-brand-foreground transition-colors hover:bg-[hsl(var(--brand-hover))] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {authBusy ? 'Signing in…' : 'Sign in and post'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthOpen(false);
                    setPendingSend(false);
                    setAuthError(null);
                  }}
                  className="inline-flex h-9 cursor-pointer items-center rounded-full border border-border bg-background px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-surface-hover"
                >
                  Cancel
                </button>
              </div>
              <a
                href={community.signInUrl || `${community.url}/auth`}
                target="_blank"
                rel="noreferrer"
                className="block text-center text-[11.5px] font-medium text-foreground underline underline-offset-2 decoration-fg-faint hover:decoration-foreground"
              >
                Use a sign-in link instead
              </a>
              <p className="text-center text-[11.5px] leading-relaxed text-fg-muted">
                New here?{' '}
                <a
                  href={community.url}
                  className="font-medium text-foreground underline underline-offset-2 decoration-fg-faint hover:decoration-foreground"
                >
                  Create an account
                </a>
              </p>
            </form>
          ) : needsSignIn && community ? (
            <div className="rounded-[12px] border border-border bg-background px-3.5 py-4 text-center">
              <p className="text-[12.5px] font-medium text-foreground">An account is needed to post</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-fg-muted">
                Sign in to {community.name}, or create an account first.
              </p>
              <div className="mt-3 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setAuthOpen(true)}
                  className="inline-flex h-9 cursor-pointer items-center rounded-full bg-brand px-4 text-[12.5px] font-medium text-brand-foreground transition-colors hover:bg-[hsl(var(--brand-hover))]"
                >
                  Sign in
                </button>
                <a
                  href={community.url}
                  className="inline-flex h-9 items-center rounded-full border border-border bg-background px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-surface-hover"
                >
                  Create an account
                </a>
              </div>
            </div>
          ) : (
            <>
              <FeedbackComposer
                value={message}
                onChange={setMessage}
                onSubmit={() => void send()}
                placeholder={placeholder}
                title={postTitle}
                onTitleChange={setPostTitle}
                titlePlaceholder="Post title"
                rows={3}
                attachments={attachments}
                onAttachFiles={(files) => setAttachments((prev) => [...prev, ...files.map(buildAttachment)])}
                onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((file) => file.id !== id))}
                tags={tags}
                tag={stack}
                tagColor={stack ? STACK_COLORS[stack] ?? TAG_PALETTE[0] : undefined}
                onTagChange={setStack}
                allowAnonymous={Boolean(community?.anonymousPosting)}
                identity={identity}
                onIdentityChange={setIdentity}
                inputRef={textareaRef}
              />
              {sendError ? (
                <p className="mt-2 text-[11.5px] leading-snug text-danger">{sendError}</p>
              ) : null}
            </>
          )}
          {!hideBranding && <WidgetFooter label={poweredByLabel} />}
        </div>
      </div>
    </div>
  );

  const communityView = (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-2">
        <div className="divide-y divide-border">
          {postsForDisplay.length === 0 ? (
            <p className="px-1 py-8 text-center text-[12px] text-fg-faint">
              No community posts yet.
            </p>
          ) : null}
          {postsForDisplay.map((post) => (
            <div key={post.id} className="flex items-center gap-3 py-3.5">
              <button
                type="button"
                onClick={() => openCommunityPost(post)}
                className="min-w-0 flex-1 cursor-pointer text-left transition-opacity hover:opacity-85"
              >
                <span className="block truncate text-[13px] font-medium text-foreground">
                  {post.title}
                </span>
                <span className="mt-1 flex items-center gap-1.5 text-[11.5px] text-fg-muted">
                  <span className="truncate">
                    {post.author} · {formatWhen(post.createdAt)}
                  </span>
                  <span className="shrink-0 rounded-full bg-surface-hover px-1.5 py-px text-[10px] font-semibold text-fg-muted">
                    {post.tag}
                  </span>
                </span>
              </button>
              <CommunityEngagement
                votes={post.votes}
                comments={post.comments}
                voted={Boolean(voted[post.id])}
                onVote={() => setVoted((prev) => ({ ...prev, [post.id]: !prev[post.id] }))}
              />
            </div>
          ))}
        </div>
      </div>
      <div className="shrink-0 px-5 pb-4">
        {!hideBranding && <WidgetFooter label={poweredByLabel} />}
      </div>
    </div>
  );

  const changelogView = (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="min-h-0 flex-1 overflow-y-auto pt-2">
        <div className="divide-y divide-border">
          {resolvedContent.changelog.length === 0 ? (
            <p className="px-5 py-8 text-center text-[12px] text-fg-faint">
              No changelog entries yet.
            </p>
          ) : null}
          {resolvedContent.changelog.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => openChangelogEntry(entry)}
              className="block w-full cursor-pointer px-5 py-3 text-left transition-colors hover:bg-surface-hover/60 active:bg-surface-hover"
            >
              <span className="flex items-center gap-2">
                <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
                  {entry.tag}
                </span>
                <span className="text-[11px] text-fg-faint">{formatChangelogDate(entry.date)}</span>
              </span>
              <span className="mt-1.5 block text-[13px] font-medium text-foreground">{entry.title}</span>
              <span className="mt-0.5 block text-[12px] leading-[1.6] text-fg-muted">{entry.body}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="shrink-0 px-5 pb-4">
        {!hideBranding && <WidgetFooter label={poweredByLabel} />}
      </div>
    </div>
  );

  const joinFields = selectedJoin
    ? selectedJoin.fields.length > 0
      ? selectedJoin.fields
      : FALLBACK_JOIN_FIELDS
    : [];

  const joinView = (
    <div className={cn('flex flex-col', PAGE_BODY_HEIGHT)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3">
        {joinWaitlists.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <p className="text-[13.5px] font-medium text-foreground">No waitlist to join</p>
            <p className="mt-1.5 max-w-[240px] text-[12px] leading-relaxed text-fg-muted">
              This community isn&rsquo;t taking waitlist signups right now. Check back soon.
            </p>
          </div>
        ) : joinOutcome.status === 'success' ? (
          <div className="flex flex-col items-center py-6 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-success/10 text-success">
              <HugeiconsIcon icon={CheckIcon} size={22} strokeWidth={2.6} />
            </span>
            <p className="mt-3.5 text-[15px] font-medium text-foreground">You&rsquo;re on the list</p>
            <p className="mt-1 max-w-[260px] text-[12.5px] leading-relaxed text-fg-muted">
              {joinOutcome.message}
            </p>
            {joinOutcome.position ? (
              <p className="mt-3 rounded-full bg-surface-hover px-3 py-1 text-[11.5px] font-semibold text-fg-muted">
                You&rsquo;re #{joinOutcome.position} in line
              </p>
            ) : null}
            <button
              type="button"
              onClick={() => setJoinOutcome({ status: 'idle' })}
              className="mt-4 inline-flex h-9 cursor-pointer items-center rounded-full border border-border bg-background px-4 text-[13px] font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              Join another waitlist
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {joinWaitlists.map((waitlist) => {
              const active = waitlist.id === selectedJoin?.id;
              return (
                <div
                  key={waitlist.id}
                  className={cn(
                    'rounded-[12px] border transition-colors',
                    active
                      ? 'border-[hsl(var(--card-divider))] bg-surface-hover'
                      : 'border-transparent bg-surface-hover/50 hover:bg-surface-hover',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setJoinWaitlistId(waitlist.id)}
                    aria-expanded={active}
                    className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-fg-strong">
                        {waitlist.name}
                      </span>
                      <span className="mt-0.5 block text-[11.5px] font-[450] text-fg-warm">
                        {waitlist.subscriberCount > 0
                          ? `${waitlist.subscriberCount.toLocaleString()} ${
                              waitlist.subscriberCount === 1 ? 'person has' : 'people have'
                            } already joined`
                          : 'Be the first to join'}
                      </span>
                    </span>
                    <ChevronRight
                      size={14}
                      strokeWidth={2}
                      className={cn(
                        'shrink-0 text-fg-faint transition-transform',
                        active && 'rotate-90',
                      )}
                    />
                  </button>

                  {active ? (
                    <div className="px-3.5 pb-3.5">
                      {!waitlist.acceptingSignups ? (
                        <p className="rounded-[10px] border border-[hsl(var(--card-divider))] bg-background px-3 py-2.5 text-[11.5px] leading-snug text-fg-muted">
                          Signups are paused for this waitlist.
                        </p>
                      ) : (
                        <form
                          onSubmit={submitJoin}
                          className="space-y-2.5 border-t border-[hsl(var(--card-divider))] pt-3"
                        >
                          {joinFields.map((field) => {
                            const error = joinErrors[field.key];
                            const value = joinValues[field.key] ?? '';
                            const update = (next: string) =>
                              setJoinValues((prev) => ({ ...prev, [field.key]: next }));
                            return (
                              <label key={field.key} className="block">
                                <span className="mb-1 block text-[11.5px] font-medium text-fg-muted">
                                  {field.label}
                                  {field.required ? ' *' : ''}
                                </span>
                                {field.type === 'select' ? (
                                  <select
                                    value={value}
                                    onChange={(event) => update(event.target.value)}
                                    required={field.required}
                                    className="h-9 w-full cursor-pointer rounded-[10px] border border-border bg-background px-3 text-[12.5px] text-foreground outline-none transition-colors focus:border-border-strong focus:ring-1 focus:ring-ring/20"
                                  >
                                    <option value="">{field.placeholder ?? 'Choose…'}</option>
                                    {(field.options ?? []).map((option) => (
                                      <option key={option} value={option}>
                                        {option}
                                      </option>
                                    ))}
                                  </select>
                                ) : field.type === 'longtext' ? (
                                  <textarea
                                    value={value}
                                    onChange={(event) => update(event.target.value)}
                                    required={field.required}
                                    placeholder={field.placeholder}
                                    rows={2}
                                    className="w-full resize-none rounded-[10px] border border-border bg-background px-3 py-2 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-fg-faint focus:border-border-strong focus:ring-1 focus:ring-ring/20"
                                  />
                                ) : (
                                  <input
                                    type={
                                      field.type === 'email'
                                        ? 'email'
                                        : field.type === 'url'
                                          ? 'url'
                                          : 'text'
                                    }
                                    value={value}
                                    onChange={(event) => update(event.target.value)}
                                    required={field.required}
                                    placeholder={field.placeholder}
                                    className="h-9 w-full rounded-[10px] border border-border bg-background px-3 text-[12.5px] text-foreground outline-none transition-colors placeholder:text-fg-faint focus:border-border-strong focus:ring-1 focus:ring-ring/20"
                                  />
                                )}
                                {error ? (
                                  <span className="mt-1 block text-[11px] text-danger">{error}</span>
                                ) : null}
                              </label>
                            );
                          })}

                          {joinOutcome.status === 'error' && joinOutcome.message ? (
                            <p className="text-[11.5px] leading-snug text-danger">{joinOutcome.message}</p>
                          ) : null}

                          <button
                            type="submit"
                            disabled={joining}
                            className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-full bg-brand px-4 text-[13px] font-medium text-brand-foreground transition-colors hover:bg-[hsl(var(--brand-hover))] disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {joining ? 'Joining…' : 'Join waitlist'}
                          </button>
                          <p className="text-center text-[10.5px] text-fg-faint">
                            No spam. Unsubscribe any time.
                          </p>
                        </form>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="shrink-0 px-5 pb-4">
        {!hideBranding && <WidgetFooter label={poweredByLabel} />}
      </div>
    </div>
  );

  const renderView = (s: ContentSnapshot) => {
    if (s.sent) return sentView;
    if (s.roadmapCard) return roadmapDetailView(s.roadmapCard);
    if (s.changelogEntry) return changelogDetailView(s.changelogEntry);
    if (s.communityPost) return communityPostDetailView(s.communityPost);
    if (s.view === 'home') return homeView;
    if (s.view === 'compose') return composeView;
    if (s.view === 'community') return communityView;
    if (s.view === 'changelog') return changelogView;
    if (s.view === 'join') return joinView;
    return roadmapList;
  };

  return (
    <div
      style={accentStyle}
      className={cn('rounded-surface flex w-fit flex-col items-end gap-3', className)}
    >
      <AnimatePresence onExitComplete={handleExitComplete}>
        {open && (
          <motion.div
            key="feedback-panel"
            ref={panelRef}
            style={{ width: panelWidthMV, height: heightMV }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{
              opacity: 0,
              height: 0,
              transition: {
                height: SIZE_SPRING,
                opacity: { duration: 0.22, ease: EASE },
              },
            }}
            transition={PANEL_TRANSITION}
            role="dialog"
            aria-modal="false"
            aria-labelledby={titleId}
            className={cn(
              'flex items-start justify-end overflow-hidden rounded-[18px] border border-[hsl(var(--card-divider))] bg-background shadow-[0_18px_48px_-24px_rgba(15,23,42,0.32),0_2px_8px_-2px_rgba(15,23,42,0.06)]',
              'max-w-[calc(100vw-32px)]',
            )}
          >
            <motion.div
              ref={contentRef}
              className="relative flex shrink-0 flex-col"
              style={{ width: contentWidthMV, maxWidth: 'calc(100vw - 34px)' }}
            >
              <div className="flex items-center gap-2.5 p-4">
                <span id={titleId} className="sr-only">
                  {view === 'home' ? headerName : activePageLabel}
                </span>
                <div className="relative h-7 min-w-0 flex-1">
                  <motion.div
                    initial={false}
                    animate={{ opacity: view === 'home' ? 1 : 0 }}
                    transition={{ duration: 0.18, ease: EASE }}
                    aria-hidden={view !== 'home'}
                    className={cn(
                      'absolute inset-0 flex items-center gap-2.5',
                      view !== 'home' && 'pointer-events-none',
                    )}
                  >
                    <span className="grid h-7 w-7 shrink-0 place-items-center">
                      {headerLogoUrl ? (
                        <img
                          src={headerLogoUrl}
                          alt=""
                          loading="eager"
                          decoding="async"
                          className="h-full w-full object-contain"
                        />
                      ) : showRockoMark ? (
                        <RockoLogoMark size={24} />
                      ) : (
                        <span className="text-[12px] font-semibold text-fg-muted">
                          {initialsFromName(headerName)}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[14px] font-medium leading-tight text-foreground">
                      {headerName}
                    </span>
                  </motion.div>

                  <motion.div
                    initial={false}
                    animate={{ opacity: view === 'home' ? 0 : 1 }}
                    transition={{ duration: 0.18, ease: EASE }}
                    aria-hidden={view === 'home'}
                    className={cn(
                      'absolute inset-0 flex items-center gap-2.5',
                      view === 'home' && 'pointer-events-none',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => selectView('home')}
                      aria-label="Back to home"
                      tabIndex={view === 'home' ? -1 : undefined}
                      className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-[8px] text-fg-muted transition-colors hover:bg-sidebar-hover hover:text-foreground"
                    >
                      {view === 'roadmap' ? (
                        <ArrowRight size={15} strokeWidth={2.2} />
                      ) : (
                        <ArrowLeft size={15} strokeWidth={2.2} />
                      )}
                    </button>
                    <div className="relative h-full min-w-0 flex-1">
                      <AnimatePresence initial={false}>
                        <motion.span
                          key={view}
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.18, ease: EASE }}
                          className="absolute inset-0 flex min-w-0 items-center"
                        >
                          <span className="min-w-0 truncate text-[14px] font-medium leading-tight text-foreground">
                            {activePageLabel}
                          </span>
                        </motion.span>
                      </AnimatePresence>
                    </div>
                  </motion.div>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close feedback"
                  className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-[8px] text-fg-muted transition-colors hover:bg-sidebar-hover hover:text-foreground"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={15} strokeWidth={2.2} />
                </button>
              </div>

              <div className="relative overflow-hidden">
                {/* The outgoing page stays mounted beneath the incoming one until
                    the transition settles: on a width change the moving panel
                    edge wipes it away, at equal widths it simply crossfades, so
                    no swap ever blinks or jolts. */}
                {outgoing && (
                  <div
                    aria-hidden
                    style={{ width: outgoingWidth }}
                    className={cn(
                      'pointer-events-none absolute right-0 bottom-0 bg-background',
                      'transition-opacity duration-200 ease-spring',
                      resizing ? 'opacity-100' : outgoingFade ? 'opacity-0' : 'opacity-100',
                    )}
                  >
                    {renderView(outgoing)}
                  </div>
                )}

                <motion.div
                  key={
                    sent
                      ? 'sent'
                      : roadmapCard
                        ? `roadmap-${roadmapCard.id}`
                        : changelogEntry
                          ? `changelog-${changelogEntry.id}`
                          : communityPost
                            ? `community-post-${communityPost.id}`
                            : view
                  }
                  style={{ width: contentWidth }}
                  initial={{ opacity: outgoing ? 0 : 1 }}
                  animate={{ opacity: 1 }}
                  transition={bodyTransition}
                  className="relative bg-background"
                >
                  {renderView({ view, sent, roadmapCard, changelogEntry, communityPost })}
                </motion.div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {!open && (
        <motion.button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={title}
          aria-expanded={false}
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.18, ease: EASE }}
          className="grid aspect-square h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full bg-brand text-brand-foreground transition-[transform,background-color] duration-150 hover:bg-[hsl(var(--brand-hover))] active:scale-95"
        >
          {launcherMode === 'logo' && headerLogoUrl ? (
            <span className="grid h-7 w-7 place-items-center overflow-hidden rounded-full bg-background">
              <img
                src={headerLogoUrl}
                alt=""
                className="h-full w-full object-contain p-1"
              />
            </span>
          ) : (
            <HugeiconsIcon
              icon={WIDGET_LAUNCHER_ICON_COMPONENTS[launcherIcon] ?? ChatFeedback01Icon}
              size={16}
              strokeWidth={2}
            />
          )}
        </motion.button>
      )}
    </div>
  );
}

function WidgetFooter({ label }: { label: string }) {
  void label;
  return (
    <a
      href="https://askrocko.com"
      target="_blank"
      rel="noopener noreferrer"
      className="mt-4 flex items-center justify-center no-underline transition-opacity hover:opacity-80"
    >
      <PoweredByRocko className="text-fg-faint" />
    </a>
  );
}
