import { useMemo, useState } from "react";
import DOMPurify from "dompurify";
import { PoweredByRocko } from "@/components/PoweredByRocko";
import { cn } from "@/lib/utils";

type BroadcastEmailPreviewProps = {
  brandName: string;
  logoUrl?: string | null;
  subject: string;
  headline: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  hideBranding?: boolean;
  className?: string;
};

const SAMPLE_VALUES: Record<string, string> = {
  first_name: "Ada",
  workspace_name: "your workspace",
  email: "ada@example.com",
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fillTokens(value: string, brandName: string): string {
  const tokens: Record<string, string> = {
    ...SAMPLE_VALUES,
    workspace_name: brandName || SAMPLE_VALUES.workspace_name,
  };
  return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, token: string) => {
    return tokens[token] ?? match;
  });
}

function fillHtmlTokens(value: string, brandName: string): string {
  const tokens: Record<string, string> = {
    first_name: escapeHtml(SAMPLE_VALUES.first_name),
    workspace_name: escapeHtml(brandName || SAMPLE_VALUES.workspace_name),
    email: escapeHtml(SAMPLE_VALUES.email),
  };
  return value.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, token: string) => {
    return tokens[token] ?? match;
  });
}

export function BroadcastEmailPreview({
  brandName,
  logoUrl,
  subject,
  headline,
  bodyHtml,
  ctaLabel,
  ctaUrl,
  hideBranding = false,
  className,
}: BroadcastEmailPreviewProps) {
  const [logoBroken, setLogoBroken] = useState(false);
  const brand = brandName.trim() || "Your workspace";
  const sanitizedBody = useMemo(() => {
    const clean = DOMPurify.sanitize(bodyHtml || "", {
      ALLOWED_TAGS: [
        "p",
        "br",
        "div",
        "span",
        "strong",
        "b",
        "em",
        "i",
        "u",
        "s",
        "strike",
        "a",
        "ul",
        "ol",
        "li",
        "h1",
        "h2",
        "h3",
        "blockquote",
        "code",
        "pre",
      ],
      ALLOWED_ATTR: ["href", "target", "rel"],
    });
    return fillHtmlTokens(clean, brand);
  }, [bodyHtml, brand]);

  const resolvedHeadline = fillTokens(headline.trim() || subject.trim() || "A note from the team", brand);
  const showCta = Boolean(ctaLabel.trim() && ctaUrl.trim());
  const resolvedCtaLabel = fillTokens(ctaLabel.trim(), brand);
  const resolvedCtaUrl = fillTokens(ctaUrl.trim(), brand);
  const hasBody = sanitizedBody.replace(/<[^>]*>/g, "").trim().length > 0 || sanitizedBody.includes("<img");

  return (
    <div
      className={cn(
        "rounded-[14px] bg-[hsl(var(--surface-hover))] p-2.5 sm:p-4",
        className,
      )}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("a")) event.preventDefault();
      }}
    >
      <div className="mx-auto w-full max-w-[640px]">
        <div className="overflow-hidden rounded-[12px] border border-[#e7e7e9] bg-white shadow-[0_8px_24px_rgba(16,24,40,0.08)]">
          <div className="px-6 py-8 sm:px-10 sm:py-10">
            <div className="flex items-center gap-2.5">
              {logoUrl && !logoBroken ? (
                <img
                  src={logoUrl}
                  alt=""
                  className="h-5 w-auto max-w-[140px] object-contain"
                  onError={() => setLogoBroken(true)}
                />
              ) : (
                <span className="h-2.5 w-2.5 rounded-[3px] bg-[#111111]" aria-hidden="true" />
              )}
              <span className="text-[16px] font-bold leading-none tracking-[-0.01em] text-[#1c1c1c]">
                {brand}
              </span>
            </div>

            <div className="mt-9">
              <h1 className="m-0 text-[23px] font-normal leading-[1.3] tracking-[-0.02em] text-black">
                {resolvedHeadline}
              </h1>

              {hasBody ? (
                <div
                  className="mt-4 break-words text-[15px] leading-[1.7] text-[#444444] [&_*]:max-w-full [&_a]:break-words [&_a]:text-[#111111] [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:my-4 [&_blockquote]:border-l-2 [&_blockquote]:border-[#d4d4d8] [&_blockquote]:pl-4 [&_blockquote]:text-[#52525b] [&_h1]:mb-2 [&_h1]:mt-6 [&_h1]:text-[22px] [&_h1]:font-normal [&_h1]:leading-tight [&_h1]:text-black [&_h2]:mb-2 [&_h2]:mt-6 [&_h2]:text-[19px] [&_h2]:font-normal [&_h2]:leading-tight [&_h2]:text-black [&_h3]:mb-2 [&_h3]:mt-5 [&_h3]:text-[16px] [&_h3]:font-semibold [&_h3]:leading-tight [&_h3]:text-black [&_li]:mb-1.5 [&_ol]:mb-4 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-4 [&_p:last-child]:mb-0 [&_strong]:font-bold [&_ul]:mb-4 [&_ul]:list-disc [&_ul]:pl-5"
                  dangerouslySetInnerHTML={{ __html: sanitizedBody }}
                />
              ) : (
                <p className="mt-4 text-[15px] italic leading-[1.7] text-[#a1a1aa]">
                  Your message will appear here.
                </p>
              )}

              {showCta && (
                <table cellPadding={0} cellSpacing={0} role="presentation" className="mt-7">
                  <tbody>
                    <tr>
                      <td className="rounded-[8px] bg-[#111111]">
                        <a
                          href={resolvedCtaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-block px-5 py-3 text-[14px] font-medium leading-none text-white no-underline"
                        >
                          {resolvedCtaLabel}
                        </a>
                      </td>
                    </tr>
                  </tbody>
                </table>
              )}

              <div className="mt-8 space-y-1 text-[15px] leading-[1.7] text-[#444444]">
                <p className="m-0">Talk soon,</p>
                <p className="m-0">The {brand} team</p>
              </div>
            </div>

            <hr className="mt-10 border-0 border-t border-[#eaeaea]" />
            <p className="mt-5 text-[12px] leading-[1.6] text-[#999999]">
              You&rsquo;re receiving this because you joined {brand}.{" "}
              <span className="underline underline-offset-2">Unsubscribe</span>.
            </p>
            {!hideBranding && (
              <div className="mt-2.5">
                <PoweredByRocko className="text-[#999999]" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
