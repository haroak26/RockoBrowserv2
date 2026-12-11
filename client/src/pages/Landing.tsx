import { useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Layout } from "@/components/Layout";
import { DemoFrame } from "@/components/demo/DemoFrame";
import { FaqSection } from "@/components/Faq";
import { Reveal } from "@/components/Reveal";
import { LANDING_FAQS as faqs } from "@shared/seo";
import { BlockWave } from "@/components/block-wave";
import { Button } from "@/components/button";
import { WhyRocko } from "@/components/why-rocko";
import { useAuthLinks } from "@/hooks/use-auth-enabled";
import { useUser } from "@/hooks/use-user";
import { cn } from "@/lib/utils";
import { ArrowRight, Check, ChevronUp, Link2, Megaphone, UserRound } from "lucide-react";

/* ─── Data ─── */

const steps = [
  {
    title: "Collect your first members",
    body: "Publish a waitlist page, confirm emails and turn signups into a member base you keep.",
  },
  {
    title: "Turn feedback into a roadmap",
    body: "Members submit ideas, vote and comment. The most requested work rises to the top.",
  },
  {
    title: "Ship and close the loop",
    body: "Publish a release and every member who asked for it gets notified.",
  },
];

const modes = [
  {
    name: "Collect",
    title: "Start with the waitlist.",
    body: "A public page collects and confirms signups while feedback stays members-only.",
    points: ["One shareable waitlist page", "Double opt-in and referrals", "Members-only feedback"],
  },
  {
    name: "Live",
    title: "Lead with the feedback board.",
    body: "The board becomes the front door and the waitlist keeps collecting for the next launch.",
    points: ["Public feedback board", "Roadmap with live status", "Release notifications"],
  },
];

export type MockupVariant = "page" | "referrals" | "list" | "board" | "access" | "changelog" | "tools";

export const WORKSPACE_FEATURES: { title: string; mockup: MockupVariant }[] = [
  { title: "Waitlist pages", mockup: "page" },
  { title: "Changelog", mockup: "changelog" },
  { title: "Feedback board", mockup: "list" },
  { title: "Roadmap", mockup: "board" },
  { title: "Collaborate with your tools", mockup: "tools" },
  { title: "Control who has access", mockup: "access" },
  { title: "Referrals", mockup: "referrals" },
];

export type Announcement = {
  tag: string;
  title: string;
  body: string;
  href: string;
};

export const ANNOUNCEMENTS: Announcement[] = [
  {
    tag: "Account",
    title: "Rocko 2.0 is live",
    body: "A rebuilt workspace with cardless settings, a faster board and a cleaner changelog.",
    href: "/2.0",
  },
  {
    tag: "Auth",
    title: "Scoped API keys",
    body: "Read or read-write access with expiry and revocation for every integration.",
    href: "/docs",
  },
  {
    tag: "MCP",
    title: "MCP server and OpenAPI",
    body: "Connect your backend or AI tools with a full reference for the API.",
    href: "/docs",
  },
  {
    tag: "Referrals",
    title: "Referral rewards",
    body: "Bring X confirmed referrals, unlock a queue boost or a coupon code.",
    href: "/2.0",
  },
];

const ANNOUNCEMENT_WAVES = ["changelog", "list", "board", "referrals"] as const;

export function AnnouncementCard({
  announcement,
  variant = 0,
}: {
  announcement: Announcement;
  variant?: number;
}) {
  return (
    <Link
      href={announcement.href}
      className="flex h-full flex-col overflow-hidden rounded-[16px] bg-[hsl(var(--auth-panel-bg))] no-underline"
    >
      <div className="p-2">
        <div className="relative h-[144px] overflow-hidden rounded-[8px] bg-[hsl(var(--card-fill))]">
          <BlockWave
            preset={ANNOUNCEMENT_WAVES[variant % ANNOUNCEMENT_WAVES.length]}
            rows={3}
            offset={-18}
            bottomInset={10}
          />
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#E6F3E8]">
              <Megaphone
                size={20}
                strokeWidth={1.75}
                className="text-[hsl(var(--brand-hover))]"
              />
            </span>
          </span>
        </div>
      </div>
      <div className="flex flex-1 flex-col px-5 pb-5 pt-3 md:px-6 md:pb-6 md:pt-4">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-fg-muted">
          <span className="h-1.5 w-1.5 rounded-[2px] bg-brand" />
          {announcement.tag}
        </span>
        <h3 className="mt-3 text-[15.5px] font-medium leading-snug tracking-[-0.01em] text-foreground">
          {announcement.title}
        </h3>
        <p className="mt-1.5 text-[13px] leading-[1.6] text-fg-muted">{announcement.body}</p>
      </div>
    </Link>
  );
}

