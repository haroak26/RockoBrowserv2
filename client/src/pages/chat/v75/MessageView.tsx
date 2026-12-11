import { MarkdownText } from "../MarkdownText";
import type { ChatSource } from "../chat-data";

export function MessageView({
  text,
  sources,
  allowedImageUrls,
}: {
  text: string;
  sources: ChatSource[];
  allowedImageUrls: string[];
}) {
  const match = /^\s*subject\s*:\s*(.+)$/im.exec(text);
  if (!match) {
    return <MarkdownText text={text} allowedImageUrls={allowedImageUrls} sources={sources} />;
  }
  const subject = match[1].trim();
  const body = text.replace(/^\s*subject\s*:\s*.+\n?/im, "").trim();
  return (
    <article className="overflow-hidden rounded-[14px] border border-[var(--rocko-border)]">
      <header className="border-b border-[var(--rocko-border)] bg-[var(--rocko-soft)] px-4 py-3">
        <p className="text-[10.5px] font-medium uppercase tracking-[0.1em] text-[var(--rocko-muted)]">
          Subject
        </p>
        <h2 className="mt-0.5 text-[15px] font-semibold leading-[1.4] text-[var(--rocko-fg)]">
          {subject}
        </h2>
      </header>
      <div className="px-4 py-4">
        <MarkdownText text={body} allowedImageUrls={allowedImageUrls} sources={sources} />
      </div>
    </article>
  );
}
