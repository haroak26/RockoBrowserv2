import { useState } from "react";
import { ArrowUpRight, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  WaitlistConfig,
  WaitlistSection,
  WaitlistSectionItem,
} from "@shared/waitlist";
import { contrastTextFor } from "@shared/waitlist";
import { fillTextTokens, wlCardStyle, wlHeadingStyle, wlSubheadingStyle, BuiltWithRocko } from "./shared";

/**
 * Section renderers. One shared set of modern blocks, aligned per template:
 * left-aligned pages get the marketing site's split headers, centred pages get
 * the centred column. Headers use the marketing index + label + title pattern.
 */

export type SectionsProps = {
  sections: WaitlistSection[];
  config: WaitlistConfig;
  count: number;
  hideBranding?: boolean;
};

type Align = "center" | "left";

function visibleSections(sections: WaitlistSection[]): WaitlistSection[] {
  return sections.filter((section) => {
    if (section.heading.trim() || section.body.trim()) return true;
    if (section.attribution.trim() || section.role.trim()) return true;
    return section.items.some((item) => item.title.trim() || item.body.trim());
  });
}

function useFilled(config: WaitlistConfig, count: number) {
  return (text: string) => fillTextTokens(text, config, count);
}

function sectionItems(section: WaitlistSection): WaitlistSectionItem[] {
  return section.items.filter((item) => item.title.trim() || item.body.trim());
}

function attributionOf(section: WaitlistSection, fill: (text: string) => string): string {
  return [fill(section.attribution), fill(section.role)].filter(Boolean).join(", ");
}

