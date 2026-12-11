import { parseFactFileMarkdown } from "@shared/rocko-v75";
import { MarkdownText } from "../MarkdownText";
import type { ChatSource } from "../chat-data";

export function DossierView({
  text,
  sources,
  allowedImageUrls,
  streaming = false,
}: {
  text: string;
  sources: ChatSource[];
  allowedImageUrls: string[];
  streaming?: boolean;
}) {
  const parsed = parseFactFileMarkdown(text);
  if (!parsed || !parsed.title) {
    return <MarkdownText text={text} allowedImageUrls={allowedImageUrls} sources={sources} />;
  }
  const hero = parsed.heroImage;
  return (
    <article className="overflow-hidden">
      {hero ? (
        <figure className="mb-5 overflow-hidden rounded-[16px] bg-[var(--rocko-soft)] ring-1 ring-[color-mix(in_srgb,var(--rocko-fg)_5%,transparent)]">
          <img
            src={hero}
            alt={parsed.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="aspect-[16/9] w-full object-cover"
          />
        </figure>
      ) : null}
      <h1 className="text-[30px] font-semibold leading-[1.15] tracking-[-0.025em] text-[var(--rocko-fg)] md:text-[34px]">
        {parsed.title}
      </h1>
      {parsed.subtitle ? (
        <p className="mt-2 text-[15.5px] leading-[1.6] text-[var(--rocko-mid)]">
          {parsed.subtitle}
        </p>
      ) : null}
      {parsed.facts.length > 0 ? (
        <dl className="mt-5 grid overflow-hidden rounded-[14px] border border-[var(--rocko-border)] sm:grid-cols-2">
          {parsed.facts.map((fact, index) => (
            <div
              key={`${fact.label}-${index}`}
              className="flex items-start justify-between gap-4 border-b border-[var(--rocko-border)] px-4 py-2.5 last:border-b-0 sm:[&:nth-last-child(2)]:border-b-0"
            >
              <dt className="text-[12.5px] font-medium uppercase tracking-[0.04em] text-[var(--rocko-muted)]">
                {fact.label}
              </dt>
              <dd className="min-w-0 text-right text-[13.5px] leading-[1.45] text-[var(--rocko-fg)]">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {parsed.sections.length > 0 ? (
        <div className="mt-6 space-y-4">
          {parsed.sections.map((section) => (
            <section key={section.title}>
              <h2 className="mb-1.5 text-[17px] font-semibold leading-[1.35] tracking-[-0.01em] text-[var(--rocko-fg)]">
                {section.title}
              </h2>
              <MarkdownText
                text={section.body}
                allowedImageUrls={allowedImageUrls}
                sources={sources}
                className="[&_h2]:hidden"
              />
            </section>
          ))}
        </div>
      ) : (
        <div className="mt-4">
          <MarkdownText
            text={parsed.bodyMarkdown}
            allowedImageUrls={allowedImageUrls}
            sources={sources}
          />
        </div>
      )}
      {parsed.updated ? (
        <p className="mt-5 text-[11.5px] uppercase tracking-[0.08em] text-[var(--rocko-muted)]">
          Last updated {parsed.updated}
        </p>
      ) : streaming ? (
        <span className="marco-stream-caret mt-4 inline-block" aria-hidden />
      ) : null}
    </article>
  );
}
