import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useSearchParams } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Megaphone,
  MessageSquare,
  Paperclip,
  Reply,
  Search,
  User,
  X,
} from "lucide-react";
import {
  ArrowUpBigIcon,
  CommentAdd01Icon,
  Message01Icon,
  ReplyIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { contrastTextFor } from "@shared/waitlist";
import {
  publicCommunityAuthPath,
  publicCommunityPath,
  workspaceSiteCommunityUrl,
} from "@shared/public-urls";
import {
  COMMUNITY_SECTION_META,
  type CommunityBoardAudience,
  type CommunityConfig,
  type CommunitySectionId,
} from "@shared/community";
import { COMMUNITY_MAX_ATTACHMENTS } from "@shared/community-posts";
import { PoweredByRocko } from "@/components/PoweredByRocko";
import { fetchPublicBoards, type PublicBoardSummary } from "@/lib/boards-api";
import { isAppHost } from "@/lib/custom-domains-api";
import { isLocalhost } from "@shared/host";
import {
  AccountCard as AccountCardBase,
  AccountRow as AccountRowBase,
  ReferralField,
} from "@/components/community/account-ui";
import { Composer } from "@/components/community/Composer";
import {
  OpenDropdown,
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { TextInput } from "@/components/text-input";
import {
  createCommunityFeedPost,
  createCommunityPostComment,
  fetchCommunityBoardAccess,
  fetchCommunityPostComments,
  fetchMyCommunityPostIds,
  fetchMyCommunityVotes,
  normalizeCommunityPost,
  setCommunityPostVote,
  uploadCommunityFeedAttachments,
  type CommunityAnnouncementDto,
  type CommunityCommentDto,
  type CommunityPostDto,
} from "@/lib/community-api";
import { Kanban } from "@/components/kanban";
import {
  buildAttachment,
  buildCommunityStats,
  buildDemoActivity,
  buildDemoChangelog,
  buildDemoChangelogComments,
  buildDemoComments,
  buildDemoMemberProfile,
  buildDemoMembers,
  buildDemoPosts,
  buildDemoReplies,
  buildDemoRoadmap,
  buildDemoRoadmapComments,
  buildMemberContributions,
  buildTagColors,
  changelogCommentCount,
  roadmapCommentCount,
  timeAgo,
  timeAgoLabel,
  type DemoAttachment,
  type DemoComment,
  type DemoMember,
  type DemoPost,
} from "@/lib/community-demo";
import {
  ROADMAP_STAGES,
  ROADMAP_STAGE_META,
  changelogTagColor,
  type ChangelogEntry,
  type RoadmapItem,
} from "@/lib/community-insights-store";
import { cn } from "@/lib/utils";
import {
  useCommunityLeave,
  useCommunityMember,
  useCommunitySignOut,
} from "@/hooks/use-community-member";
import { useToast } from "@/hooks/use-toast";
import type { CommunityMemberSession, MemberMembership } from "@shared/member";

const SECTION_ORDER: CommunitySectionId[] = ["feed", "changelog", "roadmap", "about"];

type CommunityTabId = CommunitySectionId;

function communityTabLabel(id: CommunityTabId): string {
  return COMMUNITY_SECTION_META[id].label;
}

function readCommunityTabParam(value: string | null): CommunityTabId | null {
  if (!value) return null;
  if ((SECTION_ORDER as readonly string[]).includes(value)) return value as CommunitySectionId;
  return null;
}

const NEUTRAL_TAG_COLOR = "#667085";

/** Topic colours resolved from the owner's tag list, shared with nested chips. */
const TagColorContext = React.createContext<Record<string, string>>({});

/** Theme variables shared by the community board and the member application. */
export function communityThemeVars(
  config: CommunityConfig,
  dark: boolean,
): React.CSSProperties {
  const accent = config.accent;
  const button = config.button ?? accent;
  return {
    "--c-bg": dark ? "#0c0d10" : "#ffffff",
    "--c-veil": dark ? "rgba(12,13,16,0.78)" : "rgba(255,255,255,0.85)",
    "--c-panel": dark ? "#121317" : "#ffffff",
    "--c-surface": dark ? "rgba(255,255,255,0.06)" : "#f7f8fa",
    "--c-page": dark ? "hsl(0 0% 12%)" : "#ffffff",
    "--c-fg": dark ? "#f2f3f5" : "#1f1f1f",
    "--c-muted": dark ? "#a3a6ae" : "#74767f",
    "--c-faint": dark ? "#7c7f88" : "#8b909b",
    "--c-border": dark ? "rgba(242,243,245,0.12)" : "rgba(15,23,42,0.08)",
    "--c-border-strong": dark ? "rgba(242,243,245,0.22)" : "rgba(15,23,42,0.16)",
    "--c-edge": dark ? "#2e3138" : "#f1f2f4",
    "--c-card-edge": dark ? "#2e3138" : "hsl(220 14% 96%)",
    "--c-hairline": dark ? "rgba(242,243,245,0.07)" : "rgba(15,23,42,0.06)",
    "--c-accent": accent,
    "--c-accent-soft": withAlpha(accent, dark ? 0.2 : 0.1),
    "--c-accent-line": withAlpha(accent, dark ? 0.42 : 0.3),
    "--c-accent-ink": mixHex(accent, dark ? [255, 255, 255] : [0, 0, 0], dark ? 0.22 : 0.14),
    "--c-accent-contrast": contrastTextFor(accent),
    "--c-button": button,
    "--c-button-contrast": contrastTextFor(button),
    "--c-shadow-card": dark ? "0 1px 2px rgba(0,0,0,0.4)" : "0 1px 2px rgba(15,23,42,0.05)",
    "--c-shadow-lift": dark
      ? "0 8px 30px -12px rgba(0,0,0,0.6)"
      : "0 4px 20px -10px rgba(15,23,42,0.16)",
    colorScheme: dark ? "dark" : "light",
  } as React.CSSProperties;
}

/** Muted avatar ramp, deterministic per member, never neon. */
const AVATAR_PALETTE = [
  "#6b7fd7",
  "#7d6bc4",
  "#b06a8f",
  "#c07a5b",
  "#5f9e8f",
  "#7a9e5f",
  "#5b8bb0",
  "#9a7bb0",
  "#b0935b",
  "#6f8f6b",
];

/** Primary actions inside a community wear the community's button colour. */
const PRIMARY_BUTTON_STYLE: React.CSSProperties = {
  background: "var(--c-button)",
  color: "var(--c-button-contrast)",
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const value = parseInt(full.slice(0, 6) || "000000", 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function mixHex(hex: string, target: [number, number, number], weight: number): string {
  const [r, g, b] = hexToRgb(hex);
  const blend = (channel: number, other: number) => Math.round(channel + (other - channel) * weight);
  const toHex = (value: number) => value.toString(16).padStart(2, "0");
  return `#${toHex(blend(r, target[0]))}${toHex(blend(g, target[1]))}${toHex(blend(b, target[2]))}`;
}

function formatEntryDate(value: string): string {
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function ArchMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 24" className={className} aria-hidden="true">
      <path d="M2 24a18 18 0 0 1 36 0H30a10 10 0 0 0-20 0H2Z" fill="currentColor" />
      <path d="M12 24a8 8 0 0 1 16 0H12Z" fill="currentColor" fillOpacity={0.55} />
    </svg>
  );
}

function BrandMark({ config, size = 28 }: { config: CommunityConfig; size?: number }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [config.logoUrl]);
  if (config.logoUrl && !broken) {
    return (
      <img
        src={config.logoUrl}
        alt=""
        onError={() => setBroken(true)}
        className="shrink-0 object-contain"
        style={{ height: size, width: "auto", maxWidth: size * 5 }}
      />
    );
  }
  return (
    <span
      className="grid shrink-0 place-items-center rounded-[8px] text-[var(--c-accent-contrast)]"
      style={{ width: size, height: size, background: "var(--c-accent)" }}
    >
      <ArchMark className="h-[11px] w-[15px]" />
    </span>
  );
}

function Avatar({ member, size = 40, ring }: { member: DemoMember; size?: number; ring?: string }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-medium text-white"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, size * 0.4),
        background: AVATAR_PALETTE[Math.abs(member.hue) % AVATAR_PALETTE.length],
        boxShadow: ring ? `0 0 0 2px ${ring}` : undefined,
      }}
      title={member.name}
    >
      {member.avatarUrl ? (
        <img src={member.avatarUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        member.initials
      )}
    </span>
  );
}

function firstNameFromUser(
  user: { displayName?: string | null; username?: string | null; email?: string | null } | null | undefined,
): string | null {
  const display = user?.displayName?.trim();
  if (display) return display.split(/\s+/)[0];
  const username = user?.username?.trim();
  if (username) return username.split(/[\s._-]+/)[0];
  const email = user?.email?.trim();
  return email ? email.split("@")[0] : null;
}

function initialsFromName(name: string): string {
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
}

/** Member-facing shape used across the renderer, sourced from the community account. */
type CommunityViewer = {
  displayName?: string | null;
  username?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  createdAt?: string | Date | null;
};

function viewerFromSession(session: CommunityMemberSession | null | undefined): CommunityViewer | null {
  if (!session) return null;
  const email = session.account.email;
  return {
    displayName: session.account.name,
    username: email.split("@")[0],
    email,
    avatarUrl: session.account.avatarUrl,
    createdAt: session.account.createdAt,
  };
}

/** Member sign-in keeps members on their board, never on the product auth. */
function communitySignInHref(slug: string, next?: string): string {
  const path = publicCommunityAuthPath(slug);
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

function CommunityAccount({
  user,
  firstName,
  onAccount,
  guestSignIn,
  disabled = false,
  loading = false,
}: {
  user: CommunityViewer | null | undefined;
  firstName: string | null;
  onAccount: () => void;
  /** Real boards send signed-out guests straight to member sign-in. */
  guestSignIn?: () => void;
  /** Editor previews show the avatar but keep it inert. */
  disabled?: boolean;
  /** Avoid flashing the guest sign-in icon while the session resolves. */
  loading?: boolean;
}) {
  const name = user?.displayName?.trim() || user?.username?.trim() || firstName || "";
  const initials = initialsFromName(name);

  const avatar = (
    <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-[10px] bg-[var(--c-accent-soft)] text-[13px] font-semibold leading-none text-[var(--c-accent-ink)] max-md:h-9 max-md:w-9">
      {user?.avatarUrl ? (
        <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
      ) : initials ? (
        initials
      ) : (
        <User size={14} strokeWidth={2} />
      )}
    </span>
  );

  if (loading) {
    return (
      <div className="relative shrink-0" aria-hidden="true">
        <span className="block h-8 w-8 animate-pulse rounded-[10px] bg-[var(--c-surface)] max-md:h-9 max-md:w-9" />
      </div>
    );
  }

  if (disabled) {
    return (
      <div className="relative shrink-0" aria-hidden="true">
        {avatar}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        if (!user) {
          guestSignIn?.();
          return;
        }
        onAccount();
      }}
      aria-label={user ? "Open account" : "Sign in to community"}
      className="block shrink-0 rounded-[10px] transition-opacity hover:opacity-80"
    >
      {avatar}
    </button>
  );
}

/** Sidebar attribution, using the shared Powered By Rocko lockup. */
function RockoBadge({ tone = "default" }: { tone?: "default" | "inverse" }) {
  return (
    <a
      href="/"
      aria-label="Powered By Rocko"
      className="inline-flex select-none items-center no-underline transition-opacity hover:opacity-80"
    >
      <PoweredByRocko
        tone={tone === "inverse" ? "light" : "default"}
        style={tone === "inverse" ? undefined : { color: "var(--c-muted)" }}
      />
    </a>
  );
}

function SoftTag({
  label,
  color = NEUTRAL_TAG_COLOR,
  className,
}: {
  label: string;
  color?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-[12px] font-medium sm:h-7",
        className,
      )}
      style={{
        background: withAlpha(color, 0.1),
        color: `color-mix(in srgb, ${color} 74%, var(--c-fg) 26%)`,
      }}
    >
      {label}
    </span>
  );
}

function TagChip({ tag, className }: { tag: string; className?: string }) {
  const tagColors = useContext(TagColorContext);
  if (!tag) return null;
  return <SoftTag label={tag} color={tagColors[tag]} className={className} />;
}

type PreviewPost = { title: string; body?: string; author?: DemoMember };

function ImagePreview({
  attachment,
  post,
  onClose,
}: {
  attachment: DemoAttachment;
  post?: PreviewPost;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={attachment.name}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 sm:p-8"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="relative flex max-h-[88vh] max-w-full items-stretch overflow-hidden rounded-[16px] shadow-[0_24px_80px_rgba(0,0,0,0.45)]"
      >
        <img
          src={attachment.url}
          alt={attachment.name}
          className="block h-auto max-h-[88vh] w-auto max-w-full object-contain"
        />
        {post && (
          <div className="hidden w-[320px] shrink-0 flex-col overflow-y-auto bg-[var(--c-panel)] p-6 md:flex">
            {post.author && (
              <div className="flex items-center gap-2.5">
                <Avatar member={post.author} size={32} />
                <p className="min-w-0 truncate text-[13px] font-medium leading-tight text-[var(--c-fg)]">
                  {post.author.name}
                </p>
              </div>
            )}
            <h2 className="mt-4 text-[18px] font-semibold leading-snug tracking-[-0.01em] text-[var(--c-fg)]">
              {post.title}
            </h2>
            {post.body && (
              <p className="mt-2.5 text-[13px] leading-[1.7] text-[var(--c-muted)]">{post.body}</p>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close preview"
          title="Close"
          className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white transition-colors hover:bg-black/75"
        >
          <X size={16} strokeWidth={2.5} />
        </button>
      </div>
    </div>,
    document.body,
  );
}

function AttachmentList({
  attachments,
  post,
  size = "sm",
  className,
}: {
  attachments?: DemoAttachment[];
  post?: PreviewPost;
  size?: "sm" | "lg";
  className?: string;
}) {
  const [preview, setPreview] = useState<DemoAttachment | null>(null);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  if (!attachments || attachments.length === 0) return null;
  return (
    <>
      <div className={cn("flex flex-wrap gap-2", className)}>
        {attachments.map((attachment) => {
          if (attachment.kind === "image" && !broken[attachment.id]) {
            return (
              <button
                key={attachment.id}
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setPreview(attachment);
                }}
                aria-label={`Preview ${attachment.name}`}
                className="block cursor-zoom-in overflow-hidden rounded-[10px] border border-[var(--c-border)]"
              >
                <img
                  src={attachment.url}
                  alt={attachment.name}
                  onError={() => setBroken((prev) => ({ ...prev, [attachment.id]: true }))}
                  className={cn(
                    "object-cover",
                    size === "lg" ? "max-h-[340px] w-auto" : "h-16 w-16",
                  )}
                />
              </button>
            );
          }
          return (
            <a
              key={attachment.id}
              href={attachment.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex max-w-[240px] items-center gap-1.5 rounded-[10px] border border-[var(--c-border)] bg-[var(--c-panel)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--c-muted)] no-underline transition-colors hover:text-[var(--c-fg)]"
            >
              <Paperclip size={12} strokeWidth={2} className="shrink-0" />
              <span className="truncate">{attachment.name}</span>
            </a>
          );
        })}
      </div>
      {preview && (
        <ImagePreview attachment={preview} post={post} onClose={() => setPreview(null)} />
      )}
    </>
  );
}

const CHIP_CLASS =
  "inline-flex h-8 min-w-0 max-w-full items-center justify-center gap-[6px] rounded-full border px-3.5 text-[12px] font-medium leading-tight transition-[background-color,border-color,color,transform] duration-200 ease-out active:scale-[0.96] sm:h-7 sm:px-3";

function FilterChip({
  label,
  dot,
  accent,
  active,
  onClick,
  chevron = false,
  expanded = false,
}: {
  label: string;
  dot?: string;
  accent: string;
  active: boolean;
  onClick: () => void;
  /** Mobile stack picker: a right chevron replaces the colour dot. */
  chevron?: boolean;
  expanded?: boolean;
}) {
  const color = dot ?? accent;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={chevron ? undefined : active}
      aria-expanded={chevron ? expanded : undefined}
      aria-haspopup={chevron ? "listbox" : undefined}
      className={cn(
        CHIP_CLASS,
        active
          ? "border-transparent"
          : "border-[var(--c-edge)] bg-[var(--c-panel)] text-[var(--c-muted)] hover:text-[var(--c-fg)]",
      )}
      style={
        active
          ? {
              background: withAlpha(color, 0.12),
              color: `color-mix(in srgb, ${color} 74%, var(--c-fg) 26%)`,
            }
          : undefined
      }
    >
      {chevron ? (
        <ChevronRight
          size={12}
          strokeWidth={2.2}
          aria-hidden
          className={cn("shrink-0 transition-transform duration-200", expanded && "rotate-90")}
        />
      ) : (
        dot && (
          <span
            aria-hidden
            className="h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-200"
            style={{ background: dot }}
          />
        )
      )}
      <span className="relative z-[1] truncate">{label}</span>
    </button>
  );
}

function MobileStackFilter({
  tags,
  counts,
  tagColors,
  value,
  onChange,
  accent,
}: {
  tags: string[];
  counts: Record<string, number>;
  tagColors: Record<string, string>;
  value: string | "all";
  onChange: (tag: string | "all") => void;
  accent: string;
}) {
  const [open, setOpen] = useState(false);
  const selectedColor = value === "all" ? accent : tagColors[value] ?? accent;
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);

  const choose = (tag: string | "all") => {
    onChange(tag);
    setOpen(false);
  };

  return (
    <div className="relative min-w-0 max-w-full lg:hidden">
      <OpenDropdown
        open={open}
        onClick={() => setOpen((current) => !current)}
        chevron={false}
        aria-label="Filter by tag"
        className={cn(
          "h-8 w-auto max-w-[190px] justify-start gap-1.5 border px-3 text-[12px] font-medium",
          value === "all"
            ? "border-[var(--c-edge)] bg-[var(--c-panel)] text-[var(--c-muted)] hover:text-[var(--c-fg)]"
            : "border-transparent",
        )}
        style={
          value === "all"
            ? undefined
            : {
                background: withAlpha(selectedColor, 0.12),
                color: `color-mix(in srgb, ${selectedColor} 74%, var(--c-fg) 26%)`,
              }
        }
      >
        <span
          aria-hidden
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ background: selectedColor }}
        />
        <span className="min-w-0 flex-1 truncate text-left">
          {value === "all" ? "All tags" : value}
        </span>
        <ChevronDown
          size={12}
          strokeWidth={2.2}
          className={cn("shrink-0 transition-transform duration-200", open && "rotate-180")}
        />
      </OpenDropdown>

      {open && (
        <>
          <OpenDropdownBackdrop onClick={() => setOpen(false)} />
          <OpenDropdownMenu align="left" className="w-[230px]">
            <OpenDropdownItem selected={value === "all"} onClick={() => choose("all")}>
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: accent }}
                />
                <span className="min-w-0 flex-1 truncate">All tags</span>
                <span className="shrink-0 text-[11px] tabular-nums text-[var(--c-faint)]">
                  {total}
                </span>
              </span>
            </OpenDropdownItem>
            <div aria-hidden className="mx-1 my-0.5 h-px bg-[var(--c-hairline)]" />
            {tags.map((tag) => (
              <OpenDropdownItem
                key={tag}
                selected={value === tag}
                onClick={() => choose(tag)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: tagColors[tag] ?? accent }}
                  />
                  <span className="min-w-0 flex-1 truncate">{tag}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--c-faint)]">
                    {counts[tag] ?? 0}
                  </span>
                </span>
              </OpenDropdownItem>
            ))}
          </OpenDropdownMenu>
        </>
      )}
    </div>
  );
}