/* ─── Section intro, plain heading and one line of context ─── */

function SectionIntro({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex gap-4">
      <span aria-hidden="true" className="mt-1 h-7 w-[2px] shrink-0 rounded-full bg-brand" />
      <div className="max-w-[600px]">
        <h2 className="text-balance font-sans text-[24px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground sm:text-[26px] md:text-[28px]">
          {title}
        </h2>
        {children ? (
          <p className="mt-2.5 text-[14px] font-normal leading-[1.65] text-fg-muted md:text-[15px]">
            {children}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ─── Collect and Live, one workspace on a two-position switch ─── */

function CollectLiveSection() {
  const [active, setActive] = useState(0);
  const mode = modes[active];

  return (
    <section className="border-t border-[hsl(var(--card-divider))] px-6 py-14 md:px-10 md:py-20">
      <Reveal delay={0.05}>
        <div>
          <div
            role="tablist"
            aria-label="Workspace modes"
            className="grid grid-cols-2 gap-6 border-b border-[hsl(var(--card-divider))] md:gap-16"
          >
            {modes.map((item, index) => {
              const selected = index === active;
              return (
                <button
                  key={item.name}
                  type="button"
                  role="tab"
                  id={`mode-tab-${item.name.toLowerCase()}`}
                  aria-selected={selected}
                  aria-controls="mode-panel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActive(index)}
                  className="group relative flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-1 pb-4 text-left sm:flex-nowrap md:pb-5"
                >
                  <span
                    className={cn(
                      "font-sans text-[24px] font-medium leading-[1.25] tracking-[-0.02em] transition-colors duration-300 sm:text-[26px] md:text-[28px]",
                      selected
                        ? "text-foreground"
                        : "text-fg-faint group-hover:text-fg-muted",
                    )}
                  >
                    {item.name}
                  </span>
                  <span
                    className={cn(
                      "text-[10.5px] font-medium uppercase tracking-[0.14em]",
                      selected ? "text-brand" : "text-fg-faint",
                    )}
                  >
                    Mode 0{index + 1}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute inset-x-0 -bottom-px h-[2px] origin-left bg-brand transition-transform duration-300 ease-out",
                      selected ? "scale-x-100" : "scale-x-0",
                    )}
                  />
                </button>
              );
            })}
          </div>

          <div
            key={active}
            id="mode-panel"
            role="tabpanel"
            aria-labelledby={`mode-tab-${mode.name.toLowerCase()}`}
            tabIndex={0}
            className="grid animate-in fade-in slide-in-from-bottom-1 duration-300 gap-8 outline-none md:grid-cols-12 md:gap-10"
          >
            <div className="pt-8 md:col-span-7 md:pt-10">
              <h3 className="max-w-[520px] text-balance font-sans text-[24px] font-medium leading-[1.25] tracking-[-0.02em] text-foreground sm:text-[26px] md:text-[28px]">
                {mode.title}
              </h3>
              <p className="mt-2 max-w-[440px] text-[14px] font-normal leading-[1.65] text-fg-muted md:text-[15px]">
                {mode.body}
              </p>
            </div>

            <ul className="md:col-span-5 md:border-l md:border-[hsl(var(--card-divider))] md:pl-10 md:pt-10">
              {mode.points.map((point, index) => (
                <li
                  key={point}
                  className={cn(
                    "flex items-center justify-between gap-4 py-3 text-[14px] text-foreground",
                    index > 0 && "border-t border-[hsl(var(--card-divider))]",
                  )}
                >
                  <span className="flex items-baseline gap-3">
                    <span className="text-[10.5px] font-medium tabular-nums tracking-[0.08em] text-fg-faint">
                      0{index + 1}
                    </span>
                    {point}
                  </span>
                  <Check className="h-3.5 w-3.5 shrink-0 text-brand" strokeWidth={2.5} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

/* ─── Feature card mockup, a plain wireframe outline ─── */

/* Connector marks, laid out 2x2: ChatGPT, Command Code, Claude, OpenCode. */
const tools = [
  { name: "ChatGPT", logo: "/buildgptlogo.svg" },
  { name: "Cursor", logo: "/cursor-logo.svg" },
  { name: "Claude", logo: "/claudelogo.svg" },
  { name: "OpenCode", logo: "/opencode-icon.png" },
];

const accessRows = ["Can view", "Can comment", "Can post"];

/* ─── Feature mockup, the wireframe silhouette for each surface ─── */

export function FeatureMockup({
  mockup,
  className: mockupClassName,
}: {
  mockup: MockupVariant;
  className?: string;
}) {
  return (
    <>
      {mockup === "tools" ? (
        <div className={cn("flex flex-1 items-center justify-center", mockupClassName)}>
          <div className="grid w-full max-w-[176px] grid-cols-2 gap-2">
            {tools.map((tool) => (
              <div
                key={tool.name}
                className="flex aspect-square items-center justify-center rounded-[14px] bg-white transition-transform duration-200 ease-out hover:scale-105"
              >
                <img src={tool.logo} alt={tool.name} className="h-7 w-7 object-contain" />
              </div>
            ))}
          </div>
        </div>
      ) : mockup === "access" ? (
        <div className={cn("flex flex-col items-center justify-center gap-2", mockupClassName)}>
          {accessRows.map((access, index) => (
            <div
              key={access}
              className={cn(
                "flex max-w-full items-center justify-between gap-3 rounded-[10px] bg-white px-3 py-2.5 transition-[transform,box-shadow] duration-200 ease-out hover:scale-[1.04] hover:shadow-[0_2px_6px_rgba(24,32,24,0.05)]",
                index === 1 ? "w-full" : "w-[86%]",
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-[hsl(var(--stone))] text-[hsl(var(--stone-ink))]">
                  <UserRound size={14} strokeWidth={2} />
                </span>
                <span className="flex flex-col gap-1.5">
                  <span className="block h-2 w-16 rounded-full bg-[hsl(var(--stone-border))]" />
                  <span className="block h-2 w-20 rounded-full bg-[hsl(var(--stone-hover))]" />
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-brand/10 px-2 py-1 text-[10px] font-medium leading-none text-brand">
                {access}
              </span>
            </div>
          ))}
        </div>
      ) : mockup === "referrals" ? (
        <div className={cn("flex w-full items-stretch gap-4", mockupClassName)}>
          {/* Referral link */}
          <div className="flex w-[42%] flex-col justify-between rounded-[10px] bg-white p-4">
            <span className="flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-[7px] bg-brand/10 text-brand">
                <Link2 size={14} strokeWidth={1.75} />
              </span>
              <span className="h-2 w-12 rounded-full bg-[hsl(var(--stone-border))]" />
            </span>

            <span className="flex h-9 items-center gap-1 rounded-[6px] bg-[hsl(var(--stone))] p-1 pl-2">
              <span className="h-1.5 flex-1 rounded-full bg-[hsl(var(--stone-hover))]" />
              <span className="grid h-7 w-10 place-items-center rounded-[4px] bg-brand">
                <span className="h-1.5 w-4 rounded-full bg-white/90" />
              </span>
            </span>

            <span className="flex flex-col gap-1.5">
              <span className="block h-2 w-4/5 rounded-full bg-[hsl(var(--stone-border))]" />
              <span className="block h-1.5 w-3/5 rounded-full bg-[hsl(var(--stone-hover))]" />
            </span>
          </div>

          {/* Invited friends */}
          <div className="flex flex-1 flex-col justify-between rounded-[10px] bg-white p-4">
            <span className="flex items-center justify-between">
              <span className="h-1.5 w-14 rounded-full bg-[hsl(var(--stone-border))]" />
              <span className="flex h-4 items-center gap-1 rounded-full bg-brand/10 px-1.5">
                <span className="h-1 w-1 rounded-full bg-brand" />
                <span className="h-1 w-4 rounded-full bg-brand/30" />
              </span>
            </span>

            <div className="mt-3 flex flex-1 flex-col justify-center gap-2">
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className="group flex items-center rounded-[7px] px-1.5 py-1.5"
                >
                  <div className="flex w-full items-center gap-2.5 transition-transform duration-200 ease-out group-hover:translate-x-0.5 motion-reduce:transition-none">
                    <span
                      className={cn(
                        "grid h-6 w-6 shrink-0 place-items-center rounded-[6px]",
                        row === 0
                          ? "bg-brand text-white"
                          : "bg-[hsl(var(--stone))] text-[hsl(var(--stone-ink))]",
                      )}
                    >
                      <UserRound size={12} strokeWidth={2} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span className="block h-2 w-full rounded-full bg-[hsl(var(--stone-border))]" />
                      <span className="block h-1.5 w-2/3 rounded-full bg-[hsl(var(--stone-hover))]" />
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <span className="mt-3 flex items-center gap-2">
              <span className="h-1.5 w-8 rounded-full bg-[hsl(var(--stone-hover))]" />
              <span className="h-1.5 flex-1 rounded-full bg-[hsl(var(--stone))]" />
            </span>
          </div>
        </div>
      ) : mockup === "page" ? (
        <div className={cn("group flex w-auto max-w-full aspect-square flex-col items-center justify-center self-center rounded-[10px] bg-white px-8 py-5", mockupClassName)}>
          <span className="grid h-6 w-6 place-items-center rounded-[7px] bg-brand">
            <span className="h-1.5 w-1.5 rounded-[2px] bg-white" />
          </span>
          <span className="mt-4 block h-2.5 w-2/5 rounded-full bg-[hsl(var(--stone-border))]" />
          <span className="mt-1.5 block h-2.5 w-1/4 rounded-full bg-[hsl(var(--stone-hover))]" />
          <span className="mt-4 flex h-7 w-full items-center rounded-[6px] bg-[hsl(var(--stone))] px-2">
            <span className="h-1.5 w-10 rounded-full bg-[hsl(var(--stone-hover))]" />
          </span>
          <span className="mt-1.5 flex h-7 w-full items-center rounded-[6px] bg-[hsl(var(--stone))] px-2">
            <span className="h-1.5 w-16 rounded-full bg-[hsl(var(--stone-hover))]" />
          </span>
          <span className="mt-4 flex h-8 w-[56%] items-center justify-center rounded-[6px] bg-brand transition-[width] duration-300 ease-out group-hover:w-full">
            <span className="h-1.5 w-14 rounded-full bg-white/90" />
          </span>
        </div>
      ) : mockup === "changelog" ? (
        <div className={cn("flex w-full flex-col rounded-[10px] bg-white p-4", mockupClassName)}>
          <span className="flex items-center justify-between">
            <span className="h-2 w-16 rounded-full bg-[hsl(var(--stone-border))]" />
            <span className="flex h-5 items-center gap-1.5 rounded-full bg-brand/10 px-2">
              <span className="h-1 w-1 rounded-full bg-brand" />
              <span className="h-1.5 w-8 rounded-full bg-brand/30" />
            </span>
          </span>
          <div className="relative mt-3 flex flex-1 flex-col pl-4">
            <span
              aria-hidden="true"
              className="absolute bottom-3 left-[3px] top-3 w-px bg-[hsl(var(--stone-hover))]"
            />
            {[
              { dot: "bg-brand", meta: "w-6" },
              { dot: "bg-[hsl(var(--stone-border))]", meta: "w-4" },
              { dot: "bg-[hsl(var(--stone-border))]", meta: "w-5" },
            ].map((entry, index) => (
              <div
                key={index}
                className={cn(
                  "relative flex flex-1 flex-col justify-center gap-1.5 transition-transform duration-200 ease-out hover:translate-x-0.5",
                  index > 0 && "border-t border-[hsl(var(--stone-hover))]",
                )}
              >
                <span
                  className={cn(
                    "absolute -left-4 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full border-2 border-white",
                    entry.dot,
                  )}
                />
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-7 rounded-full bg-[hsl(var(--stone-hover))]" />
                  <span
                    className={cn(
                      "ml-auto h-1.5 rounded-full bg-[hsl(var(--stone-hover))]",
                      entry.meta,
                    )}
                  />
                </span>
                <span className="h-2 w-4/5 rounded-full bg-[hsl(var(--stone-border))]" />
                <span className="h-1.5 w-3/5 rounded-full bg-[hsl(var(--stone-hover))]" />
              </div>
            ))}
          </div>
        </div>
      ) : mockup === "list" ? (
        <div className={cn("flex w-full flex-col gap-2", mockupClassName)}>
          {[0, 1, 2, 3].map((row) => (
            <div
              key={row}
              className="flex flex-1 items-center gap-2.5 rounded-[8px] bg-white px-3 py-2 transition-transform duration-200 ease-out hover:translate-x-0.5"
            >
              <span className="h-6 w-6 shrink-0 rounded-full bg-[hsl(var(--stone-hover))]" />
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-10 rounded-full bg-[hsl(var(--stone-border))]" />
                  <span className="h-1.5 w-6 rounded-full bg-[hsl(var(--stone-hover))]" />
                  {row === 0 && <span className="h-1.5 w-5 rounded-full bg-brand/25" />}
                </span>
                <span
                  className={cn(
                    "block h-2 rounded-full bg-[hsl(var(--stone-border))]",
                    row === 1 ? "w-3/4" : "w-11/12",
                  )}
                />
                <span className="block h-1.5 w-2/3 rounded-full bg-[hsl(var(--stone-hover))]" />
              </span>
              <span
                className={cn(
                  "flex h-6 shrink-0 items-stretch overflow-hidden rounded-full border",
                  row === 0
                    ? "border-transparent bg-brand/[0.06]"
                    : "border-[hsl(var(--stone-hover))]",
                )}
              >
                <span
                  className={cn(
                    "flex items-center gap-1 border-r pl-1.5 pr-1",
                    row === 0
                      ? "border-transparent text-brand"
                      : "border-[hsl(var(--stone-hover))] text-[hsl(var(--stone-ink))]",
                  )}
                >
                  <ChevronUp size={9} strokeWidth={2.5} />
                  <span
                    className={cn(
                      "h-1 w-2.5 rounded-full",
                      row === 0 ? "bg-brand/30" : "bg-[hsl(var(--stone-border))]",
                    )}
                  />
                </span>
                <span className="flex items-center gap-1 px-1.5">
                  <span
                    className={cn(
                      "h-2 w-2 rounded-[2px] border",
                      row === 0
                        ? "border-brand"
                        : "border-[hsl(var(--stone-border))]",
                    )}
                  />
                  <span
                    className={cn(
                      "h-1 w-2 rounded-full",
                      row === 0
                        ? "bg-brand/30"
                        : "bg-[hsl(var(--stone-hover))]",
                    )}
                  />
                </span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className={cn("grid w-full grid-cols-3 gap-2", mockupClassName)}>
          {[
            { dot: "bg-warning", tag: "bg-warning/15" },
            { dot: "bg-brand", tag: "bg-brand/15" },
            { dot: "bg-success", tag: "bg-success/15" },
          ].map((column, columnIndex) => (
            <div
              key={columnIndex}
              className="flex flex-col gap-2 rounded-[8px] bg-white p-2"
            >
              <span className="flex items-center gap-1.5">
                <span className={cn("h-1.5 w-1.5 rounded-full", column.dot)} />
                <span className="h-1.5 flex-1 rounded-full bg-[hsl(var(--stone-border))]" />
                <span className="h-3 w-3 rounded-full bg-[hsl(var(--stone))]" />
              </span>
              {[0, 1].map((card) => (
                <span
                  key={card}
                  className="flex flex-1 flex-col justify-between gap-2 rounded-[6px] bg-[hsl(var(--stone))] p-2 transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:scale-[1.02] hover:shadow-[0_2px_6px_rgba(24,32,24,0.05)]"
                >
                  <span className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "h-2 w-5 rounded-full",
                        card === 0 ? column.tag : "bg-[hsl(var(--stone-hover))]",
                      )}
                    />
                    <span className="h-1 w-1 rounded-full bg-[hsl(var(--stone-hover))]" />
                  </span>
                  <span className="h-2 w-full rounded-full bg-[hsl(var(--stone-border))]" />
                  <span className="h-1.5 w-2/3 rounded-full bg-[hsl(var(--stone-hover))]" />
                  <span className="flex items-center justify-between pt-0.5">
                    <span className="flex items-center">
                      <span className="h-4 w-4 rounded-[5px] bg-white ring-2 ring-[hsl(var(--stone))]" />
                      <span className="-ml-1 h-4 w-4 rounded-[5px] bg-[hsl(var(--stone-hover))] ring-2 ring-[hsl(var(--stone))]" />
                    </span>
                    <span className="h-1 w-5 rounded-full bg-[hsl(var(--stone-hover))]" />
                  </span>
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/* ─── Feature block, its mockup above a short title ─── */

export function FeatureBlock({
  feature,
  mockupClassName,
  className,
}: {
  feature: (typeof WORKSPACE_FEATURES)[number];
  mockupClassName?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative flex h-full flex-col", className)}>
      <FeatureMockup mockup={feature.mockup} className={mockupClassName} />
      <h3 className="mt-auto pt-5 text-[15px] font-medium leading-snug tracking-[-0.01em] text-foreground md:pt-6 md:text-[16px]">
        {feature.title}
      </h3>
    </div>
  );
}

/* ─── The bento grid, one card per surface ─── */

export function WorkspaceBento() {
  return (
    <div className="mt-10 grid gap-4 md:mt-12 md:grid-cols-3">
      {/* Top: one wide feature + one single */}
      <div className="relative overflow-hidden rounded-[10px] bg-[hsl(var(--auth-panel-bg))] p-5 md:col-span-2 md:p-6">
        <BlockWave preset="page" fullBleed />
        <FeatureBlock feature={WORKSPACE_FEATURES[0]} mockupClassName="h-[280px]" />
      </div>
      <div className="relative overflow-hidden rounded-[10px] bg-[hsl(var(--auth-panel-bg))] p-5 md:p-6">
        <BlockWave preset="changelog" fullBleed />
        <FeatureBlock feature={WORKSPACE_FEATURES[1]} mockupClassName="h-[280px]" />
      </div>

      {/* Middle: three singles, same height */}
      {WORKSPACE_FEATURES.slice(2, 5).map((feature) => (
        <div
          key={feature.title}
          className="relative overflow-hidden rounded-[10px] bg-[hsl(var(--auth-panel-bg))] p-5 md:p-6"
        >
          <BlockWave preset={feature.mockup} fullBleed />
          <FeatureBlock feature={feature} mockupClassName="h-[280px]" />
        </div>
      ))}

      {/* Bottom: one single + one wide feature */}
      <div className="relative overflow-hidden rounded-[10px] bg-[hsl(var(--auth-panel-bg))] p-5 md:p-6">
        <BlockWave preset="access" fullBleed />
        <FeatureBlock feature={WORKSPACE_FEATURES[5]} mockupClassName="h-[280px]" />
      </div>
      <div className="relative overflow-hidden rounded-[10px] bg-[hsl(var(--auth-panel-bg))] p-5 md:col-span-2 md:p-6">
        <BlockWave preset="referrals" fullBleed />
        <FeatureBlock feature={WORKSPACE_FEATURES[6]} mockupClassName="h-[280px]" />
      </div>
    </div>
  );
}

/* ─── Closing CTA, the title with the block wave running under it ─── */

export function LaunchCta({
  offset = 0,
  children,
}: {
  offset?: number;
  children?: ReactNode;
}) {
  return (
    <section className="border-t border-[hsl(var(--card-divider))] px-6 pb-16 pt-14 md:px-10 md:pb-24 md:pt-20">
      <Reveal>
        <div>
          <div className="mx-auto flex max-w-[720px] flex-col items-center text-center">
            <h2 className="text-balance font-display text-[28px] font-normal leading-[1.15] tracking-[-0.015em] text-foreground sm:text-[34px] md:text-[40px]">
              Launch. Listen. Ship.
            </h2>
            {children ? (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                {children}
              </div>
            ) : null}
          </div>

          <div
            aria-hidden="true"
            className="relative mx-auto mt-8 h-20 w-full overflow-hidden md:mt-10 md:h-24"
          >
            <BlockWave
              preset="page"
              rows={3}
              waveShape="sine"
              offset={offset}
              bottomInset={0}
              fullBleed
            />
          </div>
        </div>
      </Reveal>
    </section>
  );
}

/* ─── Page ─── */

export default function Landing() {
  const { signupHref } = useAuthLinks();
  const { data: user } = useUser();
  const ctaHref = user ? "/workspaces/home" : signupHref;
  const ctaLabel = user ? "My account" : "Get started";

  /* Support /#features and /#waitlist navigation from the header on other pages. */
  useEffect(() => {
    const scrollToHash = () => {
      const hash = window.location.hash.slice(1);
      if (hash !== "features" && hash !== "waitlist") return;
      const el = document.getElementById(hash);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    const initial = setTimeout(scrollToHash, 60);
    window.addEventListener("hashchange", scrollToHash);
    return () => {
      clearTimeout(initial);
      window.removeEventListener("hashchange", scrollToHash);
    };
  }, []);

  return (
    <Layout
      fullWidth
      contentWidth="max-w-6xl"
      headerDividerAfterId="workspace-divider"
    >
      {/* ── Hero: left masthead, then the live app in a full-width frame ── */}
      <div id="waitlist" className="w-full scroll-mt-[80px] pt-12 md:pt-16">
        <div className="mx-auto w-full max-w-6xl px-6 md:px-10">
          <div className="max-w-[720px]">
            <Reveal>
              <Link
                href="/2.0"
                className="group inline-flex items-center gap-2 rounded-full bg-[hsl(var(--stone))] py-0.5 pl-0.5 pr-2.5 text-[11.5px] font-medium text-foreground no-underline transition-colors hover:bg-[hsl(var(--stone-hover))]"
              >
                <span className="flex items-center gap-1 rounded-full bg-[hsl(var(--card-fill))] px-1.5 py-1 text-[10px] font-semibold text-brand">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand/60 motion-reduce:animate-none" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-brand" />
                  </span>
                  New
                </span>
                <span>Rocko 2.0 is live</span>
                <ArrowRight className="h-3 w-3 text-fg-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-foreground" />
              </Link>
            </Reveal>

            <Reveal delay={0.05}>
              <h1 className="mt-4 max-w-[720px] text-balance font-sans text-[30px] font-medium leading-[1.1] tracking-[-0.025em] text-foreground sm:text-[36px] md:text-[44px]">
                Collect your first users.
                <br />
                Let their feedback shape what ships.
              </h1>
            </Reveal>

            <Reveal delay={0.1}>
              <p className="mt-5 max-w-[540px] text-[14.5px] font-normal leading-[1.7] text-fg-muted text-pretty md:text-[15.5px]">
                Rocko is the launch and feedback layer for developer products. Collect your
                first members with a waitlist, let them shape what you build with feedback,
                and tell them when it ships.
              </p>
            </Reveal>
          </div>
        </div>

        {/* Demo, framed at the same width as the content column. */}
        <div className="mx-auto mt-14 w-full max-w-6xl px-6 md:mt-16 md:px-10">
          <Reveal delay={0.05}>
            <div>
              <DemoFrame />
            </div>
          </Reveal>
        </div>
      </div>

      {/* Full-bleed hairline under the demo, then the framed section column. */}
      <div
        id="workspace-divider"
        className="mt-16 w-full border-t border-[hsl(var(--card-divider))] md:mt-20"
      />

      {/* ── Sections ── */}
      <div className="mx-auto w-full max-w-6xl border-x border-[hsl(var(--card-divider))]">
        {/* ── [01] Everything in one workspace, the filled bento grid ── */}
        <section
          id="features"
          className="scroll-mt-[80px] px-6 py-14 md:px-10 md:py-20"
        >
          <Reveal>
            <SectionIntro title="Everything in one workspace">
              No add-ons and no second tool. Every surface shares the same members and brand.
            </SectionIntro>
          </Reveal>

          <WorkspaceBento />
        </section>

        {/* ── [02] Collect and Live, one workspace on a two-position switch ── */}
        <CollectLiveSection />

        {/* ── [03] Announcements, a full-bleed row that breaks the frame ── */}
        <section className="relative isolate mx-[calc(50%_-_50vw)] bg-background">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 -inset-x-0.5 -z-10 bg-background"
          />
          <div
            aria-hidden="true"
            className="border-t border-[hsl(var(--card-divider))]"
          />
          <Reveal>
            <div className="px-[max(0px,calc((100vw_-_72rem)/2))] pt-14 md:pt-20">
              <div className="flex flex-wrap items-end justify-between gap-4 px-6 md:px-10">
                <SectionIntro title="Announcements">
                  What we shipped lately, straight from the workspace.
                </SectionIntro>
                <Link
                  href="/announcements"
                  className="inline-flex items-center gap-1.5 pb-1 text-[13px] font-medium text-foreground underline-offset-4 hover:underline"
                >
                  All announcements
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </Reveal>

          <div className="relative mt-10 md:mt-12">
            <div className="no-scrollbar flex gap-4 overflow-x-auto overscroll-x-contain pb-1 pl-[max(24px,calc((100vw_-_72rem)/2+2.5rem))] pr-6">
              {ANNOUNCEMENTS.map((announcement, index) => (
                <Reveal
                  key={announcement.title}
                  delay={index * 0.04}
                  className="w-[280px] shrink-0 sm:w-[320px] lg:w-[340px]"
                >
                  <AnnouncementCard announcement={announcement} variant={index % 3} />
                </Reveal>
              ))}
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-[max(24px,calc((100vw_-_72rem)/2+2.5rem))] bg-gradient-to-r from-background to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-background to-transparent md:w-16"
            />
          </div>

          <div
            aria-hidden="true"
            className="mt-14 border-t border-[hsl(var(--card-divider))] md:mt-20"
          />
        </section>

        {/* ── [04] Why Rocko, the duct-tape stack and the one-loop alternative ── */}
        <section className="px-6 py-14 md:px-10 md:py-20">
          <Reveal>
            <WhyRocko />
          </Reveal>
        </section>

        {/* ── [05] How it works, three borderless steps ── */}
        <section className="border-t border-[hsl(var(--card-divider))] px-6 py-14 md:px-10 md:py-20">
          <Reveal>
            <SectionIntro title="How it works">
              Rocko follows the product from the first signup to the release that ships.
            </SectionIntro>
          </Reveal>

          <div className="mt-10 grid gap-4 md:mt-12 md:grid-cols-3">
            {steps.map((step, index) => (
              <Reveal key={step.title} delay={index * 0.04} className="h-full">
                <div className="flex h-full flex-col rounded-[10px] bg-[hsl(var(--auth-panel-bg))] p-6 md:p-7">
                  <span className="text-[32px] font-semibold leading-none tracking-tight text-[hsl(var(--stone-border))]">
                    0{index + 1}
                  </span>
                  <h3 className="mt-8 text-[16px] font-medium tracking-[-0.01em] text-foreground">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-[13.5px] leading-[1.65] text-fg-muted">{step.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ── [06] FAQ, the shared FAQ block ── */}
        <div className="border-t border-[hsl(var(--card-divider))] px-6 py-14 md:px-10 md:py-20">
          <FaqSection
            label=""
            title="Frequently asked questions"
            subtitle="Everything you need to know before you launch."
            items={faqs}
          />
        </div>

        {/* ── [07] CTA, the title with the block wave running under it ── */}
        <LaunchCta>
          <Link href={ctaHref}>
            <Button design="pill" size="md">
              {ctaLabel}
            </Button>
          </Link>
          <Link href="/pricing">
            <Button design="pill-secondary" size="md">
              See pricing
            </Button>
          </Link>
        </LaunchCta>
      </div>

      {/* Frame close, hairlines run out from the bottom of each column edge. */}
      <div aria-hidden="true" className="relative h-px w-full">
        <span
          className="absolute left-0 top-0 h-px bg-[hsl(var(--card-divider))]"
          style={{ right: "calc(50% + 36rem)" }}
        />
        <span
          className="absolute right-0 top-0 h-px bg-[hsl(var(--card-divider))]"
          style={{ left: "calc(50% + 36rem)" }}
        />
      </div>
    </Layout>
  );
}