function indexLabel(index: number): string {
  return String(index + 1).padStart(2, "0");
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

function SectionHead({
  title,
  align,
  target,
  color,
}: {
  title: string;
  align: Align;
  target?: string;
  color?: string;
}) {
  const centered = align === "center";
  return (
    <div className={cn(centered && "mx-auto max-w-2xl text-center")}>
      {title && (
        <h2
          data-wl-color={target}
          className="text-[22px] leading-[1.2] tracking-[-0.015em] text-balance sm:text-[26px] md:text-[30px]"
          style={color ? { ...wlHeadingStyle, color } : wlHeadingStyle}
        >
          {title}
        </h2>
      )}
    </div>
  );
}

/** Landing-style accordion: chevron rotates, one question open at a time. */
function FaqList({
  items,
  fill,
  className,
  target,
  color,
}: {
  items: WaitlistSectionItem[];
  fill: (text: string) => string;
  className?: string;
  target: (part: string) => string;
  color: (part: string, fallback: string) => string | undefined;
}) {
  const [open, setOpen] = useState<number | null>(null);

  return (
    <div className={className}>
      {items.map((item, itemIndex) => {
        const isOpen = open === itemIndex;
        return (
          <div
            key={itemIndex}
            data-wl-color={target("divider")}
            className="border-t first:border-t-0"
            style={{ borderColor: color("divider", "var(--wl-hairline)") }}
          >
            <button
              type="button"
              onClick={() => setOpen(isOpen ? null : itemIndex)}
              aria-expanded={isOpen}
              className="group flex w-full items-center justify-between gap-4 py-3.5 text-left md:py-4"
            >
              <span
                data-wl-color={target("question")}
                className="text-[15px] font-medium tracking-[-0.01em] transition-colors group-hover:text-[color:var(--wl-accent)] md:text-[15.5px]"
                style={{ ...wlSubheadingStyle, color: color("question", "var(--wl-fg)") }}
              >
                {fill(item.title)}
              </span>
              {isOpen ? (
                <Minus
                  size={16}
                  strokeWidth={1.75}
                  className="h-4 w-4 shrink-0"
                  style={{ color: "var(--wl-muted)" }}
                />
              ) : (
                <Plus
                  size={16}
                  strokeWidth={1.75}
                  className="h-4 w-4 shrink-0"
                  style={{ color: "var(--wl-muted)" }}
                />
              )}
            </button>
            <div
              className={cn(
                "grid transition-all duration-200 ease-out",
                isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
              )}
            >
              <div className="overflow-hidden">
                <p
                  data-wl-color={target("answer")}
                  className="max-w-[640px] pb-4 pr-8 text-[14px] leading-[1.7]"
                  style={{ color: color("answer", "var(--wl-muted)") }}
                >
                  {fill(item.body)}
                </p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function sectionColor(
  config: WaitlistConfig,
  section: WaitlistSection,
  part: string,
  fallback?: string,
): string | undefined {
  return config.brand.colors?.[`section:${section.id}:${part}`] ?? fallback;
}

function sectionTarget(section: WaitlistSection, part: string): string {
  return `section:${section.id}:${part}`;
}

function SectionStack({ sections, config, count, align, hideBranding }: SectionsProps & { align: Align }) {
  const list = visibleSections(sections);
  const fill = useFilled(config, count);
  const centered = align === "center";
  const heroBackground =
    config.brand.background && /^#[0-9a-f]{6}$/i.test(config.brand.background)
      ? config.brand.background
      : config.brand.accent;
  const heroForeground = contrastTextFor(heroBackground);
  const heroMuted = heroForeground === "#ffffff" ? "rgba(255,255,255,0.72)" : "rgba(0,0,0,0.6)";
  if (list.length === 0) return null;

  return (
    <>
      {list.map((section) => {
        const heading = fill(section.heading);
        const items = sectionItems(section);
        const attribution = attributionOf(section, fill);
        const target = (part: string) => sectionTarget(section, part);
        const color = (part: string, fallback?: string) =>
          sectionColor(config, section, part, fallback);

        if (section.type === "text") {
          return (
            <section
              key={section.id}
              className={cn(centered && "mx-auto w-full max-w-3xl text-center")}
            >
              <SectionHead
                title={heading}
                align={align}
                target={target("heading")}
                color={color("heading")}
              />
              {section.body.trim() && (
                <p
                  data-wl-color={target("body")}
                  className="mt-4 text-[15px] leading-[1.75] text-pretty md:text-[16px]"
                  style={{ color: color("body", "var(--wl-muted)") }}
                >
                  {fill(section.body)}
                </p>
              )}
            </section>
          );
        }

        if (section.type === "features") {
          return (
            <section
              key={section.id}

            >
              <SectionHead
                title={heading}
                align={align}
                target={target("heading")}
                color={color("heading")}
              />
              <div
                data-wl-color={target("divider")}
                className="mt-8 border-t md:mt-10"
                style={{ borderColor: color("divider", "var(--wl-border)") }}
              >
                {items.map((item, itemIndex) => (
                  <div
                    key={itemIndex}
                    data-wl-color={target("divider")}
                    className="group grid gap-1.5 border-b py-6 md:grid-cols-[56px_minmax(0,1fr)_minmax(0,1.5fr)] md:items-baseline md:gap-8 md:py-7"
                    style={{ borderColor: color("divider", "var(--wl-border)") }}
                  >
                    <span
                      data-wl-color={target("index")}
                      className="font-mono text-[12px]"
                      style={{ color: color("index", "var(--wl-faint)") }}
                    >
                      {indexLabel(itemIndex)}
                    </span>
                    <h3
                      data-wl-color={target("itemTitle")}
                      className="text-[16px] tracking-[-0.01em] transition-colors group-hover:text-[color:var(--wl-accent)] md:text-[17px]"
                      style={{ ...wlSubheadingStyle, color: color("itemTitle", "var(--wl-fg)") }}
                    >
                      {fill(item.title)}
                    </h3>
                    <p
                      data-wl-color={target("itemBody")}
                      className="text-[14px] leading-[1.7] md:text-[14.5px]"
                      style={{ color: color("itemBody", "var(--wl-muted)") }}
                    >
                      {fill(item.body)}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          );
        }

        if (section.type === "steps") {
          return (
            <section
              key={section.id}

            >
              <SectionHead
                title={heading}
                align={align}
                target={target("heading")}
                color={color("heading")}
              />
              <div className="mt-5 grid gap-8 md:mt-6 md:grid-cols-3 md:gap-10">
                {items.map((item, itemIndex) => (
                  <div
                    key={itemIndex}
                    data-wl-color={target("divider")}
                    className="border-t pt-5 md:pt-6"
                    style={{ borderColor: color("divider", "var(--wl-border)") }}
                  >
                    <span
                      data-wl-color={target("index")}
                      className="block text-[24px] leading-none tracking-[-0.02em] tabular-nums md:text-[28px]"
                      style={{ ...wlHeadingStyle, color: color("index", "var(--wl-accent-strong)") }}
                    >
                      {indexLabel(itemIndex)}
                    </span>
                    <h3
                      data-wl-color={target("itemTitle")}
                      className="mt-4 text-[16px] tracking-[-0.01em] md:text-[17px]"
                      style={{ ...wlSubheadingStyle, color: color("itemTitle", "var(--wl-fg)") }}
                    >
                      {fill(item.title)}
                    </h3>
                    <p
                      data-wl-color={target("itemBody")}
                      className="mt-1.5 text-[14px] leading-[1.7] md:text-[14.5px]"
                      style={{ color: color("itemBody", "var(--wl-muted)") }}
                    >
                      {fill(item.body)}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          );
        }

        if (section.type === "stats") {
          return (
            <section
              key={section.id}

            >
              <SectionHead
                title={heading}
                align={align}
                target={target("heading")}
                color={color("heading")}
              />
              <div className="mt-8 grid gap-8 md:mt-10 md:grid-cols-3 md:gap-10">
                {items.map((item, itemIndex) => (
                  <div
                    key={itemIndex}
                    data-wl-color={target("divider")}
                    className="border-t pt-5 md:pt-6"
                    style={{ borderColor: color("divider", "var(--wl-border)") }}
                  >
                    {item.title.trim() && (
                      <span
                        data-wl-color={target("statValue")}
                        className="block text-[34px] leading-none tracking-[-0.02em] tabular-nums md:text-[42px]"
                        style={{ ...wlHeadingStyle, color: color("statValue", "var(--wl-fg)") }}
                      >
                        {fill(item.title)}
                      </span>
                    )}
                    {item.body.trim() && (
                      <span
                        data-wl-color={target("statLabel")}
                        className="mt-3 block text-[13.5px]"
                        style={{ color: color("statLabel", "var(--wl-muted)") }}
                      >
                        {fill(item.body)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          );
        }

        if (section.type === "testimonials") {
          return (
            <section
              key={section.id}

            >
              <SectionHead
                title={heading}
                align={align}
                target={target("heading")}
                color={color("heading")}
              />
              <div className="mt-8 grid gap-4 md:mt-10 md:grid-cols-2 lg:grid-cols-3">
                {items.map((item, itemIndex) => (
                  <figure
                    key={itemIndex}
                    className="flex h-full flex-col justify-between p-6 md:p-7"
                    style={{
                      ...wlCardStyle,
                      background: "var(--wl-surface-subtle)",
                    }}
                  >
                    <blockquote
                      data-wl-color={target("quoteText")}
                      className="text-[15px] leading-[1.65] tracking-[-0.01em] text-pretty"
                      style={{
                        fontFamily: "var(--wl-font)",
                        fontWeight: 500,
                        color: color("quoteText", "var(--wl-fg)"),
                      }}
                    >
                      {`\u201C${fill(item.body)}\u201D`}
                    </blockquote>
                    <figcaption className="mt-6 flex items-center gap-2.5">
                      <span
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-semibold"
                        style={{ background: "var(--wl-accent-soft)", color: "var(--wl-accent-strong)" }}
                      >
                        {initialsOf(fill(item.title))}
                      </span>
                      <span className="min-w-0">
                        <span
                          data-wl-color={target("name")}
                          className="block truncate text-[13px] font-medium"
                          style={{ color: color("name", "var(--wl-fg)") }}
                        >
                          {fill(item.title)}
                        </span>
                        {item.role?.trim() && (
                          <span
                            data-wl-color={target("role")}
                            className="block truncate text-[12px]"
                            style={{ color: color("role", "var(--wl-muted)") }}
                          >
                            {fill(item.role)}
                          </span>
                        )}
                      </span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          );
        }

        if (section.type === "faq") {
          if (centered) {
            return (
              <section
                key={section.id}
                className="mx-auto w-full max-w-3xl"
              >
                <SectionHead
                title={heading}
                align={align}
                target={target("heading")}
                color={color("heading")}
              />
                <FaqList
                  items={items}
                  fill={fill}
                  className="mt-8"
                  target={target}
                  color={color}
                />
              </section>
            );
          }
          return (
            <section
              key={section.id}
              className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16"
            >
              <SectionHead
                title={heading}
                align={align}
                target={target("heading")}
                color={color("heading")}
              />
              <FaqList items={items} fill={fill} target={target} color={color} />
            </section>
          );
        }

        if (section.type === "image") {
          const imageUrl = section.imageUrl?.trim() ?? "";
          return (
            <section
              key={section.id}
              className="grid items-center gap-8 lg:grid-cols-2 lg:gap-16"
            >
              <div className={cn(centered && "text-center")}>
                <SectionHead
                title={heading}
                align={align}
                target={target("heading")}
                color={color("heading")}
              />
                {section.body.trim() && (
                  <p
                    className={cn(
                      "mt-4 text-[15px] leading-[1.75] text-pretty md:text-[16px]",
                      centered && "mx-auto max-w-[560px]",
                    )}
                    data-wl-color={target("body")}
                    style={{ color: color("body", "var(--wl-muted)") }}
                  >
                    {fill(section.body)}
                  </p>
                )}
              </div>
              <div
                className="overflow-hidden border"
                style={{
                  ...wlCardStyle,
                  borderColor: "var(--wl-border)",
                  background: "var(--wl-surface)",
                  boxShadow: "var(--wl-shadow-lift)",
                }}
              >
                {imageUrl ? (
                  <img
                    src={imageUrl}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover"
                    style={{ aspectRatio: "4 / 3" }}
                  />
                ) : (
                  <div
                    className="flex items-center justify-center"
                    style={{ aspectRatio: "4 / 3", background: "var(--wl-surface-subtle)" }}
                  >
                    <span
                      className="h-10 w-10 rounded-full"
                      style={{ background: "var(--wl-accent-soft)" }}
                    />
                  </div>
                )}
              </div>
            </section>
          );
        }

        if (section.type === "cta") {
          return (
            <section
              key={section.id}
              className="px-6 py-12 text-center md:px-10 md:py-16"
              style={{ ...wlCardStyle, background: "var(--wl-hero-bg)", color: heroForeground }}
            >
              {heading && (
                <h2
                  data-wl-color={target("heading")}
                  className="text-[22px] leading-[1.2] tracking-[-0.015em] text-balance sm:text-[26px] md:text-[30px]"
                  style={{ ...wlHeadingStyle, color: color("heading", heroForeground) }}
                >
                  {heading}
                </h2>
              )}
              {section.body.trim() && (
                <p
                  data-wl-color={target("body")}
                  className="mx-auto mt-4 max-w-[480px] text-[14.5px] leading-[1.7]"
                  style={{ color: color("body", heroMuted) }}
                >
                  {fill(section.body)}
                </p>
              )}
              <a
                href="#wl-form"
                className="mt-7 inline-flex h-10 items-center justify-center gap-2 px-4 text-[14px] font-medium no-underline transition-opacity hover:opacity-90"
                style={{
                  background: heroForeground,
                  color: heroBackground,
                  borderRadius: "var(--wl-radius-control)",
                }}
              >
                {fill(config.content.ctaLabel)}
                <ArrowUpRight size={15} strokeWidth={1.75} />
              </a>
            </section>
          );
        }

        if (section.type === "footer") {
          return (
            <footer
              key={section.id}
              data-wl-color={target("divider")}
              className="border-t"
              style={{ borderColor: color("divider", "var(--wl-hairline)") }}
            >
              <div className="flex flex-col items-center gap-4 py-9 text-center">
                <nav className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
                  {items.map((link, linkIndex) => {
                    const url = link.body.trim();
                    const external = /^https?:\/\//i.test(url);
                    return (
                      <a
                        key={linkIndex}
                        href={url || "#wl-form"}
                        target={external ? "_blank" : undefined}
                        rel={external ? "noopener noreferrer" : undefined}
                        data-wl-color={target("link")}
                        className="text-[13px] font-[550] transition-colors hover:text-[color:var(--wl-accent)]"
                        style={{ color: color("link", "var(--wl-fg)") }}
                      >
                        {fill(link.title)}
                      </a>
                    );
                  })}
                </nav>
                <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
                  <span
                    data-wl-color={target("copyright")}
                    className="text-[13px]"
                    style={{ color: color("copyright", "var(--wl-faint)") }}
                  >
                    {heading || `© ${new Date().getFullYear()} ${config.brand.name || "Your product"}`}
                  </span>
                  {!hideBranding && (
                    <BuiltWithRocko
                      tone={config.brand.theme === "dark" ? "light" : "default"}
                    />
                  )}
                </div>
              </div>
            </footer>
          );
        }

        if (section.type === "quote") {
          return (
            <section
            key={section.id}
            className="mx-auto w-full max-w-3xl text-center"
          >
              <span
                aria-hidden="true"
                data-wl-color={target("quoteMark")}
                className="block text-[40px] leading-none"
                style={{ fontFamily: "var(--wl-font)", color: color("quoteMark", "var(--wl-accent)") }}
              >
                &ldquo;
              </span>
              <blockquote
                data-wl-color={target("quoteText")}
                className="mx-auto mt-1 max-w-[620px] text-pretty text-[17px] leading-[1.6] tracking-[-0.01em] md:text-[20px]"
                style={{
                  fontFamily: "var(--wl-font)",
                  fontWeight: 500,
                  color: color("quoteText", "var(--wl-fg)"),
                }}
              >
                {fill(section.body)}
              </blockquote>
              {attribution && (
                <p
                  data-wl-color={target("quoteAuthor")}
                  className="mt-4 text-[13px] font-medium"
                  style={{ color: color("quoteAuthor", "var(--wl-muted)") }}
                >
                  &mdash; {attribution}
                </p>
              )}
            </section>
          );
        }

        return (
          <section
            key={section.id}
            className="mx-auto w-full max-w-3xl text-center"
          >
            <p
              data-wl-color={target("quoteText")}
              className="text-[16px] leading-[1.6] tracking-[-0.01em] md:text-[17px]"
              style={{
                fontFamily: "var(--wl-font)",
                fontWeight: 500,
                color: color("quoteText", "var(--wl-fg)"),
              }}
            >
              {`\u201C${fill(section.body)}\u201D`}
            </p>
            {attribution && (
              <p
                data-wl-color={target("quoteAuthor")}
                className="mt-4 text-[13px] font-medium"
                style={{ color: color("quoteAuthor", "var(--wl-muted)") }}
              >
                &mdash; {attribution}
              </p>
            )}
          </section>
        );
      })}
    </>
  );
}

export function ClassicSections(props: SectionsProps) {
  return <SectionStack {...props} align={props.config.brand.align} />;
}

export function LaunchSections(props: SectionsProps) {
  return <SectionStack {...props} align={props.config.brand.align} />;
}