function TabNav({
  enabled,
  activeTab,
  onSelect,
  className,
  itemClassName,
  indicatorClassName = "bottom-0",
}: {
  enabled: CommunityTabId[];
  activeTab: CommunityTabId;
  onSelect: (id: CommunityTabId) => void;
  className?: string;
  itemClassName?: string;
  indicatorClassName?: string;
}) {
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });
  const [ready, setReady] = useState(false);
  const enabledKey = enabled.join("|");

  useLayoutEffect(() => {
    const update = () => {
      const el = itemRefs.current[activeTab];
      if (!el) return;
      const left = el.offsetLeft;
      const width = el.offsetWidth;
      setIndicator((prev) => (prev.left === left && prev.width === width ? prev : { left, width }));
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [activeTab, enabledKey]);

  useLayoutEffect(() => {
    if (ready) return;
    const raf = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  return (
    <nav className={cn("relative", className)}>
      {enabled.map((id) => (
        <React.Fragment key={id}>
          <button
            ref={(node) => {
              itemRefs.current[id] = node;
            }}
            type="button"
            onClick={() => onSelect(id)}
            aria-current={activeTab === id ? "page" : undefined}
            className={cn(
              "shrink-0 font-medium transition-colors",
              itemClassName,
              activeTab === id
                ? "font-semibold text-[var(--c-fg)]"
                : "text-[var(--c-muted)] hover:text-[var(--c-fg)]",
            )}
          >
            {communityTabLabel(id)}
          </button>
        </React.Fragment>
      ))}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute h-[2px] rounded-full bg-[var(--c-fg)]",
          indicatorClassName,
          ready && "transition-[left,width] duration-300 ease-out",
        )}
        style={{ left: indicator.left, width: indicator.width }}
      />
    </nav>
  );
}

function PostEngagement({
  likes,
  comments,
  liked,
  locked = false,
  countIncludesVote = false,
  onLike,
  onOpenComments,
  upvoteLabel = "Upvote",
}: {
  likes: number;
  comments: number;
  liked: boolean;
  locked?: boolean;
  /** The stored count already includes this viewer's vote. */
  countIncludesVote?: boolean;
  onLike: () => void;
  onOpenComments?: () => void;
  upvoteLabel?: string;
}) {
  // The base count already includes the author's automatic upvote, so the
  // viewer's local vote only adds when the control is actually theirs.
  const displayLikes = countIncludesVote
    ? likes
    : likes + (!locked && liked ? 1 : 0);

  const commentClasses = cn(
    "flex shrink-0 items-center gap-1 whitespace-nowrap rounded-r-full border border-l-0 border-[var(--c-border)] bg-[var(--c-panel)] pl-1.5 pr-2 text-[11px] font-semibold tabular-nums text-[var(--c-muted)] sm:pl-2 sm:pr-2.5 sm:text-[11.5px]",
    onOpenComments &&
      "transition-colors hover:bg-[var(--c-surface)] hover:text-[var(--c-fg)]",
  );

  const commentInner = (
    <>
      <HugeiconsIcon icon={Message01Icon} size={12} strokeWidth={2} className="shrink-0" />
      {comments}
    </>
  );

  return (
    <div className="flex h-7 shrink-0 items-stretch">
      <button
        type="button"
        title={locked ? "You upvoted your own thread" : "Upvote"}
        disabled={locked}
        onClick={(event) => {
          event.stopPropagation();
          onLike();
        }}
        aria-pressed={liked}
        aria-label={upvoteLabel}
        className={cn(
          "flex shrink-0 items-center gap-1 whitespace-nowrap rounded-l-full border border-r-0 pl-2 pr-1.5 text-[11px] font-semibold tabular-nums transition-all sm:pl-2.5 sm:pr-2 sm:text-[11.5px]",
          locked
            ? "cursor-default border-[var(--c-border)] bg-[var(--c-surface)] text-[var(--c-faint)]"
            : liked
              ? "border-[var(--c-accent-soft)] bg-[var(--c-accent-soft)] text-[var(--c-accent)] active:brightness-95"
              : "border-[var(--c-border)] bg-[var(--c-panel)] text-[var(--c-muted)] hover:bg-[var(--c-surface)] hover:text-[var(--c-fg)] active:brightness-95",
        )}
      >
        <HugeiconsIcon
          icon={ArrowUpBigIcon}
          size={14}
          strokeWidth={liked ? 0 : 2}
          className={liked ? "shrink-0 fill-current" : "shrink-0"}
        />
        {displayLikes || upvoteLabel}
      </button>
      <span aria-hidden className="w-px shrink-0 bg-[var(--c-border)]" />
      {onOpenComments ? (
        <button
          type="button"
          title="Comments"
          onClick={(event) => {
            event.stopPropagation();
            onOpenComments();
          }}
          aria-label={`${comments} comments`}
          className={commentClasses}
        >
          {commentInner}
        </button>
      ) : (
        <span aria-label={`${comments} comments`} className={commentClasses}>
          {commentInner}
        </span>
      )}
    </div>
  );
}

function PostRow({
  post,
  liked,
  locked = false,
  divider = false,
  dense = false,
  showTime = true,
  countIncludesVote = false,
  onLike,
  onOpen,
  onOpenMember,
}: {
  post: DemoPost;
  liked: boolean;
  locked?: boolean;
  divider?: boolean;
  dense?: boolean;
  showTime?: boolean;
  countIncludesVote?: boolean;
  onLike: () => void;
  onOpen: () => void;
  onOpenMember?: (member: DemoMember) => void;
}) {
  const tagColors = useContext(TagColorContext);
  return (
    <article
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        "relative flex cursor-pointer items-start gap-3.5 outline-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--c-accent)]",
        dense ? "py-3" : "py-4",
      )}
    >
      {divider && (
        <span
          aria-hidden
          className="absolute left-[46px] right-0 top-0 h-px bg-[var(--c-hairline)]"
        />
      )}
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onOpenMember?.(post.author);
        }}
        aria-label={`View ${post.author.name}'s profile`}
        className="shrink-0 rounded-full transition-opacity hover:opacity-85"
      >
        <Avatar member={post.author} size={32} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-[12px] leading-none text-[var(--c-muted)]">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenMember?.(post.author);
            }}
            className="font-medium text-[var(--c-fg)] transition-colors hover:text-[var(--c-accent)]"
          >
            {post.author.name}
          </button>
          {showTime && <span>{timeAgoLabel(post.createdAt)}</span>}
        </p>
        <div className="mt-2 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-5">
          <div className="min-w-0 flex-1">
            <h3 className="text-[14.5px] font-[470] leading-[1.4] tracking-[-0.01em]">
              {post.title}
              {post.tag && (
                <span
                  className="ml-1.5 whitespace-nowrap text-[11px] font-medium tracking-[0.01em]"
                  style={{ color: tagColors[post.tag] }}
                >
                  /{post.tag}
                </span>
              )}
            </h3>
            {post.body && (
              <p className="mt-0.5 line-clamp-2 text-[13px] leading-[1.6] text-[var(--c-muted)]">
                {post.body}
              </p>
            )}
            <AttachmentList attachments={post.attachments} post={post} className="mt-2" />
          </div>
          <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2.5">
            <PostEngagement
              likes={post.likes}
              comments={post.comments}
              liked={liked}
              locked={locked}
              countIncludesVote={countIncludesVote}
              onLike={onLike}
              onOpenComments={onOpen}
            />
          </div>
        </div>
      </div>
    </article>
  );
}

function PostDetail({
  post,
  slug,
  members,
  accent,
  liked,
  locked = false,
  demo = false,
  countIncludesVote = false,
  onLike,
  onComment,
  openSignal,
  onOpenMember,
  user,
  readOnly = false,
}: {
  post: DemoPost;
  slug: string;
  members: DemoMember[];
  accent: string;
  liked: boolean;
  locked?: boolean;
  demo?: boolean;
  countIncludesVote?: boolean;
  onLike: () => void;
  onComment: () => void;
  openSignal: number;
  onOpenMember?: (member: DemoMember) => void;
  user?: CommunityViewer | null;
  /** Status pages read updates without comments or reply controls. */
  readOnly?: boolean;
}) {
  const comments = useMemo(
    () => (demo ? buildDemoComments(slug, post, members) : []),
    [demo, slug, post, members],
  );
  const [commentCount, setCommentCount] = useState(post.comments);

  return (
    <div className="w-full pb-4">
      <article>
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={() => onOpenMember?.(post.author)}
            aria-label={`View ${post.author.name}'s profile`}
            className="shrink-0 rounded-full transition-opacity hover:opacity-85"
          >
            <Avatar member={post.author} size={36} />
          </button>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[13px] leading-none text-[var(--c-fg)]">
              <button
                type="button"
                onClick={() => onOpenMember?.(post.author)}
                className="truncate font-medium transition-colors hover:text-[var(--c-accent)]"
              >
                {post.author.name}
              </button>
            </p>
            <p className="mt-1 text-[12.5px] text-[var(--c-muted)]">
              {timeAgoLabel(post.createdAt)}
            </p>
          </div>
        </div>

        <h1 className="mt-4 text-[24px] font-[470] leading-[1.2] tracking-[-0.02em] text-balance sm:text-[26px]">
          {post.title}
        </h1>

        {post.body && (
          <p className="mt-3.5 whitespace-pre-line text-[14.5px] leading-[1.75] text-[var(--c-muted)]">
            {post.body}
          </p>
        )}

        <AttachmentList attachments={post.attachments} post={post} size="lg" className="mt-3.5" />

        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <TagChip tag={post.tag} className="h-7 px-2 text-[11px] sm:px-2.5 sm:text-[12px]" />
          <PostEngagement
            likes={post.likes}
            comments={readOnly ? post.comments : commentCount}
            liked={liked}
            locked={locked}
            countIncludesVote={countIncludesVote}
            onLike={onLike}
          />
          {!readOnly && (
            <button
              type="button"
              onClick={onComment}
              className={cn(
                CHIP_CLASS,
                "ml-auto shrink-0 border-transparent hover:brightness-95",
              )}
              style={PRIMARY_BUTTON_STYLE}
            >
              <HugeiconsIcon icon={CommentAdd01Icon} size={14} strokeWidth={2} />
              Comment
            </button>
          )}
        </div>
      </article>

      {!readOnly && (
        <>
          <div className="mt-7 h-px bg-[var(--c-edge)]" />

          <section className="mt-6">
            <CommentThread
              baseComments={comments}
              post={post}
              slug={demo ? undefined : slug}
              postId={demo ? undefined : post.id}
              remote={!demo}
              onCountChange={setCommentCount}
              openSignal={openSignal}
              onOpenMember={onOpenMember}
              user={user}
            />
          </section>
        </>
      )}
    </div>
  );
}

type ReplyTarget = { commentId: string; replyId: string | null; name: string };

