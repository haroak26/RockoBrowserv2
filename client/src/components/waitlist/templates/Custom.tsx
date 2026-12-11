import React, { useMemo } from "react";
import DOMPurify from "dompurify";
import { renderCustomHtml, renderCustomSuccess, scopeCustomCss } from "../custom";
import type { TemplateProps } from "./types";
import { WaitlistVerification, WaitlistVerifiedMessage } from "../Verify";
import { MemberExistsAction } from "../shared";

/**
 * Custom, the author's own markup with variables. Values are escaped and the
 * document is sanitized; the author's CSS is scoped to `.wl-custom` so it can
 * never leak into the app shell or the configurator.
 */
export function CustomTemplate({ config, form, count }: TemplateProps) {
  const html = useMemo(
    () => renderCustomHtml(config.custom.html, config, count),
    [config, count],
  );
  const safeHtml = useMemo(
    () => DOMPurify.sanitize(html, { USE_PROFILES: { html: true } }),
    [html],
  );

  const result = form.result;
  const successSource = result ? renderCustomSuccess(config, result, count) : "";
  const safeSuccess = useMemo(
    () => (successSource ? DOMPurify.sanitize(successSource, { USE_PROFILES: { html: true } }) : ""),
    [successSource],
  );

  const handleSubmit = (event: React.FormEvent<HTMLDivElement>) => {
    event.preventDefault();
    const target = event.target as HTMLFormElement;
    const values: Record<string, string> = {};
    for (const field of config.form.fields) {
      const input = target.elements?.namedItem(field.key);
      if (input instanceof HTMLInputElement || input instanceof HTMLSelectElement) {
        values[field.key] = input.value;
      }
    }
    form.submitValues(values);
  };

  const firstError = form.formError || Object.values(form.errors).find(Boolean);

  return (
    <div className="min-h-full flex-1" style={{ background: "var(--wl-bg)", color: "var(--wl-fg)" }}>
      <style>{scopeCustomCss(config.custom.css)}</style>
      {result ? (
        result.pending ? (
          <div className="mx-auto w-full max-w-[460px] px-6 py-10 text-center">
            <h1
              className="text-[26px] leading-[1.2] tracking-[-0.015em] text-balance"
              style={{ fontFamily: "var(--wl-font)", fontWeight: "var(--wl-heading-weight)" }}
            >
              Check your inbox
            </h1>
            <p className="mt-2 text-[13.5px] leading-relaxed" style={{ color: "var(--wl-muted)" }}>
              {result.message || "We sent you a code to verify your email."}
            </p>
            <div className="mt-6">
              <WaitlistVerification form={form} variant="plain" />
            </div>
          </div>
        ) : result.memberExists ? (
          <div className="mx-auto w-full max-w-[460px] px-6 py-10 text-center">
            <h1
              className="text-[26px] leading-[1.2] tracking-[-0.015em] text-balance"
              style={{ fontFamily: "var(--wl-font)", fontWeight: "var(--wl-heading-weight)" }}
            >
              Email already in use
            </h1>
            <p className="mt-2 text-[13.5px] leading-relaxed" style={{ color: "var(--wl-muted)" }}>
              {result.message || "An account with this email already exists. Sign in to continue."}
            </p>
            <MemberExistsAction signInUrl={result.signInUrl} variant="plain" />
          </div>
        ) : (
          <>
            {result.community ? (
              <div className="mx-auto w-full max-w-[640px] px-8 pt-8">
                <WaitlistVerifiedMessage form={form} config={config} />
              </div>
            ) : null}
            <div className="wl-custom" dangerouslySetInnerHTML={{ __html: safeSuccess }} />
          </>
        )
      ) : (
        <div className="wl-custom" onSubmit={handleSubmit}>
          {firstError && (
            <p
              className="mx-auto w-full max-w-[640px] px-8 pt-6 text-[12px]"
              style={{ color: "var(--wl-danger)" }}
            >
              {firstError}
            </p>
          )}
          <div dangerouslySetInnerHTML={{ __html: safeHtml }} />
        </div>
      )}
    </div>
  );
}