function CommentThread({
  baseComments,
  post,
  slug,
  postId,
  remote = false,
  onCountChange,
  openSignal = 0,
  onOpenMember,
  user: userProp,
}: {
  baseComments: DemoComment[];
  post?: PreviewPost;
  slug?: string;
  postId?: string;
  remote?: boolean;
  onCountChange?: (count: number) => void;
  openSignal?: number;
  onOpenMember?: (member: DemoMember) => void;
  /** Board-resolved viewer (already respects per-community sign-out). */
  user?: CommunityViewer | null;
}) {
  const user = userProp ?? null;
  const [composerOpen, setComposerOpen] = useState(false);
  const seenSignalRef = useRef(openSignal);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const replyBoxRef = useRef<HTMLDivElement | null>(null);
  const [commentText, setCommentText] = useState("");
  const [commentAttachments, setCommentAttachments] = useState<DemoAttachment[]>([]);
  const [addedComments, setAddedComments] = useState<DemoComment[]>([]);
  const [likedComments, setLikedComments] = useState<Record<string, boolean>>({});
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyAttachments, setReplyAttachments] = useState<DemoAttachment[]>([]);
  const [replyMap, setReplyMap] = useState<Record<string, DemoComment[]>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const queryClient = useQueryClient();

  const commentsQuery = useQuery({
    queryKey: ["community-post-comments", slug, postId],
    queryFn: () => fetchCommunityPostComments(slug as string, postId as string),
    enabled: Boolean(remote && slug && postId),
    staleTime: 0,
  });

  const remoteComments = useMemo(() => {
    const rows = commentsQuery.data ?? [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const top: DemoComment[] = [];
    const replies: Record<string, DemoComment[]> = {};

    const toComment = (row: CommunityCommentDto): DemoComment => {
      const parent = row.parentId ? byId.get(row.parentId) : null;
      const name = row.authorName.trim() || "Member";
      return {
        id: row.id,
        author: {
          id: row.authorId ?? `commenter-${row.id}`,
          name,
          initials: initialsFromName(name) || "M",
          hue: hashHue(name),
          avatarUrl: row.authorAvatarUrl,
          joinedAt: row.createdAt,
          referrals: 0,
          posts: 0,
          badge: null,
        },
        body: row.body,
        createdAt: row.createdAt,
        likes: 0,
        replies: 0,
        attachments: row.attachments.map((attachment, index) => ({
          id: `${row.id}-attachment-${index}`,
          name: attachment.name,
          url: attachment.url,
          kind: attachment.kind,
          size: attachment.size,
        })),
        replyTo: parent?.authorName,
        replyToId: parent?.id,
      };
    };

    const rootOf = (row: CommunityCommentDto): string | null => {
      const seen = new Set<string>();
      let current = row;
      while (current.parentId) {
        if (seen.has(current.parentId)) return null;
        seen.add(current.parentId);
        const parent = byId.get(current.parentId);
        if (!parent) return null;
        current = parent;
      }
      return current.id;
    };

    for (const row of rows) {
      if (!row.parentId || !byId.has(row.parentId)) {
        top.push(toComment(row));
        continue;
      }
      const rootId = rootOf(row);
      if (!rootId || rootId === row.id) {
        top.push(toComment(row));
        continue;
      }
      const bucket = replies[rootId] ?? [];
      bucket.push(toComment(row));
      replies[rootId] = bucket;
    }

    return { top, replies };
  }, [commentsQuery.data]);

  const allComments = useMemo(
    () => (remote ? remoteComments.top : [...baseComments, ...addedComments]),
    [remote, remoteComments.top, baseComments, addedComments],
  );

  const repliesFor = (commentId: string): DemoComment[] =>
    remote ? remoteComments.replies[commentId] ?? [] : replyMap[commentId] ?? [];

  const totalCommentCount = useMemo(() => {
    if (remote) return commentsQuery.data?.length ?? allComments.length;
    return (
      allComments.length +
      Object.values(replyMap).reduce((total, replies) => total + replies.length, 0)
    );
  }, [remote, commentsQuery.data, allComments.length, replyMap]);

  useEffect(() => {
    if (remote && commentsQuery.isLoading) return;
    onCountChange?.(totalCommentCount);
  }, [remote, commentsQuery.isLoading, totalCommentCount, onCountChange]);

  useEffect(() => {
    if (openSignal > seenSignalRef.current) setComposerOpen(true);
    seenSignalRef.current = openSignal;
  }, [openSignal]);

  useEffect(() => {
    if (!composerOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (composerRef.current?.contains(event.target as Node)) return;
      if (!commentText.trim() && commentAttachments.length === 0) setComposerOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [composerOpen, commentText, commentAttachments]);

  useEffect(() => {
    if (!replyTarget) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.("[data-reply-toggle]")) return;
      if (replyBoxRef.current?.contains(target as Node)) return;
      if (!replyDraft.trim() && replyAttachments.length === 0) setReplyTarget(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [replyTarget, replyDraft, replyAttachments]);

  const replyAuthor = useMemo<DemoMember>(() => {
    const name =
      user?.displayName?.trim() || user?.username?.trim() || user?.email?.split("@")[0] || "You";
    return {
      id: "me",
      name,
      initials: initialsFromName(name) || "Y",
      hue: name.length,
      joinedAt: new Date().toISOString(),
      referrals: 0,
      posts: 0,
      badge: null,
    };
  }, [user]);

  const toggleReply = (target: ReplyTarget) => {
    setReplyDraft("");
    setReplyAttachments([]);
    setReplyTarget((prev) =>
      prev?.commentId === target.commentId && prev?.replyId === target.replyId ? null : target,
    );
  };

  const attachFiles = (
    files: File[],
    setter: React.Dispatch<React.SetStateAction<DemoAttachment[]>>,
  ) => {
    setter((prev) => [...prev, ...files.map(buildAttachment)]);
  };

  const removeAttachment = (
    id: string,
    setter: React.Dispatch<React.SetStateAction<DemoAttachment[]>>,
  ) => {
    setter((prev) => {
      const target = prev.find((attachment) => attachment.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((attachment) => attachment.id !== id);
    });
  };

  const submitComment = async () => {
    const body = commentText.trim();
    if (!body && (remote || commentAttachments.length === 0)) return;
    if (remote) {
      if (!slug || !postId) return;
      setSubmitting(true);
      setSubmitError("");
      try {
        await createCommunityPostComment(slug, postId, { body });
        setCommentText("");
        setCommentAttachments([]);
        await commentsQuery.refetch();
        void queryClient.invalidateQueries({ queryKey: ["community"] });
      } catch (error) {
        setSubmitError(error instanceof Error ? error.message : "Failed to save comment");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    setAddedComments((prev) => [
      ...prev,
      {
        id: `c-local-${Date.now()}`,
        author: replyAuthor,
        body,
        createdAt: new Date().toISOString(),
        likes: 0,
        replies: 0,
        attachments: commentAttachments,
      },
    ]);
    setCommentText("");
    setCommentAttachments([]);
  };

  const submitReply = async (target: ReplyTarget) => {
    const body = replyDraft.trim();
    if (!body && (remote || replyAttachments.length === 0)) return;
    if (remote) {
      if (!slug || !postId) return;
      setSubmitting(true);
      setSubmitError("");
      try {
        await createCommunityPostComment(slug, postId, {
          body,
          parentId: target.replyId ?? target.commentId,
        });
        setReplyDraft("");
        setReplyAttachments([]);
        setReplyTarget(null);
        await commentsQuery.refetch();
        void queryClient.invalidateQueries({ queryKey: ["community"] });
      } catch (error) {
        setSubmitError(error instanceof Error ? error.message : "Failed to save reply");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    const reply: DemoComment = {
      id: `${target.replyId ?? target.commentId}-r-${Date.now()}`,
      author: replyAuthor,
      body,
      createdAt: new Date().toISOString(),
      likes: 0,
      replies: 0,
      attachments: replyAttachments,
      replyTo: target.replyId ? target.name : undefined,
      replyToId: target.replyId ?? undefined,
    };
    setReplyMap((prev) => ({
      ...prev,
      [target.commentId]: [...(prev[target.commentId] ?? []), reply],
    }));
    setReplyDraft("");
    setReplyAttachments([]);
    setReplyTarget(null);
  };

  return (
    <div>
      {composerOpen && (
        <div ref={composerRef}>
          <Composer
            value={commentText}
            onChange={setCommentText}
            placeholder="Write a comment…"
            submitLabel="Comment"
            rows={1}
            autoFocus
            allowAttachments={!remote}
            submitting={submitting}
            attachments={commentAttachments}
            onAttachFiles={(files) => attachFiles(files, setCommentAttachments)}
            onRemoveAttachment={(id) => removeAttachment(id, setCommentAttachments)}
            onSubmit={() => void submitComment()}
          />
        </div>
      )}

      {submitError && (
        <p className="mt-3 text-[12px] font-medium text-danger">{submitError}</p>
      )}

      {allComments.length === 0 ? (
        <div className="mt-5 px-6 py-12 text-center">
          <span className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[var(--c-surface)] text-[var(--c-muted)]">
            <HugeiconsIcon icon={Message01Icon} size={18} strokeWidth={1.8} />
          </span>
          <p className="mt-3 text-[14px] font-semibold">No comments yet</p>
          <p className="mt-1 text-[12.5px] text-[var(--c-muted)]">
            Be the first to share what you think.
          </p>
        </div>
      ) : (
        <div className="mt-5">
          {allComments.map((comment) => {
            const commentLiked = Boolean(likedComments[comment.id]);
            const replies = repliesFor(comment.id);
            const replyIndex = new Map(replies.map((row) => [row.id, row]));
            const replyDepth = (reply: DemoComment) => {
              let depth = 0;
              let cursor = reply;
              const seen = new Set<string>();
              while (
                cursor.replyToId &&
                replyIndex.has(cursor.replyToId) &&
                !seen.has(cursor.replyToId)
              ) {
                seen.add(cursor.replyToId);
                cursor = replyIndex.get(cursor.replyToId)!;
                depth += 1;
              }
              return Math.min(depth, 4);
            };
            const engagement = (
              <PostEngagement
                likes={comment.likes + (commentLiked ? 1 : 0)}
                comments={comment.replies + replies.length}
                liked={commentLiked}
                onLike={() =>
                  setLikedComments((prev) => ({ ...prev, [comment.id]: !prev[comment.id] }))
                }
              />
            );
            return (
              <div key={comment.id} className="py-4">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenMember?.(comment.author)}
                    aria-label={`View ${comment.author.name}'s profile`}
                    className="shrink-0 rounded-full transition-opacity hover:opacity-85"
                  >
                    <Avatar member={comment.author} size={32} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-[12.5px] leading-none text-[var(--c-muted)]">
                      <button
                        type="button"
                        onClick={() => onOpenMember?.(comment.author)}
                        className="font-medium text-[var(--c-fg)] transition-colors hover:text-[var(--c-accent)]"
                      >
                        {comment.author.name}
                      </button>
                      <span>{timeAgoLabel(comment.createdAt)}</span>
                    </p>
                    {comment.body && (
                      <p className="mt-1.5 text-[13.5px] leading-[1.65] text-[var(--c-muted)]">
                        {comment.body}
                      </p>
                    )}
                    <AttachmentList attachments={comment.attachments} post={post} className="mt-2" />
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        data-reply-toggle
                        onClick={() => toggleReply({ commentId: comment.id, replyId: null, name: comment.author.name })}
                        aria-expanded={replyTarget?.commentId === comment.id && !replyTarget.replyId}
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--c-muted)] transition-colors hover:text-[var(--c-fg)]"
                      >
                        <HugeiconsIcon icon={ReplyIcon} size={12} strokeWidth={2} />
                        Reply
                      </button>
                      <div className="sm:hidden">{engagement}</div>
                    </div>
                  </div>
                  <div className="hidden sm:block">{engagement}</div>
                </div>

                {replies.length > 0 && (
                  <div className="mt-3 space-y-3">
                    {replies.map((reply) => {
                      const depth = replyDepth(reply);
                      return (
                        <div
                          key={reply.id}
                          className={cn(
                            "flex items-start gap-3",
                            depth > 0 && "border-l border-[var(--c-hairline)] pl-4",
                          )}
                          style={{ marginLeft: 44 + depth * 24 }}
                        >
                        <button
                          type="button"
                          onClick={() => onOpenMember?.(reply.author)}
                          aria-label={`View ${reply.author.name}'s profile`}
                          className="shrink-0 rounded-full transition-opacity hover:opacity-85"
                        >
                          <Avatar member={reply.author} size={24} />
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1.5 text-[12.5px] leading-none text-[var(--c-muted)]">
                            <button
                              type="button"
                              onClick={() => onOpenMember?.(reply.author)}
                              className="font-medium text-[var(--c-fg)] transition-colors hover:text-[var(--c-accent)]"
                            >
                              {reply.author.name}
                            </button>
                            <span>{timeAgoLabel(reply.createdAt)}</span>
                          </p>
                          {reply.replyTo && (
                            <p className="mt-1 text-[11.5px] leading-none text-[var(--c-faint)]">
                              Replying to {reply.replyTo}
                            </p>
                          )}
                          {reply.body && (
                            <p className="mt-1.5 text-[13px] leading-[1.6] text-[var(--c-muted)]">
                              {reply.body}
                            </p>
                          )}
                          <AttachmentList attachments={reply.attachments} post={post} className="mt-1.5" />
                          <button
                            type="button"
                            data-reply-toggle
                            onClick={() =>
                              toggleReply({ commentId: comment.id, replyId: reply.id, name: reply.author.name })
                            }
                            aria-expanded={replyTarget?.replyId === reply.id}
                            className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-[var(--c-muted)] transition-colors hover:text-[var(--c-fg)]"
                          >
                            <HugeiconsIcon icon={ReplyIcon} size={12} strokeWidth={2} />
                            Reply
                          </button>
                          {replyTarget?.replyId === reply.id && (
                            <div ref={replyBoxRef} className="mt-2">
                              <Composer
                                value={replyDraft}
                                onChange={setReplyDraft}
                                placeholder={`Reply to ${replyTarget.name.split(" ")[0]}…`}
                                submitLabel="Reply"
                                rows={1}
                                size="xs"
                                submitOnEnter
                                autoFocus
                                allowAttachments={!remote}
                                submitting={submitting}
                                attachments={replyAttachments}
                                onAttachFiles={(files) => attachFiles(files, setReplyAttachments)}
                                onRemoveAttachment={(id) =>
                                  removeAttachment(id, setReplyAttachments)
                                }
                                onSubmit={() => void submitReply(replyTarget)}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}

                {replyTarget?.commentId === comment.id && !replyTarget.replyId && (
                  <div ref={replyBoxRef} className="ml-[44px] mt-3">
                    <Composer
                      value={replyDraft}
                      onChange={setReplyDraft}
                      placeholder={`Reply to ${replyTarget.name.split(" ")[0]}…`}
                      submitLabel="Reply"
                      rows={1}
                      size="xs"
                      submitOnEnter
                      autoFocus
                      allowAttachments={!remote}
                      submitting={submitting}
                      attachments={replyAttachments}
                      onAttachFiles={(files) => attachFiles(files, setReplyAttachments)}
                      onRemoveAttachment={(id) => removeAttachment(id, setReplyAttachments)}
                      onSubmit={() => void submitReply(replyTarget)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ChangelogDetail({
  entry,
  slug,
  members,
  openSignal,
  demo = false,
  tagColors,
  onComment,
  onOpenMember,
  user,
}: {
  entry: ChangelogEntry;
  slug: string;
  members: DemoMember[];
  openSignal: number;
  demo?: boolean;
  tagColors?: Record<string, string> | null;
  onComment: () => void;
  onOpenMember?: (member: DemoMember) => void;
  user?: CommunityViewer | null;
}) {
  const comments = useMemo(
    () => (demo ? buildDemoChangelogComments(slug, entry, members) : []),
    [demo, slug, entry, members],
  );
  const [commentCount, setCommentCount] = useState(comments.length);

  return (
    <div className="w-full pb-4">
      <article>
        <div className="flex flex-wrap items-center gap-2.5">
          <SoftTag
            label={entry.tag}
            color={changelogTagColor(entry.tag, tagColors)}
            className="h-7 px-2 text-[11px] sm:h-6"
          />
          <time
            className="shrink-0 whitespace-nowrap text-[12px] font-medium leading-none tabular-nums text-[var(--c-faint)]"
            dateTime={entry.date}
          >
            {formatEntryDate(entry.date)}
          </time>
          <button
            type="button"
            onClick={onComment}
            className={cn(
              CHIP_CLASS,
              "ml-auto shrink-0 border-transparent hover:brightness-95",
            )}
            style={PRIMARY_BUTTON_STYLE}
          >
            <HugeiconsIcon icon={CommentAdd01Icon} size={14} strokeWidth={2} />
            Comment
          </button>
        </div>
        <h1 className="mt-3.5 max-w-[680px] font-display text-[26px] font-medium leading-[1.2] tracking-[-0.02em] text-balance">
          {entry.title}
        </h1>
        <p className="mt-3.5 max-w-[640px] whitespace-pre-line text-[14px] leading-[1.75] text-[var(--c-muted)]">
          {entry.body}
        </p>
        {entry.points.length > 0 && (
          <ul className="mt-4 space-y-2">
            {entry.points.map((point) => (
              <li
                key={point}
                className="flex items-start gap-2.5 text-[13px] leading-[1.6] text-[var(--c-muted)]"
              >
                <span
                  aria-hidden
                  className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-current"
                />
                {point}
              </li>
            ))}
          </ul>
        )}
      </article>

      <div className="mt-7 h-px bg-[var(--c-edge)]" />

      <section className="mt-6">
        <CommentThread
          baseComments={comments}
          post={{ title: entry.title, body: entry.body }}
          onCountChange={setCommentCount}
          openSignal={openSignal}
          onOpenMember={onOpenMember}
          user={user}
        />
      </section>
    </div>
  );
}

function RoadmapDetail({
  item,
  slug,
  members,
  openSignal,
  demo = false,
  onComment,
  onOpenMember,
  user,
}: {
  item: RoadmapItem;
  slug: string;
  members: DemoMember[];
  openSignal: number;
  demo?: boolean;
  onComment: () => void;
  onOpenMember?: (member: DemoMember) => void;
  user?: CommunityViewer | null;
}) {
  const comments = useMemo(
    () => (demo ? buildDemoRoadmapComments(slug, item, members) : []),
    [demo, slug, item, members],
  );
  const [commentCount, setCommentCount] = useState(comments.length);
  const stage = ROADMAP_STAGE_META[item.stage];

  return (
    <div className="w-full pb-4">
      <article>
        <div className="flex flex-wrap items-center gap-2.5">
          <TagChip tag={item.tag} className="h-7 px-2 text-[11px] sm:h-6" />
          <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-medium leading-none text-[var(--c-faint)]">
            <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", stage.dot)} />
            {stage.label}
          </span>
          <button
            type="button"
            onClick={onComment}
            className={cn(
              CHIP_CLASS,
              "ml-auto shrink-0 border-transparent hover:brightness-95",
            )}
            style={PRIMARY_BUTTON_STYLE}
          >
            <HugeiconsIcon icon={CommentAdd01Icon} size={14} strokeWidth={2} />
            Comment
          </button>
        </div>
        <h1 className="mt-3.5 max-w-[680px] font-display text-[26px] font-medium leading-[1.2] tracking-[-0.02em] text-balance">
          {item.title}
        </h1>
        {item.body && (
          <p className="mt-3.5 max-w-[640px] whitespace-pre-line text-[14px] leading-[1.75] text-[var(--c-muted)]">
            {item.body}
          </p>
        )}
      </article>

      <div className="mt-7 h-px bg-[var(--c-edge)]" />

      <section className="mt-6">
        <CommentThread
          baseComments={comments}
          post={{ title: item.title, body: item.body }}
          onCountChange={setCommentCount}
          openSignal={openSignal}
          onOpenMember={onOpenMember}
          user={user}
        />
      </section>
    </div>
  );
}

const SIDEBAR_LABEL_CLASSES =
  "text-[15px] font-medium leading-tight text-[var(--c-fg)]";

const SIDEBAR_TOP_LABEL_CLASSES =
  "text-[13.5px] font-medium leading-tight text-[var(--c-fg)]";

/** Reserves the space the section's rows would take when there is nothing to show. */
function SidebarEmpty({ minHeight }: { minHeight: string }) {
  return (
    <div
      className={cn(
        "mt-1.5 grid place-items-center rounded-[12px] border border-[var(--c-card-edge)] bg-[var(--c-panel)] px-4 text-center",
        minHeight,
      )}
    >
      <p className="text-[12px] font-medium text-[var(--c-faint)]">Nothing here yet</p>
    </div>
  );
}

function BoardDot({ board }: { board: PublicBoardSummary }) {
  return (
    <span
      aria-hidden
      className="h-1.5 w-1.5 shrink-0 rounded-full"
      style={{ background: board.color ?? "var(--c-accent)" }}
    />
  );
}

/** The collapsed board menu shows at most this many rows before "View all". */
const BOARD_MENU_PREVIEW_COUNT = 5;

/**
 * Compact board picker. It sits beside the community name instead of replacing
 * it, so the brand stays fixed while the board changes underneath. The menu
 * mirrors the workspace switcher: one quiet row per board, selected by fill.
 * Long board lists keep four rows in view with a fade, then expand in place.
 */
function BoardSwitcher({
  boards,
  currentSlug,
  open,
  onOpenChange,
  onOpenBoard,
  showAll = false,
  onShowAllChange,
  align = "left",
  side = "bottom",
  floating = false,
  className,
}: {
  boards: PublicBoardSummary[];
  currentSlug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenBoard: (board: PublicBoardSummary) => void;
  showAll?: boolean;
  onShowAllChange?: (showAll: boolean) => void;
  align?: "left" | "right" | "center";
  side?: "top" | "bottom";
  floating?: boolean;
  className?: string;
}) {
  const current = boards.find((board) => board.slug === currentSlug) ?? boards[0];
  if (!current) return null;
  const boardColor = current.color ?? "#667085";
  const collapsible = boards.length > BOARD_MENU_PREVIEW_COUNT;
  const expanded = showAll && collapsible;
  const visibleBoards = expanded ? boards : boards.slice(0, BOARD_MENU_PREVIEW_COUNT);
  return (
    <div className={cn("relative", className)}>
      <div
        className={cn(
          "relative inline-flex transition-transform duration-100 ease-out",
          floating && "has-[:active]:scale-[0.98]",
        )}
      >
        {floating && (
          <div
            aria-hidden
            className="pointer-events-none absolute bottom-3.5 left-1/2 z-0 flex h-11 w-[148px] -translate-x-1/2 items-start justify-center rounded-[14px] border border-black/[0.06] bg-white pt-1.5 shadow-[0_8px_24px_-16px_rgba(15,23,42,0.35)]"
          >
            <span className="whitespace-nowrap text-[10px] font-medium leading-none text-[#8b909b]">
              Click to change board
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={() => onOpenChange(!open)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={
            floating ? `Change board, currently ${current.name}` : "Switch board"
          }
          title={floating ? "Change board (B)" : "Switch board (B)"}
          style={floating ? { background: boardColor, color: contrastTextFor(boardColor) } : undefined}
          className={cn(
            "relative z-10 flex min-w-0 items-center rounded-full transition-[filter,background-color,border-color]",
            floating
              ? "h-9 min-w-[168px] justify-center px-4 text-[12.5px] font-medium shadow-[0_10px_20px_-12px_rgba(15,23,42,0.45)] hover:brightness-95"
              : "h-8 gap-2 border border-[var(--c-border)] bg-[var(--c-panel)] pl-2.5 pr-2 text-left hover:border-[var(--c-border-strong)] hover:bg-[var(--c-surface)]",
            !floating && open && "border-[var(--c-border-strong)] bg-[var(--c-surface)]",
            floating && open && "brightness-95",
          )}
        >
          {floating ? (
            <span className="max-w-[220px] truncate text-center">{current.name}</span>
          ) : (
            <>
              <BoardDot board={current} />
              <span className="max-w-[118px] truncate text-[12px] font-medium text-[var(--c-fg)] sm:max-w-[160px]">
                {current.name}
              </span>
              <ChevronDown
                size={12}
                strokeWidth={2.2}
                className={cn(
                  "shrink-0 text-[var(--c-faint)] transition-transform duration-200",
                  open && "rotate-180",
                )}
                aria-hidden
              />
            </>
          )}
        </button>
      </div>

      {open && (
        <>
          <div
            className="fixed inset-0 z-20"
            onClick={() => onOpenChange(false)}
            aria-hidden="true"
          />
          <div
            role="menu"
            aria-label="Boards"
            className={cn(
              "absolute z-30 flex w-[248px] max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-[14px] border border-[var(--c-border)] bg-[var(--c-panel)] p-1 shadow-md",
              side === "top"
                ? floating
                  ? "bottom-[calc(100%+30px)]"
                  : "bottom-[calc(100%+8px)]"
                : "top-[calc(100%+8px)]",
              align === "right"
                ? "right-0"
                : align === "center"
                  ? "left-1/2 -translate-x-1/2"
                  : "left-0",
            )}
          >
            <div className="relative">
              <div
                className={cn(
                  "no-scrollbar flex flex-col gap-1",
                  expanded && "max-h-[min(60vh,420px)] overflow-y-auto",
                )}
              >
                {visibleBoards.map((board) => {
                  const currentBoard = board.slug === currentSlug;
                  return (
                    <button
                      key={board.slug}
                      type="button"
                      role="menuitem"
                      aria-current={currentBoard ? "page" : undefined}
                      onClick={() => onOpenBoard(board)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium text-[var(--c-fg)] transition-colors",
                        currentBoard
                          ? "bg-[var(--c-surface)]"
                          : "hover:bg-[var(--c-surface)]",
                      )}
                    >
                      <BoardDot board={board} />
                      <span className="min-w-0 flex-1 truncate">{board.name}</span>
                    </button>
                  );
                })}
              </div>
              {collapsible && !expanded && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 -bottom-1 h-6 bg-gradient-to-t from-[var(--c-panel)] to-transparent backdrop-blur-[1px]"
                />
              )}
            </div>
            {collapsible && (
              <button
                type="button"
                role="menuitem"
                onClick={() => onShowAllChange?.(!expanded)}
                className="w-full px-2 py-0.5 text-center text-[11px] font-medium text-[var(--c-muted)] transition-colors hover:text-[var(--c-fg)]"
              >
                {expanded ? "Collapse" : "View all"}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function FeedSidebar({
  posts,
  roadmap,
  otherBoards,
  onOpenPost,
  onOpenBoard,
  onOpenAllBoards,
  onOpenRoadmap,
  dark = false,
  hideBranding = false,
}: {
  posts: DemoPost[];
  roadmap: RoadmapItem[];
  otherBoards: PublicBoardSummary[];
  onOpenPost: (postId: string) => void;
  onOpenBoard: (board: PublicBoardSummary) => void;
  onOpenAllBoards: () => void;
  onOpenRoadmap: () => void;
  /** Dark communities need the white-wordmark badge for contrast. */
  dark?: boolean;
  /** Paid plans remove the "Built with Rocko" badge. */
  hideBranding?: boolean;
}) {
  const trendingPost = useMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return (
      posts
        .filter((post) => {
          const createdAt = new Date(post.createdAt).getTime();
          return Number.isFinite(createdAt) && createdAt >= cutoff;
        })
        .sort((a, b) => b.likes - a.likes)[0] ?? null
    );
  }, [posts]);

  const buildingNow = useMemo(
    () => roadmap.filter((item) => item.stage === "in_progress").slice(0, 3),
    [roadmap],
  );

  return (
    <aside className="no-scrollbar hidden lg:sticky lg:top-[calc(4.5rem_+_1px)] lg:block lg:max-h-[calc(100dvh_-_6rem_-_1px)] lg:self-start lg:overflow-y-auto">
      <div className="flex flex-col gap-6">
        <section>
          <h2 className={SIDEBAR_TOP_LABEL_CLASSES}>Trending</h2>
          <div aria-hidden className="mt-2 h-px bg-[var(--c-edge)]" />
          {trendingPost ? (
            <div className="mt-1 min-h-[96px]">
              <button
                type="button"
                onClick={() => onOpenPost(trendingPost.id)}
                className="flex w-full items-center gap-2.5 py-2 text-left"
              >
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-tight text-[var(--c-fg)]">
                  {trendingPost.title}
                </span>
                <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--c-faint)]">
                  {trendingPost.likes}
                </span>
              </button>
            </div>
          ) : (
            <SidebarEmpty minHeight="min-h-[96px]" />
          )}
        </section>

        {otherBoards.length > 0 && (
          <section>
            <div className="flex items-center justify-between gap-2">
              <h2 className={SIDEBAR_TOP_LABEL_CLASSES}>Other boards</h2>
              <button
                type="button"
                onClick={onOpenAllBoards}
                className="text-[11px] font-medium text-[var(--c-muted)] transition-colors hover:text-[var(--c-fg)]"
              >
                View all
              </button>
            </div>
            <div aria-hidden className="mt-2 h-px bg-[var(--c-edge)]" />
            <div className="mt-1 flex flex-col divide-y divide-[var(--c-hairline)]">
              {otherBoards.map((board) => (
                <button
                  key={board.slug}
                  type="button"
                  onClick={() => onOpenBoard(board)}
                  className="group flex w-full items-center gap-2.5 py-2 text-left"
                >
                  <BoardDot board={board} />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-tight text-[var(--c-fg)] transition-colors group-hover:text-[var(--c-accent)]">
                    {board.name}
                  </span>
                  <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--c-faint)]">
                    {board.threadCount}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section>
          <div className="flex items-center justify-between gap-2">
            <h2 className={SIDEBAR_TOP_LABEL_CLASSES}>Building now</h2>
            <button
              type="button"
              onClick={onOpenRoadmap}
              className="text-[11px] font-medium text-[var(--c-muted)] transition-colors hover:text-[var(--c-fg)]"
            >
              View roadmap
            </button>
          </div>
          <div aria-hidden className="mt-2 h-px bg-[var(--c-edge)]" />
          {buildingNow.length > 0 ? (
            <div className="mt-1 flex flex-col divide-y divide-[var(--c-hairline)]">
              {buildingNow.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={onOpenRoadmap}
                  className="group flex w-full flex-col py-2.5 text-left"
                >
                  <span className="flex items-start gap-2">
                    <span
                      aria-hidden
                      className="mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--c-accent)]"
                    />
                    <span className="text-[12.5px] font-medium leading-snug transition-colors group-hover:text-[var(--c-accent)]">
                      {item.title}
                    </span>
                  </span>
                  {item.body && (
                    <span className="mt-1 line-clamp-2 pl-3.5 text-[11.5px] leading-[1.55] text-[var(--c-muted)]">
                      {item.body}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <SidebarEmpty minHeight="min-h-[150px]" />
          )}
        </section>

        {!hideBranding && (
          <div className="flex justify-center">
            <RockoBadge tone={dark ? "inverse" : "default"} />
          </div>
        )}
      </div>
    </aside>
  );
}

function AccountRow(props: React.ComponentProps<typeof AccountRowBase>) {
  return <AccountRowBase {...props} theme="community" />;
}

/** Hairline settings card matching the Rocko account surfaces. */
function AccountCard(props: React.ComponentProps<typeof AccountCardBase>) {
  return <AccountCardBase {...props} theme="community" />;
}

function CommunityAccountView({
  config,
  workspaceSlug,
  slug,
  user,
  firstName,
  demo = false,
  sessionKind = null,
  canLeave = false,
  memberApproved = false,
  membership = null,
}: {
  config: CommunityConfig;
  workspaceSlug: string;
  slug: string;
  user:
    | {
        displayName?: string | null;
        username?: string | null;
        email?: string | null;
        avatarUrl?: string | null;
        createdAt?: string | Date | null;
      }
    | null
    | undefined;
  firstName: string | null;
  demo?: boolean;
  /** Members can leave; owners only end their product session. */
  sessionKind?: "member" | "user" | null;
  canLeave?: boolean;
  /** Approved members can post; pending/rejected accounts are read-only. */
  memberApproved?: boolean;
  membership?: MemberMembership | null;
}) {
  const [displayName, setDisplayName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const signOutOfCommunity = useCommunitySignOut(slug, sessionKind);
  const leaveCommunity = useCommunityLeave(slug);

  const name = user?.displayName?.trim() || user?.username?.trim() || firstName || "Member";
  const initials = initialsFromName(name) || "M";
  const username = user?.username?.trim() || "member";

  useEffect(() => {
    setDisplayName(name);
  }, [name]);

  const joined = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" })
    : null;

  const seed = name.split("").reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const stats = demo
    ? [
        { label: "Threads", value: seed % 9 },
        { label: "Comments", value: seed % 27 },
        { label: "Upvotes", value: seed % 61 },
        { label: "Referrals", value: seed % 5 },
      ]
    : [];

  const communityUrl = config.customDomain
    ? `https://${config.customDomain}`
    : workspaceSlug
      ? workspaceSiteCommunityUrl(workspaceSlug, slug)
      : `https://askrocko.com${publicCommunityPath(slug)}`;
  const referralLink = `${communityUrl}?ref=${encodeURIComponent(username)}`;

  const statusBadge =
    sessionKind === "user"
      ? memberApproved
        ? { label: "Full access", className: "bg-success/10 text-success" }
        : { label: "No access", className: "bg-[var(--c-surface)] text-[var(--c-muted)]" }
      : memberApproved
        ? { label: "Approved member", className: "bg-success/10 text-success" }
        : membership?.stage === "declined"
          ? { label: "Not approved", className: "bg-danger/10 text-danger" }
          : membership?.stage === "left"
            ? { label: "Left community", className: "bg-[var(--c-surface)] text-[var(--c-muted)]" }
            : { label: "In review", className: "bg-warning/12 text-warning" };

  const saveDisplayName = async () => {
    const next = displayName.trim();
    if (!next || next === name || savingName) {
      setDisplayName(name);
      return;
    }
    setSavingName(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/member`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name: next }),
      });
      if (!res.ok) throw new Error("Failed to update profile");
      const updated = await res.json();
      queryClient.setQueryData(["community-member", slug], updated);
      toast({ title: "Profile updated", variant: "success" });
    } catch (err) {
      setDisplayName(name);
      toast({
        title: "Could not update profile",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setSavingName(false);
    }
  };

  const guestSignInHref = communitySignInHref(slug, publicCommunityPath(slug));

  if (!user) {
    return (
      <div className="w-full">
        <div className="mx-auto w-full max-w-[820px]">
          <section className="rounded-[12px] border border-[var(--c-border)] bg-[var(--c-panel)] p-5">
            <div className="flex flex-col items-start gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--c-bg)] text-[var(--c-muted)]">
                <User size={18} strokeWidth={1.8} />
              </span>
              <div>
                <p className="text-[13.5px] font-medium leading-tight">
                  You&rsquo;re browsing as a guest
                </p>
                <p className="mt-0.5 max-w-[460px] text-[12px] leading-[1.6] text-[var(--c-muted)]">
                  Sign in to set up your profile, share a referral link and choose how {config.name}{" "}
                  reaches you.
                </p>
              </div>
              <a
                href={guestSignInHref}
                className="inline-flex h-8 items-center rounded-full px-3.5 text-[12.5px] font-medium no-underline transition-opacity hover:opacity-90"
                style={{ background: "var(--c-button)", color: "var(--c-button-contrast)" }}
              >
                Sign in
              </a>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mx-auto w-full max-w-[1040px]">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--c-accent-soft)] text-[18px] font-semibold text-[var(--c-accent-ink)] ring-1 ring-[var(--c-border)]">
            {user.avatarUrl ? (
              <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              initials
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-[24px] font-medium leading-tight tracking-[-0.02em]">
                {name}
              </h1>
              <span
                className={cn(
                  "inline-flex h-6 items-center rounded-full px-2.5 text-[11px] font-semibold",
                  statusBadge.className,
                )}
              >
                {statusBadge.label}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] leading-[1.5] text-[var(--c-muted)] [overflow-wrap:anywhere]">
              @{username}
              {user.email && <span> · {user.email}</span>}
              {joined && <span> · Joined {joined}</span>}
            </p>
          </div>
        </header>

        {sessionKind === "member" && !memberApproved && (
          <div className="mt-5 rounded-[12px] border border-[var(--c-border)] bg-[var(--c-panel)] px-4 py-3.5">
            <p className="text-[13.5px] font-medium leading-tight">
              {membership?.stage === "declined"
                ? "Application not approved"
                : membership?.stage === "left"
                  ? "You left this community"
                  : "Application under review"}
            </p>
            <p className="mt-1 text-[12px] leading-[1.6] text-[var(--c-muted)]">
              {membership?.stage === "declined"
                ? membership.communityRejectionReason ||
                  `Your request to join ${config.name} was not approved.`
                : membership?.stage === "left"
                  ? "You can rejoin from the waitlist while the community stays public."
                  : `Your email is verified. ${config.name} reviews requests before granting access, and we'll email you when a decision is made.`}
            </p>
          </div>
        )}

        <div className="mt-7 grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
          <div className="min-w-0 space-y-7">
            <section>
              <h2 className="text-[15px] font-medium leading-tight">Profile</h2>
              <AccountCard className="mt-3">
                <div className="py-3.5">
                  <label htmlFor="community-display-name" className="block">
                    <span className="text-[13.5px] font-medium leading-tight">Display name</span>
                    <input
                      id="community-display-name"
                      value={displayName}
                      disabled={savingName}
                      placeholder="Your display name"
                      onChange={(event) => setDisplayName(event.target.value)}
                      onBlur={() => void saveDisplayName()}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      className="mt-2 h-9 w-full rounded-[10px] border border-[var(--c-border)] bg-[var(--c-bg)] px-3 font-sans text-[13px] text-[var(--c-fg)] outline-none transition-colors placeholder:text-[var(--c-faint)] focus:border-[var(--c-border-strong)] disabled:opacity-60"
                    />
                    <span className="mt-1.5 block text-[11.5px] leading-tight text-[var(--c-faint)]">
                      This is the name members see on your posts and profile.
                    </span>
                  </label>
                </div>
                {user.email && (
                  <AccountRow label="Email" description="Used to sign in and receive community emails.">
                    <span className="max-w-[200px] truncate text-[12px] font-medium text-[var(--c-muted)]">
                      {user.email}
                    </span>
                  </AccountRow>
                )}
                <AccountRow label="Username" description="Your member handle on this board.">
                  <span className="text-[12px] font-medium text-[var(--c-muted)]">@{username}</span>
                </AccountRow>
                {joined && (
                  <AccountRow label="Joined">
                    <span className="text-[12px] font-medium text-[var(--c-muted)]">{joined}</span>
                  </AccountRow>
                )}
              </AccountCard>
            </section>

          </div>

          <aside className="min-w-0 space-y-7 lg:sticky lg:top-24">
            <section>
              <h2 className="text-[15px] font-medium leading-tight">Membership</h2>
              <AccountCard className="mt-3">
                <AccountRow
                  label="Status"
                  description={
                    sessionKind === "user"
                      ? memberApproved
                        ? "You can read and start threads on this board."
                        : "This account can read the public board but cannot post."
                      : memberApproved
                        ? "Your membership is active. You can read and start threads on this board."
                        : membership?.stage === "declined"
                          ? "This account can read the public board but cannot post."
                          : membership?.stage === "left"
                            ? "You left this community and have read-only access."
                            : "Your application is waiting for the owner's review."
                  }
                >
                  <span
                    className={cn(
                      "inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11px] font-semibold",
                      statusBadge.className,
                    )}
                  >
                    {statusBadge.label}
                  </span>
                </AccountRow>
                {canLeave && (
                  <AccountRow
                    label={memberApproved ? "Leave this community" : "Withdraw from this community"}
                    description={
                      memberApproved
                        ? "You can rejoin later while the community stays public."
                        : "This removes your membership request. You can rejoin from the waitlist later."
                    }
                  >
                    <button
                      type="button"
                      disabled={leaveCommunity.isPending}
                      onClick={() => {
                        const verb = memberApproved ? "Leave" : "Withdraw from";
                        if (
                          !window.confirm(
                            `${verb} ${config.name}? You can rejoin later while the community stays public.`,
                          )
                        ) {
                          return;
                        }
                        leaveCommunity.mutate(undefined, {
                          onSuccess: () => {
                            toast({ title: "You left the community", variant: "success" });
                            window.location.reload();
                          },
                          onError: (err) =>
                            toast({
                              title: "Could not leave the community",
                              description: err instanceof Error ? err.message : undefined,
                              variant: "destructive",
                            }),
                        });
                      }}
                      className="shrink-0 text-[12px] font-medium text-[#dc4c4c] transition-opacity hover:opacity-80 disabled:opacity-60"
                    >
                      {leaveCommunity.isPending
                        ? "Leaving…"
                        : memberApproved
                          ? "Leave"
                          : "Withdraw"}
                    </button>
                  </AccountRow>
                )}
              </AccountCard>
            </section>

            {sessionKind === "member" && (
              <section>
                <h2 className="text-[15px] font-medium leading-tight">Referrals</h2>
                <AccountCard className="mt-3">
                  <div className="py-3.5">
                    <p className="text-[12px] leading-[1.6] text-[var(--c-muted)]">
                      Share your link to bring new members in and move up the waitlist.
                    </p>
                    <ReferralField
                      url={referralLink}
                      theme="community"
                      className="mt-3"
                    />
                  </div>
                </AccountCard>
              </section>
            )}

            {stats.length > 0 && (
              <section>
                <h2 className="text-[15px] font-medium leading-tight">Stats</h2>
                <AccountCard className="mt-3">
                  {stats.map((stat) => (
                    <AccountRow key={stat.label} label={stat.label}>
                      <span className="text-[12px] font-medium tabular-nums text-[var(--c-muted)]">
                        {stat.value}
                      </span>
                    </AccountRow>
                  ))}
                </AccountCard>
              </section>
            )}

            <section>
              <h2 className="text-[15px] font-medium leading-tight">Session</h2>
              <AccountCard className="mt-3">
                <AccountRow
                  label={sessionKind === "user" ? "Sign out" : "Sign out of this community"}
                  description={
                    sessionKind === "user"
                      ? "End your Rocko session on this device."
                      : "You can sign back in any time with a sign-in link."
                  }
                >
                  <button
                    type="button"
                    disabled={signOutOfCommunity.isPending}
                    onClick={() => {
                      signOutOfCommunity.mutate(undefined, {
                        onSuccess: () => window.location.reload(),
                        onError: (err) =>
                          toast({
                            title: "Could not sign out",
                            description: err instanceof Error ? err.message : undefined,
                            variant: "destructive",
                          }),
                      });
                    }}
                    className="inline-flex h-8 shrink-0 items-center rounded-full border border-[var(--c-border)] px-3.5 text-[12px] font-medium text-[var(--c-fg)] transition-colors hover:border-[var(--c-border-strong)] disabled:opacity-60"
                  >
                    {signOutOfCommunity.isPending ? "Signing out…" : "Sign out"}
                  </button>
                </AccountRow>
              </AccountCard>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}
type MemberProfileTab = "posts" | "comments" | "replies" | "activity";

function MemberProfileView({
  member,
  slug,
  members,
  posts,
  accent,
  liked,
  demo = false,
  onOpenPost,
  onOpenAccount,
}: {
  member: DemoMember;
  slug: string;
  members: DemoMember[];
  posts: DemoPost[];
  accent: string;
  liked: Record<string, boolean>;
  demo?: boolean;
  onOpenPost: (postId: string) => void;
  onOpenAccount: () => void;
}) {
  const [following, setFollowing] = useState(false);
  const [tab, setTab] = useState<MemberProfileTab>("posts");
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [tabIndicator, setTabIndicator] = useState({ left: 0, width: 0 });
  const [tabIndicatorReady, setTabIndicatorReady] = useState(false);

  useLayoutEffect(() => {
    const update = () => {
      const el = tabRefs.current[tab];
      if (!el) return;
      const left = el.offsetLeft;
      const width = el.offsetWidth;
      setTabIndicator((prev) =>
        prev.left === left && prev.width === width ? prev : { left, width },
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [tab]);

  useLayoutEffect(() => {
    if (tabIndicatorReady) return;
    const raf = requestAnimationFrame(() => setTabIndicatorReady(true));
    return () => cancelAnimationFrame(raf);
  }, [tabIndicatorReady]);

  const profile = useMemo(
    () =>
      demo
        ? buildDemoMemberProfile(slug, member)
        : {
            username: member.name.toLowerCase().replace(/[^a-z0-9]+/g, "") || "member",
            bio: "",
            location: null,
            website: null,
            followers: 0,
            following: 0,
          },
    [demo, slug, member],
  );

  const memberPosts = useMemo(
    () => posts.filter((post) => post.author.id === member.id),
    [posts, member.id],
  );

  const memberComments = useMemo(() => {
    if (!demo) return [];
    const rows: { id: string; body: string; createdAt: string; post: DemoPost }[] = [];
    posts.forEach((post) => {
      buildDemoComments(slug, post, members).forEach((comment) => {
        if (comment.author.id === member.id) {
          rows.push({ id: comment.id, body: comment.body, createdAt: comment.createdAt, post });
        }
      });
    });
    return rows.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [demo, slug, posts, members, member.id]);

  const memberReplies = useMemo(() => {
    if (!demo) return [];
    const rows: {
      id: string;
      body: string;
      createdAt: string;
      post: DemoPost;
      parent: DemoComment;
    }[] = [];
    posts.forEach((post) => {
      buildDemoComments(slug, post, members).forEach((comment) => {
        buildDemoReplies(slug, post, comment, members).forEach((reply) => {
          if (reply.author.id === member.id) {
            rows.push({
              id: reply.id,
              body: reply.body,
              createdAt: reply.createdAt,
              post,
              parent: comment,
            });
          }
        });
      });
    });
    return rows.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [demo, slug, posts, members, member.id]);

  const activity = useMemo(
    () => (demo ? buildDemoActivity(slug, members).filter((row) => row.actor.id === member.id) : []),
    [demo, slug, members, member.id],
  );

  const contributions = useMemo(
    () => (demo ? buildMemberContributions(slug, member, 22) : []),
    [demo, slug, member],
  );
  const contributionTotal = contributions.reduce((sum, count) => sum + count, 0);
  const contributionWeeks = useMemo(() => {
    const weeks: number[][] = [];
    for (let index = 0; index < contributions.length; index += 7) {
      weeks.push(contributions.slice(index, index + 7));
    }
    return weeks;
  }, [contributions]);

  const contributionColor = (count: number) => {
    if (count === 0) return "var(--c-surface)";
    if (count === 1) return withAlpha(accent, 0.3);
    if (count === 2) return withAlpha(accent, 0.5);
    if (count === 3) return withAlpha(accent, 0.72);
    return accent;
  };

  const referralCount = member.referrals ?? 0;

  const upvotes = memberPosts.reduce((sum, post) => sum + post.likes, 0);
  const joined = new Date(member.joinedAt).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  const stats = [
    ...(demo
      ? [
          { label: "Followers", value: profile.followers.toLocaleString() },
          { label: "Following", value: profile.following },
        ]
      : []),
    { label: "Threads", value: memberPosts.length },
    { label: "Comments", value: memberComments.length },
    { label: "Upvotes", value: upvotes },
    ...(referralCount > 0 ? [{ label: "Referrals", value: referralCount }] : []),
  ];

  const details = [
    ...(demo && profile.location ? [{ label: "Location", value: profile.location }] : []),
    ...(demo && profile.website ? [{ label: "Website", value: profile.website }] : []),
    { label: "Joined", value: joined },
  ];

  const tabs: { id: MemberProfileTab; label: string; count: number }[] = [
    { id: "posts", label: "Threads", count: memberPosts.length },
    { id: "comments", label: "Comments", count: memberComments.length },
    { id: "replies", label: "Replies", count: memberReplies.length },
    { id: "activity", label: "Activity", count: activity.length },
  ];

  const isSelf = member.id === "me";

  return (
    <div className="w-full">
      <div className="mx-auto w-full max-w-[1140px]">
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-12">
          <div className="min-w-0">
            <section>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <Avatar member={member} size={64} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[18px] font-semibold leading-tight">{member.name}</h2>
                    {member.badge && (
                      <span className="inline-flex h-6 items-center rounded-full bg-[var(--c-accent-soft)] px-2.5 text-[11px] font-semibold text-[var(--c-accent-ink)]">
                        {member.badge}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[12.5px] leading-tight text-[var(--c-faint)]">
                    @{profile.username}
                  </p>
                  <p className="mt-1.5 text-[13px] leading-[1.6] text-[var(--c-muted)]">
                    {profile.bio}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {isSelf ? (
                    <button
                      type="button"
                      onClick={onOpenAccount}
                      className="inline-flex h-8 items-center rounded-full border border-[var(--c-border)] px-3.5 text-[12.5px] font-medium text-[var(--c-muted)] transition-colors hover:border-[var(--c-border-strong)] hover:text-[var(--c-fg)]"
                    >
                      Edit profile
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setFollowing((value) => !value)}
                      aria-pressed={following}
                      className={cn(
                        "inline-flex h-8 items-center rounded-full px-3.5 text-[12.5px] font-medium leading-none transition-[background-color,color,opacity] hover:opacity-90",
                        following && "bg-[var(--c-accent-soft)] text-[var(--c-accent-ink)]",
                      )}
                      style={
                        following
                          ? undefined
                          : { background: "var(--c-button)", color: "var(--c-button-contrast)" }
                      }
                    >
                      {following ? "Following" : "Follow"}
                    </button>
                  )}
                </div>
              </div>
            </section>

            <section className="mt-7">
              <div className="no-scrollbar relative flex items-center gap-5 overflow-x-auto border-b border-[var(--c-edge)]">
            {tabs.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  ref={(node) => {
                    tabRefs.current[item.id] = node;
                  }}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-pressed={active}
                  className={cn(
                    "inline-flex h-10 shrink-0 items-center gap-1.5 text-[13px] font-medium transition-colors",
                    active ? "text-[var(--c-fg)]" : "text-[var(--c-muted)] hover:text-[var(--c-fg)]",
                  )}
                >
                  {item.label}
                  <span
                    className={cn(
                      "text-[11px] tabular-nums",
                      active ? "text-[var(--c-accent)]" : "text-[var(--c-faint)]",
                    )}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute bottom-0 h-[3px] rounded-full bg-[var(--c-accent)]",
                tabIndicatorReady && "transition-[left,width] duration-300 ease-out",
              )}
              style={{ left: tabIndicator.left, width: tabIndicator.width }}
            />
          </div>

          <div className="pt-1">
            {tab === "posts" &&
              (memberPosts.length > 0 ? (
                <div className="divide-y divide-[var(--c-hairline)]">
                  {memberPosts.map((post) => (
                    <button
                      key={post.id}
                      type="button"
                      onClick={() => onOpenPost(post.id)}
                      className="group flex w-full items-start gap-3 py-4 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-[13.5px] font-medium leading-snug transition-colors group-hover:text-[var(--c-accent)]">
                          {post.title}
                        </p>
                        <p className="mt-1.5 text-[12px] leading-none text-[var(--c-faint)]">
                          {timeAgo(post.createdAt)} · {post.likes} upvotes
                          · {post.comments} comments
                        </p>
                      </div>
                      <TagChip tag={post.tag} className="h-7 shrink-0 px-2 text-[11px] sm:h-6" />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="py-10 text-center text-[12.5px] text-[var(--c-faint)]">No threads yet.</p>
              ))}

            {tab === "comments" &&
              (memberComments.length > 0 ? (
                <div className="divide-y divide-[var(--c-hairline)]">
                  {memberComments.map((comment) => (
                    <button
                      key={comment.id}
                      type="button"
                      onClick={() => onOpenPost(comment.post.id)}
                      className="group flex w-full flex-col py-4 text-left"
                    >
                      <p className="text-[13.5px] leading-[1.65] text-[var(--c-muted)] transition-colors group-hover:text-[var(--c-fg)]">
                        {comment.body}
                      </p>
                      <p className="mt-1.5 text-[11.5px] leading-none text-[var(--c-faint)]">
                        on {comment.post.title} · {timeAgo(comment.createdAt)}
                      </p>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="py-10 text-center text-[12.5px] text-[var(--c-faint)]">
                  No comments yet.
                </p>
              ))}

            {tab === "replies" &&
              (memberReplies.length > 0 ? (
                <div className="divide-y divide-[var(--c-hairline)]">
                  {memberReplies.map((reply) => (
                    <button
                      key={reply.id}
                      type="button"
                      onClick={() => onOpenPost(reply.post.id)}
                      className="group flex w-full flex-col py-4 text-left"
                    >
                      <p className="text-[13.5px] leading-[1.65] text-[var(--c-muted)] transition-colors group-hover:text-[var(--c-fg)]">
                        {reply.body}
                      </p>
                      <p className="mt-1.5 text-[11.5px] leading-none text-[var(--c-faint)]">
                        Replying to {reply.parent.author.name} · on {reply.post.title} ·{" "}
                        {timeAgo(reply.createdAt)}
                      </p>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="py-10 text-center text-[12.5px] text-[var(--c-faint)]">
                  No replies yet.
                </p>
              ))}

            {tab === "activity" &&
              (activity.length > 0 ? (
                <div className="divide-y divide-[var(--c-hairline)]">
                  {activity.map((row) => (
                    <div key={row.id} className="flex items-center justify-between gap-3 py-4">
                      <p className="text-[13px] leading-tight text-[var(--c-muted)]">{row.detail}</p>
                      <span className="shrink-0 text-[11.5px] tabular-nums text-[var(--c-faint)]">
                        {timeAgo(row.at)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-10 text-center text-[12.5px] text-[var(--c-faint)]">
                  No activity yet.
                </p>
              ))}
          </div>
        </section>
          </div>

          <aside className="mt-7 flex flex-col gap-7 lg:sticky lg:top-24 lg:mt-0">
            <section>
              <h2 className={SIDEBAR_LABEL_CLASSES}>Details</h2>
              <div className="mt-2 divide-y divide-[var(--c-hairline)]">
                {details.map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="shrink-0 text-[12.5px] font-medium leading-tight">
                      {row.label}
                    </span>
                    <span className="truncate text-[11px] font-medium text-[var(--c-faint)]">
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section>
              <h2 className={SIDEBAR_LABEL_CLASSES}>Stats</h2>
              <div className="mt-2 divide-y divide-[var(--c-hairline)]">
                {stats.map((stat) => (
                  <div key={stat.label} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-[12.5px] font-medium leading-tight">{stat.label}</span>
                    <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--c-faint)]">
                      {stat.value}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section>
              <div className="flex items-baseline justify-between gap-3">
                <h2 className={SIDEBAR_LABEL_CLASSES}>Contributions</h2>
                <span className="text-[11px] tabular-nums text-[var(--c-faint)]">
                  {contributionTotal} in {contributionWeeks.length} weeks
                </span>
              </div>
              <div className="mt-2 flex w-full max-w-[300px] gap-[2px]">
                {contributionWeeks.map((week, weekIndex) => (
                  <div key={weekIndex} className="flex min-w-0 flex-1 flex-col gap-[2px]">
                    {week.map((count, dayIndex) => (
                      <span
                        key={dayIndex}
                        aria-hidden
                        title={`${count} contribution${count === 1 ? "" : "s"}`}
                        className="aspect-square w-full rounded-[3px]"
                        style={{ background: contributionColor(count) }}
                      />
                    ))}
                  </div>
                ))}
              </div>
              <div className="mt-2 flex max-w-[300px] items-center justify-end gap-1.5 text-[10.5px] text-[var(--c-faint)]">
                <span>Less</span>
                {[0, 1, 2, 3, 4].map((count) => (
                  <span
                    key={count}
                    aria-hidden
                    className="h-[11px] w-[11px] rounded-[3px]"
                    style={{ background: contributionColor(count) }}
                  />
                ))}
                <span>More</span>
              </div>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}

export type CommunityLiveMember = {
  /** Public account key shared with this member's feed posts. */
  id?: string | null;
  name: string | null;
  /** Used to derive a display name and initials when `name` is missing. */
  initialsSource: string;
  joinedAt: string | null;
  avatarUrl?: string | null;
  /** Confirmed referrals, shown on the member profile. */
  referrals?: number;
  /** Confirmed before the workspace went live, wears the founding badge. */
  founding?: boolean;
};

function displayNameFor(member: CommunityLiveMember): string {
  const trimmed = member.name?.trim();
  if (trimmed) return trimmed;
  const local = member.initialsSource.split("@")[0] ?? "Member";
  return (
    local
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase())
      .trim() || "Member"
  );
}

function hashHue(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) % 360;
  }
  return hash;
}

function toRenderMember(
  member: CommunityLiveMember,
  index: number,
  selfId?: string | null,
): DemoMember {
  const name = displayNameFor(member);
  const id = member.id?.trim() || `live-${index}`;
  return {
    id: selfId && id === selfId ? "me" : id,
    name,
    initials: initialsFromName(name) || "M",
    hue: hashHue(member.initialsSource || name),
    avatarUrl: member.avatarUrl ?? null,
    joinedAt: member.joinedAt ?? new Date().toISOString(),
    referrals: member.referrals ?? 0,
    posts: 0,
    badge: member.founding ? "Founding member" : null,
  };
}

/** Avatar the feed draws for any post posted with the identity on "Anonymous". */
const ANONYMOUS_FEED_AUTHOR: DemoMember = {
  id: "anon",
  name: "Anonymous",
  initials: "A",
  hue: 220,
  joinedAt: new Date(0).toISOString(),
  referrals: 0,
  posts: 0,
  badge: null,
};

/**
 * Maps a stored feed post into the shape the feed renderer already draws.
 * Anonymous posts keep the placeholder author rather than the real name, the
 * server already masks `authorName`, and this makes the intent explicit so a
 * future server change can't start showing names.
 */
function toDemoPost(post: CommunityPostDto, selfId?: string | null): DemoPost {
  const author = post.anonymous ? ANONYMOUS_FEED_AUTHOR : null;
  const name = author?.name ?? (post.authorName?.trim() || "Member");
  const authorId = author?.id ?? post.authorId?.trim() ?? "";
  return {
    id: post.id,
    author: {
      // Authors with a public account key resolve to the member wall; the
      // signed-in viewer becomes "me" so their own name opens the account page.
      id: authorId ? (selfId && authorId === selfId ? "me" : authorId) : `poster-${post.id}`,
      name,
      initials: author?.initials ?? (initialsFromName(name) || "M"),
      hue: author?.hue ?? hashHue(name),
      avatarUrl: author?.avatarUrl ?? post.authorAvatarUrl ?? null,
      joinedAt: post.createdAt,
      referrals: 0,
      posts: 0,
      badge: null,
    },
    title: post.title,
    body: post.body,
    tag: post.tag,
    likes: post.votes,
    comments: post.comments,
    createdAt: post.createdAt,
    pinned: post.pinned === true,
    attachments: (post.attachments ?? []).map((attachment, index) => ({
      id: `${post.id}-attachment-${index}`,
      name: attachment.name,
      url: attachment.url,
      kind: attachment.kind,
      size: attachment.size,
    })),
  };
}

type CommunitySearchResult = {
  key: string;
  type: "post" | "reply" | "changelog";
  title: string;
  body: string;
  meta: string;
  onSelect: () => void;
};

const SEARCH_RESULT_GROUPS = [
  { type: "post", label: "Threads" },
  { type: "reply", label: "Replies" },
  { type: "changelog", label: "Changelogs" },
] as const;

const SEARCH_RESULT_ICONS = {
  post: MessageSquare,
  reply: Reply,
  changelog: Megaphone,
} as const;

function SearchKey({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-[var(--c-border)] bg-[var(--c-panel)] px-1 font-sans text-[10px] font-medium leading-none text-[var(--c-muted)]">
      {children === '/' ? (
        <span aria-hidden className="block h-[9px] w-px -rotate-[20deg] rounded-full bg-current opacity-80" />
      ) : (
        children
      )}
    </kbd>
  );
}

function CommunitySearchDialog({
  open,
  onClose,
  posts,
  changelog,
  members,
  slug,
  demo,
  onOpenPost,
  onOpenChangelog,
}: {
  open: boolean;
  onClose: () => void;
  posts: DemoPost[];
  changelog: ChangelogEntry[];
  members: DemoMember[];
  slug: string;
  demo: boolean;
  onOpenPost: (postId: string) => void;
  onOpenChangelog: (entryId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const results = useMemo<CommunitySearchResult[]>(() => {
    const items: CommunitySearchResult[] = posts.map((post) => ({
      key: `post-${post.id}`,
      type: "post",
      title: post.title,
      body: post.body,
      meta: `${post.author.name} · ${timeAgo(post.createdAt)}`,
      onSelect: () => onOpenPost(post.id),
    }));

    // Replies are seeded in the demo/preview; deployed boards have no comment
    // payload yet, so this group simply stays empty there.
    if (demo) {
      for (const post of posts) {
        const comments = buildDemoComments(slug, post, members);
        for (const comment of comments) {
          items.push({
            key: `reply-${comment.id}`,
            type: "reply",
            title: `Re: ${post.title}`,
            body: comment.body,
            meta: `${comment.author.name} · ${timeAgo(comment.createdAt)}`,
            onSelect: () => onOpenPost(post.id),
          });
          for (const reply of buildDemoReplies(slug, post, comment, members)) {
            items.push({
              key: `reply-${reply.id}`,
              type: "reply",
              title: `Re: ${post.title}`,
              body: reply.body,
              meta: `${reply.author.name} · ${timeAgo(reply.createdAt)}`,
              onSelect: () => onOpenPost(post.id),
            });
          }
        }
      }
    }

    for (const entry of changelog) {
      items.push({
        key: `changelog-${entry.id}`,
        type: "changelog",
        title: entry.title,
        body: [entry.body, ...entry.points].filter(Boolean).join(" "),
        meta: formatEntryDate(entry.date),
        onSelect: () => onOpenChangelog(entry.id),
      });
    }

    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
      `${item.title} ${item.body} ${item.meta}`.toLowerCase().includes(needle),
    );
  }, [posts, changelog, members, slug, demo, query, onOpenPost, onOpenChangelog]);

  const grouped = SEARCH_RESULT_GROUPS.map((group) => ({
    ...group,
    items: results
      .map((result, index) => ({ result, index }))
      .filter(({ result }) => result.type === group.type),
  })).filter((group) => group.items.length > 0);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-search-index="${activeIndex}"]`,
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  if (!open) return null;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (results.length ? (index + 1) % results.length : 0));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) =>
        results.length ? (index - 1 + results.length) % results.length : 0,
      );
      return;
    }
    if (event.key === "Enter") {
      const result = results[activeIndex];
      if (!result) return;
      event.preventDefault();
      onClose();
      result.onSelect();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/15 px-4 pt-[10vh] backdrop-blur-[2px] max-sm:pt-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search community"
        onKeyDown={onKeyDown}
        className="w-full max-w-[600px] overflow-hidden rounded-[16px] rounded-br-[28px] border border-[var(--c-border)] bg-[var(--c-panel)] text-[var(--c-fg)] shadow-[0_24px_64px_-24px_rgba(15,23,42,0.35)]"
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
          <div className="min-w-0">
            <h2 className="text-[14px] font-medium leading-tight text-[var(--c-fg)]">
              Search
            </h2>
            <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--c-muted)]">
              Threads, replies and changelog entries
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--c-muted)] transition-colors hover:bg-[var(--c-surface)] hover:text-[var(--c-fg)]"
          >
            <X size={15} strokeWidth={2} aria-hidden />
          </button>
        </div>

        <div className="px-5 pb-3">
          <div className="flex h-10 items-center gap-2.5 rounded-[10px] border border-[var(--c-border)] bg-[var(--c-bg)] px-3 transition-colors focus-within:border-[var(--c-border-strong)]">
            <Search
              size={15}
              strokeWidth={1.8}
              className="shrink-0 text-[var(--c-faint)]"
              aria-hidden
            />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              placeholder="Search threads, replies and changelogs"
              aria-label="Search threads, replies and changelogs"
              className="h-full min-w-0 flex-1 border-0 bg-transparent font-sans text-[13.5px] text-[var(--c-fg)] outline-none placeholder:text-[var(--c-faint)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[var(--c-faint)] transition-colors hover:bg-[var(--c-surface)] hover:text-[var(--c-fg)]"
              >
                <X size={12} strokeWidth={2.2} aria-hidden />
              </button>
            )}
          </div>
        </div>

        <div ref={listRef} className="max-h-[min(52vh,420px)] overflow-y-auto px-2.5 pb-2">
          {results.length === 0 ? (
            <div className="flex flex-col items-center px-4 py-12 text-center">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--c-surface)] text-[var(--c-muted)]">
                <Search size={17} strokeWidth={1.8} aria-hidden />
              </span>
              <p className="mt-3 text-[13px] font-medium text-[var(--c-fg)]">
                {query.trim() ? `No results for “${query.trim()}”` : "Search your community"}
              </p>
              <p className="mt-1 text-[12px] text-[var(--c-muted)]">
                {query.trim()
                  ? "Try a different word or phrase."
                  : "Find threads, replies and changelog entries."}
              </p>
            </div>
          ) : (
            grouped.map((group, groupIndex) => (
              <div
                key={group.type}
                className={cn(
                  groupIndex > 0 && "mt-1 border-t border-[var(--c-hairline)]",
                )}
              >
                <div className="flex items-baseline justify-between gap-2 px-2.5 pb-1 pt-2">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--c-faint)]">
                    {group.label}
                  </p>
                  <span className="text-[10px] font-medium tabular-nums text-[var(--c-faint)]">
                    {group.items.length}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  {group.items.map(({ result, index }) => {
                    const Icon = SEARCH_RESULT_ICONS[result.type];
                    return (
                      <button
                        key={result.key}
                        type="button"
                        data-search-index={index}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => {
                          onClose();
                          result.onSelect();
                        }}
                        className={cn(
                          "flex w-full items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-colors",
                          index === activeIndex
                            ? "bg-[var(--c-surface)]"
                            : "hover:bg-[var(--c-surface)]",
                        )}
                      >
                        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-[8px] border border-[var(--c-hairline)] bg-[var(--c-bg)] text-[var(--c-muted)]">
                          <Icon size={13} strokeWidth={1.9} aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-4">
                            <span className="truncate text-[12.5px] font-medium leading-tight text-[var(--c-fg)]">
                              {result.title}
                            </span>
                            <span className="shrink-0 text-[10px] text-[var(--c-faint)]">
                              {result.meta}
                            </span>
                          </span>
                          {result.body && (
                            <span className="mt-0.5 line-clamp-1 block text-[11.5px] leading-[1.5] text-[var(--c-muted)]">
                              {result.body}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center gap-4 border-t border-[var(--c-hairline)] bg-[var(--c-bg)] px-5 py-2.5 text-[10.5px] text-[var(--c-faint)]">
          <span className="flex items-center gap-1">
            <SearchKey>↑</SearchKey>
            <SearchKey>↓</SearchKey>
            Navigate
          </span>
          <span className="flex items-center gap-1">
            <SearchKey>↵</SearchKey>
            Open
          </span>
          <span className="ml-auto flex items-center gap-1">
            <SearchKey>esc</SearchKey>
            Close
          </span>
        </div>
      </div>
    </div>
  );
}

export function CommunityPage({
  config,
  slug,
  workspaceSlug = "",
  launchedAt = null,
  audience,
  preview = false,
  demo = false,
  membersData,
  memberCount,
  referralCount,
  changelogData,
  roadmapData,
  postsData,
  announcementsData,
  changelogTagColors,
  boardsData,
  hideBranding = false,
}: {
  config: CommunityConfig;
  slug: string;
  workspaceSlug?: string;
  /** Set once the owner launches the community; controls access copy. */
  launchedAt?: string | null;
  /** Who can read the board right now; Collect public is waitlist-only. */
  audience?: CommunityBoardAudience;
  preview?: boolean;
  /** Seeded demo content; only the landing template preview sets this. */
  demo?: boolean;
  /** Real approved members for the deployed page. */
  membersData?: CommunityLiveMember[];
  /** Total approved members (may exceed the `membersData` list). */
  memberCount?: number;
  /** Confirmed referrals across every linked waitlist. */
  referralCount?: number;
  /** Server-backed changelog and roadmap for the deployed page. */
  changelogData?: ChangelogEntry[];
  roadmapData?: RoadmapItem[];
  /** Server-backed feed posts for the deployed page. */
  postsData?: CommunityPostDto[];
  /** Owner-published announcements pinned above the feed. */
  announcementsData?: CommunityAnnouncementDto[];
  /** Owner-chosen changelog tag colours, keyed by tag name. */
  changelogTagColors?: Record<string, string>;
  /** Seeded board list for the standalone demo; live pages fetch their own. */
  boardsData?: PublicBoardSummary[];
  /** Paid plans remove the "Built with Rocko" badge. */
  hideBranding?: boolean;
}) {
  const dark = config.theme === "dark";
  const { data: memberSession, isLoading: memberLoading } = useCommunityMember(
    slug,
    !demo && !preview,
  );
  /** The signed-in account key, matched against public member and author ids. */
  const selfId = memberSession?.account.id ?? null;
  const members = useMemo(
    () =>
      demo
        ? buildDemoMembers(slug)
        : (membersData ?? []).map((member, index) => toRenderMember(member, index, selfId)),
    [demo, slug, membersData, selfId],
  );
  const posts = useMemo(
    () =>
      demo
        ? buildDemoPosts(slug, members, config.tags)
        : (postsData ?? []).map((post) => toDemoPost(post, selfId)),
    [demo, slug, members, config.tags, postsData, selfId],
  );
  const changelog = useMemo(() => {
    if (demo) return buildDemoChangelog();
    // Server data only: never fall back to the retired localStorage store,
    // whose old demo entries would otherwise leak onto a real board.
    const source = changelogData ?? [];
    // Drafts and future-scheduled entries never render on a community page.
    const now = Date.now();
    return source.filter(
      (entry) =>
        entry.published !== false &&
        (!entry.scheduledAt || Date.parse(entry.scheduledAt) <= now),
    );
  }, [demo, changelogData]);
  const roadmap = useMemo(
    () => (demo ? buildDemoRoadmap() : roadmapData ?? []),
    [demo, roadmapData],
  );
  const stats = useMemo(
    () =>
      demo
        ? buildCommunityStats(slug, members)
        : {
            members: memberCount ?? members.length,
            posts: posts.length,
            referrals: referralCount ?? 0,
            visits: 0,
            engagement: 0,
            newThisWeek: 0,
            referralRate: 0,
          },
    [demo, slug, members, memberCount, posts.length, referralCount],
  );

  // Member accounts are per community; the access endpoint also recognises a
  // signed-in Rocko user, so owners can use their normal credentials on
  // their own board.
  const { data: boardAccess, isPending: boardAccessPending } = useQuery({
    queryKey: ["community-access", slug],
    queryFn: () => fetchCommunityBoardAccess(slug),
    enabled: !demo && !preview,
    staleTime: 30_000,
    retry: false,
  });
  const signedInToBoard =
    Boolean(memberSession) || boardAccess?.signedIn === true;
  // Demo content is a launched board; a real board's feed is made of updates
  // until the owner launches it.
  const launched = demo || Boolean(launchedAt);
  const feedEntryLabel = launched ? "Thread" : "Update";
  /** Workspace owners/editors can publish updates before launch. */
  const canWriteUpdates = boardAccess?.canWrite === true;
  const canCompose = canWriteUpdates || (config.membersCanPost && boardAccess?.role !== "viewer");
  // Never bounce a signed-in viewer to sign-in while the access check is still
  // in flight.
  const accessCheckPending = !demo && !preview && boardAccessPending && !memberSession;
  const user = useMemo(() => {
    if (!signedInToBoard) return null;
    const viewer = viewerFromSession(memberSession);
    // The editor preview is a sandbox: it shows demo initials, never the
    // signed-in member's real profile photo.
    return preview && viewer ? { ...viewer, avatarUrl: null } : viewer;
  }, [signedInToBoard, memberSession, preview]);
  const [searchParams, setSearchParams] = useSearchParams();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const sectionTabs = SECTION_ORDER.filter((id) => config.sections[id]);

  /** Stable per-viewer key so a member switch never reuses another account's votes. */
  const viewerKey = memberSession?.account.email ?? null;

  // Every post this member authored, so their automatic upvote stays locked
  // across visits, `localPosts` only covers the current session.
  const { data: myPostIds } = useQuery({
    queryKey: ["community-my-posts", slug],
    queryFn: () => fetchMyCommunityPostIds(slug),
    enabled: Boolean(user) && !preview && !demo,
    staleTime: 60_000,
  });

  const enabled: CommunityTabId[] = [...sectionTabs];

  const firstSection: CommunityTabId = sectionTabs.includes("feed")
    ? "feed"
    : (sectionTabs[0] ?? "about");

  const requestedTab = readCommunityTabParam(searchParams.get("tab"));
  const [tab, setTab] = useState<CommunityTabId>(firstSection);
  const enabledKey = enabled.join("|");

  useEffect(() => {
    if (requestedTab && enabledKey.split("|").includes(requestedTab)) {
      setTab((prev) => (prev === requestedTab ? prev : requestedTab));
    }
  }, [requestedTab, enabledKey]);

  const activeTab = enabled.includes(tab) ? tab : firstSection;

  const [composerOpen, setComposerOpen] = useState(false);
  const [composerTitle, setComposerTitle] = useState("");
  const [composerText, setComposerText] = useState("");
  /**
   * Files picked in the composer, each with a `blob:` preview for rendering.
   * Only the `file` half can be uploaded, so the two are kept together.
   */
  const [composerFiles, setComposerFiles] = useState<{ file: File; preview: DemoAttachment }[]>([]);
  const composerAttachments = useMemo(
    () => composerFiles.map((entry) => entry.preview),
    [composerFiles],
  );
  const [composerIdentity, setComposerIdentity] = useState<"me" | "anon">("me");
  const [localPosts, setLocalPosts] = useState<DemoPost[]>([]);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [postVotes, setPostVotes] = useState<Record<string, number>>({});
  const [likedChangelog, setLikedChangelog] = useState<Record<string, boolean>>({});
  const [likedRoadmap, setLikedRoadmap] = useState<Record<string, boolean>>({});
  const pendingVotes = useRef(new Set<string>());

  // Changelog and roadmap reactions stay per-browser; feed votes are stored
  // against the signed-in member, so switching accounts must clear only the
  // local surfaces and let the server state repopulate the feed.
  useEffect(() => {
    setLiked({});
    setPostVotes({});
    setLikedChangelog({});
    setLikedRoadmap({});
  }, [viewerKey]);

  const { data: myVotes } = useQuery({
    queryKey: ["community-my-votes", slug, viewerKey],
    queryFn: () => fetchMyCommunityVotes(slug),
    enabled: Boolean(user) && !preview && !demo,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!myVotes) return;
    setLiked(Object.fromEntries(myVotes.map((postId) => [postId, true])));
  }, [myVotes]);
  const [commentRequest, setCommentRequest] = useState(0);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const [openChangelogId, setOpenChangelogId] = useState<string | null>(null);
  const [openRoadmapId, setOpenRoadmapId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<"top" | "newest">("top");
  const [tagFilter, setTagFilter] = useState<string | "all">("all");
  const [postTag, setPostTag] = useState("");
  const [floatingBoardMenuOpen, setFloatingBoardMenuOpen] = useState(false);
  const [floatingBoardMenuExpanded, setFloatingBoardMenuExpanded] = useState(false);

  const { data: liveBoards } = useQuery({
    queryKey: ["public-workspace-boards", workspaceSlug],
    queryFn: () => fetchPublicBoards(workspaceSlug),
    enabled: Boolean(workspaceSlug) && !demo && !preview,
    staleTime: 60_000,
    retry: false,
  });

  const currentBoard = useMemo<PublicBoardSummary>(
    () => ({
      id: `current-${slug}`,
      name: config.name,
      slug,
      description: config.tagline,
      color: config.accent,
      icon: null,
      isDefault: false,
      threadCount: posts.length,
      memberCount: stats.members,
      lastActivityAt: null,
    }),
    [slug, config.name, config.tagline, config.accent, posts.length, stats.members],
  );

  // Current board first, then the rest in directory order. The live page's
  // header keeps the owner-configured name even if the board row differs.
  const boardList = useMemo(() => {
    const source = boardsData ?? liveBoards ?? [];
    const seen = new Set<string>();
    const unique = source.filter((board) => {
      if (!board.slug || seen.has(board.slug)) return false;
      seen.add(board.slug);
      return true;
    });
    const listed = unique.find((board) => board.slug === slug);
    const current: PublicBoardSummary = listed
      ? { ...listed, color: listed.color ?? config.accent }
      : currentBoard;
    return [current, ...unique.filter((board) => board.slug !== slug)];
  }, [boardsData, liveBoards, slug, config.name, config.accent, currentBoard]);

  const otherBoards = useMemo(
    () => boardList.filter((board) => board.slug !== slug).slice(0, 3),
    [boardList, slug],
  );
  const canSwitchBoards = boardList.length > 1;

  const [accountOpen, setAccountOpen] = useState(false);
  const [openMemberId, setOpenMemberId] = useState<string | null>(null);

  // Guests never get the in-board account page: whenever it would open, send
  // them to member sign-in instead. The landing/editor previews keep their
  // demo account screens.
  const signedOut = !memberLoading && !user && !accessCheckPending;
  /** Signed-in community accounts without an approved membership are read-only. */
  const membershipBlocked = Boolean(memberSession) && !memberSession?.member;
  const guestSignIn = useMemo(
    () =>
      signedOut && !demo && !preview
        ? () => setLocation(communitySignInHref(slug, publicCommunityPath(slug)))
        : undefined,
    [signedOut, demo, preview, setLocation, slug],
  );

  useEffect(() => {
    if (!accountOpen || !guestSignIn) return;
    guestSignIn();
  }, [accountOpen, guestSignIn]);

  const toggleVote = async (post: DemoPost) => {
    if (demo || preview) {
      setLiked((prev) => ({ ...prev, [post.id]: !prev[post.id] }));
      return;
    }
    if (guestSignIn) {
      guestSignIn();
      return;
    }
    if (pendingVotes.current.has(post.id)) return;
    const next = !liked[post.id];
    const previousVotes = postVotes[post.id] ?? post.likes;
    pendingVotes.current.add(post.id);
    setLiked((prev) => ({ ...prev, [post.id]: next }));
    setPostVotes((prev) => ({
      ...prev,
      [post.id]: Math.max(0, previousVotes + (next ? 1 : -1)),
    }));
    try {
      const result = await setCommunityPostVote(slug, post.id, next);
      setLiked((prev) => ({ ...prev, [post.id]: result.voted }));
      setPostVotes((prev) => ({ ...prev, [post.id]: result.votes }));
    } catch (error) {
      setLiked((prev) => ({ ...prev, [post.id]: !next }));
      setPostVotes((prev) => ({ ...prev, [post.id]: previousVotes }));
      toast({
        title: "Could not save your vote",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    } finally {
      pendingVotes.current.delete(post.id);
    }
  };

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const composerTitleRef = useRef<HTMLInputElement | null>(null);
  const composerBoxRef = useRef<HTMLDivElement | null>(null);

  const accent = config.accent;
  const button = config.button ?? accent;
  const tagColors = useMemo(
    () => ({ ...buildTagColors(config.tags), ...config.tagColors }),
    [config.tags, config.tagColors],
  );
  const disabledTags = config.disabledTags ?? [];
  const activePostTag =
    config.tags.includes(postTag) && !disabledTags.includes(postTag) ? postTag : "";

  const vars = communityThemeVars(config, dark);

  const allPosts = useMemo(() => {
    // A just-published post is drawn from `localPosts` until the refetch lands.
    // Drop it as soon as the server's own row arrives so it isn't shown twice.
    const serverIds = new Set(posts.map((post) => post.id));
    const now = Date.now();
    // Scheduled posts are invisible until their moment passes, including the
    // local copy returned by the create call.
    return [...localPosts.filter((post) => !serverIds.has(post.id)), ...posts]
      .filter((post) => !post.scheduledAt || Date.parse(post.scheduledAt) <= now)
      .map((post) =>
        postVotes[post.id] === undefined ? post : { ...post, likes: postVotes[post.id] },
      );
  }, [localPosts, posts, postVotes]);
  const announcements = announcementsData ?? [];

  // Deep link from the owner's feedback board: /c/:slug?post=<id>.
  const requestedPostId = searchParams.get("post");
  const appliedPostParam = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedPostId || appliedPostParam.current === requestedPostId) return;
    if (allPosts.some((post) => post.id === requestedPostId)) {
      appliedPostParam.current = requestedPostId;
      setOpenPostId(requestedPostId);
    }
  }, [requestedPostId, allPosts]);

  const ownPostIds = useMemo(
    () => new Set([...localPosts.map((post) => post.id), ...(myPostIds ?? [])]),
    [localPosts, myPostIds],
  );

  const composerAuthor = useMemo<DemoMember>(() => {
    if (composerIdentity === "anon") {
      return {
        id: "anon",
        name: "Anonymous",
        initials: "A",
        hue: 220,
        joinedAt: new Date().toISOString(),
        referrals: 0,
        posts: 0,
        badge: null,
      };
    }
    const name =
      user?.displayName?.trim() || user?.username?.trim() || user?.email?.split("@")[0] || "You";
    return {
      id: "me",
      name,
      initials: initialsFromName(name) || "Y",
      hue: name.length,
      joinedAt: new Date().toISOString(),
      referrals: 0,
      posts: 0,
      badge: null,
    };
  }, [user, composerIdentity]);

  const availableTags = config.tags;
  const tagCounts = useMemo(
    () =>
      Object.fromEntries(
        availableTags.map((tag) => [tag, allPosts.filter((post) => post.tag === tag).length]),
      ) as Record<string, number>,
    [allPosts, availableTags],
  );

  const feedPosts = useMemo(() => {
    const filtered = allPosts.filter(
      (post) => tagFilter === "all" || post.tag === tagFilter,
    );
    return [...filtered].sort((a, b) =>
      sort === "newest"
        ? Date.parse(b.createdAt) - Date.parse(a.createdAt)
        : b.likes - a.likes,
    );
  }, [allPosts, tagFilter, sort]);

  useEffect(() => {
    // Previews are non-interactive: `pointer-events-none` lets clicks fall
    // through to the page, which would otherwise trip the outside-click
    // handler and collapse the composer.
    if (!composerOpen || preview) return;
    const onPointerDown = (event: MouseEvent) => {
      if (composerBoxRef.current?.contains(event.target as Node)) return;
      if (!composerTitle.trim() && !composerText.trim() && composerFiles.length === 0) {
        setComposerOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [composerOpen, preview, composerTitle, composerText, composerFiles]);

  const openComposer = () => {
    // Only an approved member can post. Guests go to sign-in, pending members
    // stay read-only until the owner approves them.
    if (guestSignIn) {
      guestSignIn();
      return;
    }
    if ((membershipBlocked && !canWriteUpdates) || !canCompose) return;
    if (config.sections.feed) setTab("feed");
    setAccountOpen(false);
    setOpenMemberId(null);
    setOpenPostId(null);
    setOpenChangelogId(null);
    setOpenRoadmapId(null);
    setComposerTitle("");
    setComposerText("");
    setComposerIdentity("me");
    setPostTag(
      tagFilter !== "all" &&
        config.tags.includes(tagFilter) &&
        !disabledTags.includes(tagFilter)
        ? tagFilter
        : "",
    );
    setComposerFiles((prev) => {
      for (const entry of prev) URL.revokeObjectURL(entry.preview.url);
      return [];
    });
    setComposerOpen(true);
    window.setTimeout(() => composerTitleRef.current?.focus({ preventScroll: true }), 150);
  };

  const attachComposerFiles = (files: File[]) => {
    const room = COMMUNITY_MAX_ATTACHMENTS - composerFiles.length;
    if (room <= 0) {
      toast({
        title: "Too many attachments",
        description: `Up to ${COMMUNITY_MAX_ATTACHMENTS} files per ${feedEntryLabel.toLowerCase()}.`,
        variant: "destructive",
      });
      return;
    }
    const accepted = files.slice(0, room);
    if (accepted.length < files.length) {
      toast({
        title: "Some files were skipped",
        description: `Up to ${COMMUNITY_MAX_ATTACHMENTS} files per ${feedEntryLabel.toLowerCase()}.`,
      });
    }
    setComposerFiles((prev) => [
      ...prev,
      ...accepted.map((file) => ({ file, preview: buildAttachment(file) })),
    ]);
  };

  const removeComposerAttachment = (id: string) => {
    setComposerFiles((prev) => {
      const target = prev.find((entry) => entry.preview.id === id);
      if (target) URL.revokeObjectURL(target.preview.url);
      return prev.filter((entry) => entry.preview.id !== id);
    });
  };

  /**
   * Publishes the composed post to the server. Attachments chosen in the
   * composer are only previews until this runs, `blob:` URLs are tab-scoped
   * and cannot be persisted, so the real upload happens here and the post is
   * stored with the returned object-storage URLs.
   */
  const publishPost = useMutation({
    mutationFn: async () => {
      const title = composerTitle.trim();
      const text = composerText.trim();
      if (!title && !text && composerFiles.length === 0) {
        throw new Error("Add a title, a message, or an attachment");
      }
      const [firstLine, ...rest] = text.split("\n");
      const anonymous = composerIdentity === "anon";
      const payload = {
        title: (title || firstLine?.trim() || "Shared an attachment").slice(0, 120),
        body: title ? text : rest.join("\n").trim(),
        tag: activePostTag || availableTags.find((tag) => !disabledTags.includes(tag)) || "Feedback",
      };

      // The editor preview and the landing demo are sandboxes with nowhere to
      // save to, so they keep composing posts in memory only.
      if (demo || preview) {
        return {
          post: {
            id: `p-sandbox-${Date.now()}`,
            author: composerAuthor,
            title: payload.title,
            body: payload.body,
            tag: payload.tag,
            likes: 0,
            comments: 0,
            createdAt: new Date().toISOString(),
            pinned: false,
            attachments: composerAttachments,
          } satisfies DemoPost,
        };
      }

      const attachments = composerFiles.length
        ? await uploadCommunityFeedAttachments(slug, composerFiles.map((entry) => entry.file))
        : [];
      const post = await createCommunityFeedPost(slug, {
        ...payload,
        anonymous,
        attachments,
      });
      return { post: toDemoPost(normalizeCommunityPost(post)) };
    },
    onSuccess: ({ post }) => {
      // Show it straight away; on a real board the invalidation below replaces
      // this copy with the server's own row once the refetch lands.
      setLocalPosts((prev) => [post, ...prev]);
      setLiked((prev) => ({ ...prev, [post.id]: true }));
      setComposerTitle("");
      setComposerText("");
      setComposerIdentity("me");
      setPostTag("");
      setComposerFiles((prev) => {
        // Sandbox posts keep referencing these blob previews, so their URLs
        // have to stay alive; real uploads already use server URLs.
        if (!(demo || preview)) {
          for (const entry of prev) URL.revokeObjectURL(entry.preview.url);
        }
        return [];
      });
      setComposerOpen(false);
      setSort("newest");
      queryClient.invalidateQueries({ queryKey: ["community", slug] });
    },
    onError: (err) => {
      toast({
        title: `Could not publish ${feedEntryLabel.toLowerCase()}`,
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    },
  });

  const openAllBoards = () => {
    setComposerOpen(false);
    setSearchOpen(false);
    setFloatingBoardMenuExpanded(true);
    setFloatingBoardMenuOpen(true);
  };

  const boardTarget = (board: PublicBoardSummary) => {
    if (demo) return `/board-example?board=${encodeURIComponent(board.slug)}`;
    const host = window.location.hostname.toLowerCase();
    return workspaceSlug && (isAppHost(host) || isLocalhost(host))
      ? `/${encodeURIComponent(workspaceSlug)}/b/${encodeURIComponent(board.slug)}`
      : `/b/${encodeURIComponent(board.slug)}`;
  };

  const openBoard = (board: PublicBoardSummary) => {
    setFloatingBoardMenuOpen(false);
    if (board.slug === slug) return;
    setLocation(boardTarget(board));
  };

  useEffect(() => {
    if (!floatingBoardMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFloatingBoardMenuOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [floatingBoardMenuOpen]);

  // Reopening from the pill or the B shortcut starts collapsed again; the
  // sidebar's own "View all" sets the expanded flag before opening.
  useEffect(() => {
    if (!floatingBoardMenuOpen) setFloatingBoardMenuExpanded(false);
  }, [floatingBoardMenuOpen]);

  // Power-user path: B opens the board switcher, matching the keycap hint in
  // the menu. Text fields and overlays keep their own keyboard handling.
  useEffect(() => {
    if (!canSwitchBoards || searchOpen || composerOpen || accountOpen || openMemberId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key.toLowerCase() !== "b") return;
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      setFloatingBoardMenuOpen(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [canSwitchBoards, searchOpen, composerOpen, accountOpen, openMemberId]);

  const selectTab = (id: CommunityTabId) => {
    setAccountOpen(false);
    setOpenMemberId(null);
    setOpenPostId(null);
    setOpenChangelogId(null);
    setOpenRoadmapId(null);
    setTab(id);
    // The editor preview reuses ?tab= for its own config tabs, never touch it there.
    if (preview) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", id);
        return next;
      },
      { replace: true },
    );
  };

  const openPost = useMemo(
    () => (openPostId ? allPosts.find((post) => post.id === openPostId) ?? null : null),
    [openPostId, allPosts],
  );

  const openChangelogEntry = useMemo(
    () =>
      openChangelogId ? changelog.find((entry) => entry.id === openChangelogId) ?? null : null,
    [openChangelogId, changelog],
  );

  const openRoadmapItem = useMemo(
    () => (openRoadmapId ? roadmap.find((item) => item.id === openRoadmapId) ?? null : null),
    [openRoadmapId, roadmap],
  );

  const openMember = useMemo(() => {
    if (!openMemberId) return null;
    const wallMember = members.find((member) => member.id === openMemberId);
    if (wallMember) return wallMember;
    // Authors are resolved from the feed as a fallback, so a member who is not
    // in the public wall (or a post from an owner account) still opens a
    // profile instead of doing nothing.
    return allPosts.find((post) => post.author.id === openMemberId)?.author ?? null;
  }, [openMemberId, members, allPosts]);

  const openMemberProfile = (member: DemoMember) => {
    // Anonymous authors never have a profile to open.
    if (member.id === "anon") return;
    if (member.id === "me") {
      setOpenPostId(null);
      setOpenChangelogId(null);
      setOpenRoadmapId(null);
      setAccountOpen(true);
      return;
    }
    setAccountOpen(false);
    setOpenPostId(null);
    setOpenChangelogId(null);
    setOpenRoadmapId(null);
    setOpenMemberId(member.id);
  };

  const openMemberPost = (postId: string) => {
    setOpenMemberId(null);
    setOpenPostId(postId);
  };

  const firstName = firstNameFromUser(user);

  const clearFilters = () => {
    setTagFilter("all");
  };

  const openSearchResultPost = (postId: string) => {
    setSearchOpen(false);
    setAccountOpen(false);
    setOpenMemberId(null);
    setOpenChangelogId(null);
    setOpenRoadmapId(null);
    if (enabled.includes("feed")) setTab("feed");
    setOpenPostId(postId);
  };

  const openSearchResultChangelog = (entryId: string) => {
    setSearchOpen(false);
    setAccountOpen(false);
    setOpenMemberId(null);
    setOpenPostId(null);
    setOpenRoadmapId(null);
    setTab("changelog");
    setOpenChangelogId(entryId);
  };

  const searchTrigger = (className?: string) => (
    <div
      className={cn("relative cursor-pointer", className)}
      onClick={() => setSearchOpen(true)}
    >
      <Search
        size={13}
        strokeWidth={1.75}
        className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[var(--c-faint)]"
        aria-hidden
      />
      <TextInput
        value=""
        readOnly
        placeholder="Search…"
        size="sm"
        onClick={() => setSearchOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "/" || event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setSearchOpen(true);
          }
        }}
        aria-label="Search community"
        aria-keyshortcuts="/"
        title="Search community (press /)"
        className="cursor-pointer border-[var(--c-border)] bg-[var(--c-bg)] pl-7 pr-9 hover:border-[var(--c-border-strong)] focus-within:border-[var(--c-border-strong)] [&>input]:cursor-pointer [&>input]:text-[var(--c-fg)] [&>input]:placeholder:text-[var(--c-faint)]"
      />
      <span className="pointer-events-none absolute right-2 top-1/2 z-10 flex -translate-y-1/2 items-center">
        <SearchKey>/</SearchKey>
      </span>
    </div>
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== "/") return;
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      setSearchOpen(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <TagColorContext.Provider value={tagColors}>
    <div
      className={cn(
        "cm-root rounded-surface flex min-h-full flex-col bg-[var(--c-page)] text-[var(--c-fg)]",
      )}
      style={vars}
    >
      {announcements.length > 0 && (
        <div
          className="w-full border-b border-[var(--c-border)]"
          style={{ background: "var(--c-bg)", color: "var(--c-fg)" }}
        >
          {announcements.map((announcement) => (
            <div
              key={announcement.id}
              className="border-b border-[var(--c-hairline)] last:border-b-0"
            >
              <div className="mx-auto flex w-full max-w-[1140px] items-center gap-4 px-5 py-2.5 sm:px-6">
                <p
                  className="min-w-0 flex-1 truncate text-[13.5px] font-semibold leading-6 tracking-[-0.01em]"
                  style={announcement.titleColor ? { color: announcement.titleColor } : undefined}
                >
                  {announcement.title}
                  {announcement.linkUrl && announcement.linkLabel ? (
                    <a
                      href={announcement.linkUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-2 font-bold underline underline-offset-2 transition-opacity hover:opacity-80"
                      style={{ color: announcement.linkColor ?? "var(--c-accent)" }}
                    >
                      {announcement.linkLabel}
                    </a>
                  ) : null}
                </p>
                <span className="hidden shrink-0 text-[12px] text-[var(--c-faint)] sm:block">
                  {timeAgo(announcement.publishedAt)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      <header className="sticky top-0 z-30 border-b border-[var(--c-edge)] bg-[var(--c-veil)] backdrop-blur-sm">
        <div className="mx-auto flex h-12 w-full max-w-[1140px] items-center gap-3 px-5 sm:px-6">
          <button
            type="button"
            onClick={() => selectTab("feed")}
            aria-label={`${config.name}, stream`}
            className="flex min-w-0 shrink items-center gap-2.5 text-left"
          >
            <BrandMark config={config} />
            <span className="truncate text-[15px] font-semibold tracking-[-0.01em]">
              {config.name}
            </span>
          </button>
          <span className="mx-1 hidden h-5 w-px shrink-0 bg-[var(--c-border)] lg:block" />
          <TabNav
            enabled={enabled}
            activeTab={activeTab}
            onSelect={selectTab}
            className="hidden h-12 min-w-0 items-stretch gap-6 lg:flex"
            itemClassName="text-[14px]"
            indicatorClassName="-bottom-px"
          />
          <div className="ml-auto flex shrink-0 items-center gap-3">
            {searchTrigger("hidden w-[190px] md:flex")}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search community"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--c-muted)] transition-colors hover:bg-[var(--c-surface)] max-md:h-9 max-md:w-9 md:hidden"
            >
              <Search size={15} strokeWidth={2} aria-hidden />
            </button>
            <span aria-hidden className="h-5 w-px shrink-0 bg-[var(--c-border)]" />
            <CommunityAccount
              user={user}
              firstName={firstName}
              guestSignIn={guestSignIn}
              loading={!preview && !demo && (memberLoading || accessCheckPending)}
              disabled={preview}
              onAccount={() => {
                setFloatingBoardMenuOpen(false);
                setOpenMemberId(null);
                setOpenPostId(null);
                setOpenChangelogId(null);
                setOpenRoadmapId(null);
                setAccountOpen(true);
              }}
            />
          </div>
        </div>

        {enabled.length > 1 && (
          <TabNav
            enabled={enabled}
            activeTab={activeTab}
            onSelect={selectTab}
            className="no-scrollbar flex items-stretch gap-7 overflow-x-auto border-t border-[var(--c-edge)] px-5 sm:px-6 lg:hidden"
            itemClassName="h-12 text-[13px]"
          />
        )}
      </header>

      <div className="mx-auto w-full max-w-[1140px] flex-1 px-5 pb-28 pt-6 sm:px-6">
        <main
          key={
            accountOpen
              ? "account"
              : openMember
                ? `member-${openMember.id}`
                : openPost
                  ? `post-${openPost.id}`
                  : openRoadmapItem
                    ? `roadmap-${openRoadmapItem.id}`
                    : openChangelogEntry
                      ? `changelog-${openChangelogEntry.id}`
                      : activeTab
          }
        >
          {accountOpen ? (
            <CommunityAccountView
              config={config}
              workspaceSlug={workspaceSlug}
              slug={slug}
              user={user}
              firstName={firstName}
              demo={demo}
              sessionKind={memberSession?.kind ?? null}
              canLeave={memberSession?.kind === "member"}
              memberApproved={memberSession?.member ?? false}
              membership={memberSession?.kind === "member" ? memberSession.membership : null}
            />
          ) : openMember ? (
            <MemberProfileView
              member={openMember}
              slug={slug}
              members={members}
              posts={allPosts}
              accent={accent}
              liked={liked}
              demo={demo}
              onOpenPost={openMemberPost}
              onOpenAccount={() => {
                setOpenMemberId(null);
                setAccountOpen(true);
              }}
            />
          ) : openPost ? (
            <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_250px] lg:items-start lg:gap-12">
              <div className="min-w-0">
                <PostDetail
                  post={openPost}
                  slug={slug}
                  members={members}
                  accent={accent}
                  liked={Boolean(liked[openPost.id])}
                  locked={ownPostIds.has(openPost.id)}
                  demo={demo}
                  countIncludesVote={!demo && !preview}
                  onLike={() => void toggleVote(openPost)}
                  onComment={() => setCommentRequest((value) => value + 1)}
                  openSignal={commentRequest}
                  onOpenMember={openMemberProfile}
                  user={user}
                />
              </div>
              <FeedSidebar
                posts={allPosts}
                roadmap={roadmap}
                otherBoards={otherBoards}
                onOpenPost={setOpenPostId}
                onOpenBoard={openBoard}
                onOpenAllBoards={openAllBoards}
                onOpenRoadmap={() => selectTab("roadmap")}
                dark={dark}
                hideBranding={hideBranding}
              />
            </div>
          ) : openChangelogEntry ? (
            <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_250px] lg:items-start lg:gap-12">
              <div className="min-w-0">
                <ChangelogDetail
                  entry={openChangelogEntry}
                  slug={slug}
                  members={members}
                  openSignal={commentRequest}
                  demo={demo}
                  tagColors={changelogTagColors}
                  onComment={() => setCommentRequest((value) => value + 1)}
                  onOpenMember={openMemberProfile}
                  user={user}
                />
              </div>
              <FeedSidebar
                posts={allPosts}
                roadmap={roadmap}
                otherBoards={otherBoards}
                onOpenPost={setOpenPostId}
                onOpenBoard={openBoard}
                onOpenAllBoards={openAllBoards}
                onOpenRoadmap={() => selectTab("roadmap")}
                dark={dark}
                hideBranding={hideBranding}
              />
            </div>
          ) : openRoadmapItem ? (
            <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_250px] lg:items-start lg:gap-12">
              <div className="min-w-0">
                <RoadmapDetail
                  item={openRoadmapItem}
                  slug={slug}
                  members={members}
                  openSignal={commentRequest}
                  demo={demo}
                  onComment={() => setCommentRequest((value) => value + 1)}
                  onOpenMember={openMemberProfile}
                  user={user}
                />
              </div>
              <FeedSidebar
                posts={allPosts}
                roadmap={roadmap}
                otherBoards={otherBoards}
                onOpenPost={setOpenPostId}
                onOpenBoard={openBoard}
                onOpenAllBoards={openAllBoards}
                onOpenRoadmap={() => selectTab("roadmap")}
                dark={dark}
                hideBranding={hideBranding}
              />
            </div>
          ) : (
            <>
            {activeTab === "about" && (
              <div className="cm-rise mx-auto max-w-[820px] pb-2">
                <section>
                  <h2 className="text-[15px] font-medium leading-tight">About this community</h2>
                  <p className="mt-1.5 max-w-[640px] whitespace-pre-line text-[13.5px] leading-[1.7] text-[var(--c-muted)]">
                    {config.about}
                  </p>
                </section>

                {boardList.length > 1 && (
                  <section className="mt-7">
                    <h2 className="text-[15px] font-medium leading-tight">All boards</h2>
                    <p className="mt-0.5 text-[12px] font-[450] leading-snug text-[var(--c-muted)]">
                      Open any board in this workspace.
                    </p>
                    <div className="mt-3 divide-y divide-[var(--c-hairline)] border-t border-[var(--c-hairline)]">
                      {boardList.map((board) => {
                        const currentBoard = board.slug === slug;
                        return (
                          <button
                            key={board.id}
                            type="button"
                            onClick={() => openBoard(board)}
                            aria-current={currentBoard ? "page" : undefined}
                            className="group flex w-full items-center gap-2.5 py-3 text-left"
                          >
                            <BoardDot board={board} />
                            <span
                              className={cn(
                                "min-w-0 flex-1 truncate text-[13.5px] font-medium leading-tight transition-colors",
                                currentBoard
                                  ? "text-[var(--c-fg)]"
                                  : "text-[var(--c-fg)] group-hover:text-[var(--c-accent)]",
                              )}
                            >
                              {board.name}
                            </span>
                            <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--c-faint)]">
                              {board.threadCount.toLocaleString()}{" "}
                              {board.threadCount === 1 ? "thread" : "threads"}
                            </span>
                            {currentBoard ? (
                              <span className="shrink-0 text-[11px] font-medium text-[var(--c-muted)]">
                                Current
                              </span>
                            ) : (
                              <ChevronRight
                                size={14}
                                strokeWidth={2}
                                aria-hidden
                                className="shrink-0 text-[var(--c-faint)]"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {members.length > 0 && (
                  <section className="mt-7">
                    <div className="flex items-baseline justify-between gap-3">
                      <h2 className="text-[15px] font-medium leading-tight">Members</h2>
                      {stats.members > members.length && (
                        <span className="text-[12px] text-[var(--c-faint)]">
                          +{(stats.members - members.length).toLocaleString()} more
                        </span>
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--c-hairline)] pt-3">
                      {members.slice(0, 12).map((member) => (
                        <button
                          key={member.id}
                          type="button"
                          onClick={() => openMemberProfile(member)}
                          className="inline-flex items-center gap-2 rounded-full border border-[var(--c-border)] bg-[var(--c-panel)] py-1 pl-1 pr-3 text-left transition-colors hover:border-[var(--c-border-strong)]"
                        >
                          <Avatar member={member} size={22} />
                          <span className="max-w-[160px] truncate text-[12px] font-medium">
                            {member.name}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}

            {activeTab === "feed" && (
              <div>
                <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_250px] lg:items-start lg:gap-12">
                <div className="min-w-0">
                <div className="mb-6 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <MobileStackFilter
                      tags={availableTags}
                      counts={tagCounts}
                      tagColors={tagColors}
                      value={tagFilter}
                      onChange={setTagFilter}
                      accent={accent}
                    />
                    <div className="hidden min-w-0 flex-wrap items-center gap-2 lg:flex">
                      <FilterChip
                        label="All"
                        accent={accent}
                        active={tagFilter === "all"}
                        onClick={() => setTagFilter("all")}
                      />
                      {availableTags.map((tag) => (
                        <FilterChip
                          key={tag}
                          label={tag}
                          dot={tagColors[tag]}
                          accent={accent}
                          active={tagFilter === tag}
                          onClick={() => setTagFilter(tag)}
                        />
                      ))}
                    </div>
                  </div>
                  {membershipBlocked && !canWriteUpdates ? (
                    <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-[var(--c-surface)] px-3 text-[12px] font-medium text-[var(--c-muted)]">
                      Access under review
                    </span>
                  ) : (
                    canCompose && (
                      <button
                        type="button"
                        onClick={openComposer}
                        className={cn(CHIP_CLASS, "shrink-0 border-transparent hover:brightness-95")}
                        style={PRIMARY_BUTTON_STYLE}
                      >
                        Write {feedEntryLabel}
                      </button>
                    )
                  )}
                </div>

                {membershipBlocked && (
                  <div className="mb-5 rounded-[12px] border border-[var(--c-border)] bg-[var(--c-panel)] px-4 py-3">
                    <p className="text-[12.5px] font-medium leading-tight">
                      Your community access is under review
                    </p>
                    <p className="mt-1 text-[12px] leading-[1.6] text-[var(--c-muted)]">
                      You can read the board now. We&apos;ll email you when {config.name} approves your
                      membership, and posting unlocks automatically.
                    </p>
                  </div>
                )}

                {canCompose &&
                  (!membershipBlocked || canWriteUpdates) &&
                  composerOpen && (
                  <Composer
                    containerRef={composerBoxRef}
                    inputRef={composerRef}
                    title={composerTitle}
                    onTitleChange={setComposerTitle}
                    titlePlaceholder={`${feedEntryLabel} title`}
                    titleRef={composerTitleRef}
                    value={composerText}
                    onChange={setComposerText}
                    placeholder={`Start a thread in ${config.name}…`}
                    submitLabel={feedEntryLabel}
                    attachments={composerAttachments}
                    onAttachFiles={attachComposerFiles}
                    onRemoveAttachment={removeComposerAttachment}
                    onSubmit={() => publishPost.mutate()}
                    submitting={publishPost.isPending}
                    tags={config.tags}
                    disabledTags={disabledTags}
                    tag={activePostTag}
                    tagColor={tagColors[activePostTag]}
                    onTagChange={setPostTag}
                    allowAnonymous={config.anonymousPosting}
                    identity={composerIdentity}
                    onIdentityChange={setComposerIdentity}
                    className="mb-5"
                  />
                )}

                {feedPosts.length > 0 ? (
                  <div>
                    {feedPosts.map((post, index) => (
                      <PostRow
                        key={post.id}
                        post={post}
                        liked={Boolean(liked[post.id])}
                        locked={ownPostIds.has(post.id)}
                        divider={index > 0}
                        countIncludesVote={!demo && !preview}
                        onLike={() => void toggleVote(post)}
                        onOpen={() => setOpenPostId(post.id)}
                        onOpenMember={openMemberProfile}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-[16px] px-6 py-14 text-center">
                    <span className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[var(--c-surface)] text-[var(--c-muted)]">
                      <HugeiconsIcon icon={Message01Icon} size={18} strokeWidth={1.8} />
                    </span>
                    <p className="mt-3 text-[14px] font-semibold">No posts match those filters</p>
                    <p className="mt-1 text-[12.5px] text-[var(--c-muted)]">
                      Try a different category.
                    </p>
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="mt-4 inline-flex h-7 items-center rounded-full border border-[var(--c-edge)] bg-[var(--c-panel)] px-3 text-[12px] font-medium text-[var(--c-muted)] transition-colors hover:border-[var(--c-border)] hover:text-[var(--c-fg)] active:border-[var(--c-border)]"
                    >
                      Clear filters
                    </button>
                  </div>
                )}
                </div>

                <FeedSidebar
                  posts={allPosts}
                  roadmap={roadmap}
                  otherBoards={otherBoards}
                  onOpenPost={setOpenPostId}
                  onOpenBoard={openBoard}
                  onOpenAllBoards={openAllBoards}
                  onOpenRoadmap={() => selectTab("roadmap")}
                  dark={dark}
                  hideBranding={hideBranding}
                />
                </div>

              </div>
            )}

            {activeTab === "changelog" && (
              <div className="cm-rise">
                {changelog.length > 0 ? (
                  <div>
                    {changelog.map((entry, index) => {
                      const entryComments = demo ? changelogCommentCount(entry.id) : 0;
                      return (
                        <article
                          key={entry.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => setOpenChangelogId(entry.id)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              setOpenChangelogId(entry.id);
                            }
                          }}
                          className={cn(
                            "group relative cursor-pointer pl-7 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--c-accent)]",
                            index === changelog.length - 1 ? "pb-1" : "pb-10",
                          )}
                        >
                          <span
                            aria-hidden
                            className="absolute left-0 top-[31px] h-2.5 w-2.5 rounded-full"
                            style={{ background: "var(--c-accent)" }}
                          />
                          {index < changelog.length - 1 && (
                            <span
                              aria-hidden
                              className="absolute bottom-[-27px] left-[4.5px] top-[49px] w-px bg-[var(--c-border)]"
                            />
                          )}
                          <time
                            className="block text-[12px] font-medium leading-[18px] tabular-nums text-[var(--c-faint)]"
                            dateTime={entry.date}
                          >
                            {formatEntryDate(entry.date)}
                          </time>
                          <h3 className="mt-1.5 max-w-[680px] font-display text-[19px] font-medium leading-[1.3] tracking-[-0.015em] transition-colors group-hover:text-[var(--c-accent)]">
                            {entry.title}
                          </h3>
                          <p className="mt-2 max-w-[640px] text-[13.5px] leading-[1.7] text-[var(--c-muted)]">
                            {entry.body}
                          </p>
                          {entry.points.length > 0 && (
                            <ul className="mt-3.5 space-y-2">
                              {entry.points.map((point) => (
                                <li
                                  key={point}
                                  className="flex items-start gap-2.5 text-[13px] leading-[1.6] text-[var(--c-muted)]"
                                >
                                  <span
                                    aria-hidden
                                    className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-current"
                                  />
                                  {point}
                                </li>
                              ))}
                            </ul>
                          )}
                          <div className="mt-3.5 flex justify-end sm:absolute sm:right-0 sm:top-1/2 sm:mt-0 sm:-translate-y-1/2">
                            <PostEngagement
                              likes={likedChangelog[entry.id] ? 1 : 0}
                              comments={entryComments}
                              liked={Boolean(likedChangelog[entry.id])}
                              upvoteLabel="Like"
                              onLike={() =>
                                setLikedChangelog((prev) => ({
                                  ...prev,
                                  [entry.id]: !prev[entry.id],
                                }))
                              }
                              onOpenComments={() => setOpenChangelogId(entry.id)}
                            />
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-[16px] border border-[var(--c-card-edge)] bg-[var(--c-panel)] px-6 py-12 text-center">
                    <p className="text-[14px] font-semibold">Nothing here yet</p>
                    <p className="mt-1 text-[12.5px] text-[var(--c-muted)]">
                      No updates have been published.
                    </p>
                  </div>
                )}
              </div>
            )}

            {activeTab === "roadmap" && (
              <div className="cm-rise">
                {roadmap.length > 0 ? (
                  <Kanban
                    className="items-start gap-6 overflow-x-auto pb-1 md:grid md:grid-cols-3 md:overflow-visible"
                    columnClassName="md:w-full"
                    cardClassName="border-[var(--c-card-edge)]"
                    onItemClick={(item) => setOpenRoadmapId(item.id)}
                    columns={ROADMAP_STAGES.map((stage) => ({
                      id: stage,
                      label: ROADMAP_STAGE_META[stage].label,
                      description: ROADMAP_STAGE_META[stage].description,
                      items: roadmap.filter((item) => item.stage === stage),
                      empty: (
                        <p className="rounded-[10px] border border-[var(--c-card-edge)] bg-[var(--c-panel)] px-3 py-6 text-center text-[12px] text-[var(--c-faint)]">
                          Nothing here yet
                        </p>
                      ),
                    }))}
                    renderItem={(item) => {
                      const itemLiked = Boolean(likedRoadmap[item.id]);
                      const itemComments = demo ? roadmapCommentCount(item.id) : 0;
                      return (
                        <div className="flex flex-col">
                          <p className="text-[13px] font-medium leading-snug">{item.title}</p>
                          {item.body && (
                            <p className="mt-1 text-[12px] leading-[1.6] text-[var(--c-muted)]">
                              {item.body}
                            </p>
                          )}
                          <div className="-mx-3 -mb-3 mt-2.5 flex items-center gap-2 rounded-b-[11px] border-t border-[var(--c-card-edge)] bg-[var(--c-page)] px-3 py-1">
                            <span className="min-w-0 truncate text-[11px] font-medium text-[var(--c-muted)]">
                              {item.tag}
                            </span>
                            <span aria-hidden className="h-3.5 w-px shrink-0 bg-[var(--c-card-edge)]" />
                            <span
                              className="ml-auto flex shrink-0 items-center"
                              onKeyDown={(event) => event.stopPropagation()}
                            >
                              <PostEngagement
                                likes={itemLiked ? 1 : 0}
                                comments={itemComments}
                                liked={itemLiked}
                                onLike={() =>
                                  setLikedRoadmap((prev) => ({
                                    ...prev,
                                    [item.id]: !prev[item.id],
                                  }))
                                }
                                onOpenComments={() => setOpenRoadmapId(item.id)}
                              />
                            </span>
                          </div>
                        </div>
                      );
                    }}
                  />
                ) : (
                  <div className="rounded-[16px] border border-[var(--c-card-edge)] bg-[var(--c-panel)] px-6 py-12 text-center">
                    <p className="text-[14px] font-semibold">Nothing here yet</p>
                    <p className="mt-1 text-[12.5px] text-[var(--c-muted)]">
                      No roadmap items have been added.
                    </p>
                  </div>
                )}
              </div>
            )}

            {enabled.length === 0 && (
              <div className="rounded-[16px] py-16 text-center">
                <p className="text-[14px] font-semibold">Nothing published yet</p>
                <p className="mt-1 text-[12.5px] text-[var(--c-muted)]">
                  Enable a section in the community editor to fill this page out.
                </p>
              </div>
            )}
            </>
          )}
          {canSwitchBoards &&
            activeTab !== "changelog" &&
            activeTab !== "roadmap" &&
            !openChangelogEntry &&
            !openRoadmapItem &&
            !accountOpen &&
            !openMember &&
            !composerOpen && (
            <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+1rem)] z-40 px-5 sm:bottom-6 sm:px-6">
              <div className="mx-auto w-full max-w-[1140px]">
                <div
                  className={cn(
                    (activeTab === "feed" ||
                      openPost ||
                      openChangelogEntry ||
                      openRoadmapItem) &&
                      "lg:grid lg:grid-cols-[minmax(0,1fr)_250px] lg:gap-12",
                  )}
                >
                  <div className="flex justify-center">
                    <BoardSwitcher
                      boards={boardList}
                      currentSlug={slug}
                      open={floatingBoardMenuOpen}
                      onOpenChange={setFloatingBoardMenuOpen}
                      onOpenBoard={openBoard}
                      showAll={floatingBoardMenuExpanded}
                      onShowAllChange={setFloatingBoardMenuExpanded}
                      align="center"
                      side="top"
                      floating
                      className="pointer-events-auto"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      <CommunitySearchDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        posts={allPosts}
        changelog={changelog}
        members={members}
        slug={slug}
        demo={demo}
        onOpenPost={openSearchResultPost}
        onOpenChangelog={openSearchResultChangelog}
      />
    </div>
    </TagColorContext.Provider>
  );
}

/**
 * The community feed's post UI without the board chrome. Status pages draw
 * owner updates with the exact same rows, tags, attachments and detail view.
 */
export function CommunityUpdatesStream({
  config,
  postsData,
  emptyLabel = "No updates have been published yet.",
  dense = false,
}: {
  config: CommunityConfig;
  postsData?: CommunityPostDto[];
  emptyLabel?: string;
  /** Tighter rows for embedded rails like the application home. */
  dense?: boolean;
}) {
  const dark = config.theme === "dark";
  const vars = communityThemeVars(config, dark);
  const tagColors = useMemo(
    () => ({ ...buildTagColors(config.tags), ...config.tagColors }),
    [config.tags, config.tagColors],
  );
  const posts = useMemo(
    () => (postsData ?? []).map((post) => toDemoPost(post)),
    [postsData],
  );
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const openPost = openPostId
    ? posts.find((post) => post.id === openPostId) ?? null
    : null;

  return (
    <div className="text-[var(--c-fg)]" style={vars}>
      <TagColorContext.Provider value={tagColors}>
        {openPost ? (
          <div>
            <button
              type="button"
              onClick={() => setOpenPostId(null)}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--c-muted)] transition-colors hover:text-[var(--c-fg)]"
            >
              <ArrowLeft size={14} strokeWidth={2} />
              All updates
            </button>
            <div className="mt-5">
              <PostDetail
                post={openPost}
                slug=""
                members={[]}
                accent={config.accent}
                liked={Boolean(liked[openPost.id])}
                readOnly
                onLike={() =>
                  setLiked((prev) => ({ ...prev, [openPost.id]: !prev[openPost.id] }))
                }
                onComment={() => {}}
                openSignal={0}
              />
            </div>
          </div>
        ) : posts.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-[14px] font-semibold text-[var(--c-fg)]">Nothing here yet</p>
            <p className="mt-1 text-[12.5px] text-[var(--c-muted)]">{emptyLabel}</p>
          </div>
        ) : (
          <div>
            {posts.map((post, index) => (
              <PostRow
                key={post.id}
                post={post}
                liked={Boolean(liked[post.id])}
                divider={index > 0}
                dense={dense}
                onLike={() =>
                  setLiked((prev) => ({ ...prev, [post.id]: !prev[post.id] }))
                }
                onOpen={() => setOpenPostId(post.id)}
              />
            ))}
          </div>
        )}
      </TagColorContext.Provider>
    </div>
  );
}
