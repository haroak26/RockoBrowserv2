import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { escapeHtml } from "@shared/waitlist";
import {
  EMAIL_BASE_FONT,
  EMAIL_CARD,
  EMAIL_HAIRLINE,
  EMAIL_INK,
  EMAIL_MONO_FONT,
  EMAIL_MUTED,
  EMAIL_TEXT,
} from "@shared/email-layout";

/**
 * Small React email kit used by every waitlist and community mail. It mirrors
 * the system account chrome: a white page, one 500px column, a native font
 * stack, hairlines and a black CTA. Headings and buttons stay regular weight
 * so the mail reads quiet and professional in every client.
 */

export function renderEmail(node: React.ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(node)}`;
}

export function EmailLayout({
  brandName,
  brandHref,
  logoUrl,
  footer,
  showPoweredBy = false,
  children,
}: {
  brandName: string;
  brandHref?: string | null;
  logoUrl?: string | null;
  footer: React.ReactNode;
  showPoweredBy?: boolean;
  children: React.ReactNode;
}) {
  const mark = (
    <>
      {logoUrl ? (
        <img
          src={logoUrl}
          height={20}
          alt=""
          style={{
            display: "inline-block",
            height: "20px",
            width: "auto",
            maxWidth: "100%",
            border: 0,
            verticalAlign: "middle",
            marginRight: "9px",
          }}
        />
      ) : (
        <span
          style={{
            display: "inline-block",
            width: "10px",
            height: "10px",
            borderRadius: "3px",
            background: EMAIL_INK,
            verticalAlign: "middle",
            marginRight: "8px",
          }}
        />
      )}
      <span style={{ verticalAlign: "middle", color: "#1c1c1c" }}>{brandName}</span>
    </>
  );

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <meta name="x-apple-disable-message-reformatting" />
        <style
          dangerouslySetInnerHTML={{
            __html: `
* { box-sizing: border-box; }
html, body { margin:0; padding:0; width:100%; background:#ffffff; }
body { font-family:${EMAIL_BASE_FONT}; font-weight:400; -webkit-text-size-adjust:100%; text-size-adjust:100%; }
a { color:${EMAIL_INK}; }
table { border-collapse:collapse; }
@media only screen and (max-width:600px) {
  .wl-outer { padding:28px 18px 36px !important; }
  .wl-brand { padding-bottom:28px !important; }
  .wl-btn { width:100% !important; }
  .wl-btn a { display:block !important; text-align:center !important; }
}
`,
          }}
        />
      </head>
      <body style={{ margin: 0, padding: 0, background: "#ffffff" }}>
        <table
          width="100%"
          cellPadding={0}
          cellSpacing={0}
          role="presentation"
          style={{ background: "#ffffff" }}
        >
          <tr>
            <td align="center" className="wl-outer" style={{ padding: "40px 24px 48px" }}>
              <table
                width="100%"
                cellPadding={0}
                cellSpacing={0}
                role="presentation"
                style={{ width: "100%", maxWidth: "500px" }}
              >
                <tr>
                  <td className="wl-brand" style={{ padding: "0 0 36px" }}>
                    <span
                      style={{
                        display: "inline-block",
                        fontFamily: EMAIL_BASE_FONT,
                        fontSize: "17px",
                        fontWeight: 700,
                        color: "#1c1c1c",
                        letterSpacing: "-0.2px",
                        lineHeight: "1.2",
                      }}
                    >
                      {brandHref ? (
                        <a href={brandHref} style={{ textDecoration: "none", color: "#1c1c1c" }}>
                          {mark}
                        </a>
                      ) : (
                        mark
                      )}
                    </span>
                  </td>
                </tr>
                <tr>
                  <td>{children}</td>
                </tr>
                <tr>
                  <td style={{ paddingTop: "40px" }}>
                    <hr
                      style={{
                        border: "none",
                        borderTop: `1px solid ${EMAIL_HAIRLINE}`,
                        margin: 0,
                      }}
                    />
                  </td>
                </tr>
                <tr>
                  <td style={{ paddingTop: "20px" }}>
                    <p
                      style={{
                        margin: 0,
                        fontFamily: EMAIL_BASE_FONT,
                        fontSize: "12px",
                        lineHeight: "1.6",
                        color: EMAIL_MUTED,
                      }}
                    >
                      {footer}
                    </p>
                    {showPoweredBy ? (
                      <div style={{ marginTop: "10px" }}>
                        <PoweredByRocko />
                      </div>
                    ) : null}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  );
}

export const WAITIMO_POWERED_BY_TEXT = "Powered By Rocko: https://askrocko.com";

/** Quiet project-mail attribution, hidden when the workspace removed branding. */
export function PoweredByRocko({ href = "https://askrocko.com" }: { href?: string }) {
  return (
    <span
      style={{
        display: "inline-block",
        fontFamily: EMAIL_BASE_FONT,
        fontSize: "10.5px",
        fontWeight: 400,
        color: EMAIL_MUTED,
        lineHeight: "1.2",
        letterSpacing: "-0.01em",
      }}
    >
      Powered By{" "}
      <a
        href={href}
        style={{
          color: EMAIL_MUTED,
          fontWeight: 700,
          textDecoration: "none",
        }}
      >
        Rocko
      </a>
    </span>
  );
}

export function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h1
      style={{
        margin: "0 0 18px",
        fontFamily: EMAIL_BASE_FONT,
        fontSize: "22px",
        fontWeight: 400,
        color: "#000000",
        letterSpacing: "-0.2px",
        lineHeight: "1.35",
      }}
    >
      {children}
    </h1>
  );
}

export function Text({
  children,
  muted = false,
  size = 15,
  style,
}: {
  children: React.ReactNode;
  muted?: boolean;
  size?: number;
  style?: React.CSSProperties;
}) {
  return (
    <p
      className="wl-body"
      style={{
        margin: "0 0 16px",
        fontFamily: EMAIL_BASE_FONT,
        fontSize: `${size}px`,
        fontWeight: 400,
        color: muted ? EMAIL_MUTED : EMAIL_TEXT,
        lineHeight: "1.65",
        ...style,
      }}
    >
      {children}
    </p>
  );
}

export function Note({ children, divider = false }: { children: React.ReactNode; divider?: boolean }) {
  return (
    <>
      {divider ? (
        <hr
          style={{
            border: "none",
            borderTop: `1px solid ${EMAIL_HAIRLINE}`,
            margin: "24px 0 16px",
          }}
        />
      ) : null}
      <Text muted size={13}>
        {children}
      </Text>
    </>
  );
}

export function Button({ href, children }: { href: string; children: React.ReactNode }) {
  const label =
    typeof children === "string" || typeof children === "number" ? String(children) : null;
  const safeHref = escapeHtml(href);
  const safeLabel = escapeHtml(label ?? "");
  const vmlWidth = Math.max(168, (label?.length ?? 0) * 9 + 52);
  const vml = label
    ? `<div style="margin:24px 0"><!--[if mso]>
  <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${safeHref}" style="height:42px;v-text-anchor:middle;width:${vmlWidth}px;" arcsize="24%" stroke="f" fillcolor="${EMAIL_INK}">
    <w:anchorlock/>
    <center style="color:#ffffff;font-family:${EMAIL_BASE_FONT};font-size:14px;font-weight:400;letter-spacing:-0.1px">${safeLabel}</center>
  </v:roundrect>
  <![endif]-->
  <!--[if !mso]><!-- -->
  <table cellpadding="0" cellspacing="0" role="presentation" class="wl-btn" style="border-collapse:separate">
    <tr>
      <td style="border-radius:10px;background:${EMAIL_INK}">
        <a href="${safeHref}" style="display:inline-block;border-radius:10px;padding:12px 22px;font-family:${EMAIL_BASE_FONT};font-size:14px;font-weight:400;color:#ffffff;text-decoration:none;letter-spacing:-0.1px">${safeLabel}</a>
      </td>
    </tr>
  </table>
  <!--<![endif]--></div>`
    : null;

  if (vml) {
    return <div dangerouslySetInnerHTML={{ __html: vml }} />;
  }

  return (
    <div style={{ margin: "24px 0" }}>
      <table
        cellPadding={0}
        cellSpacing={0}
        role="presentation"
        className="wl-btn"
        style={{ borderCollapse: "separate" }}
      >
        <tr>
          <td style={{ borderRadius: "10px", background: EMAIL_INK }}>
            <a
              href={href}
              style={{
                display: "inline-block",
                borderRadius: "10px",
                padding: "12px 22px",
                fontFamily: EMAIL_BASE_FONT,
                fontSize: "14px",
                fontWeight: 400,
                color: "#ffffff",
                textDecoration: "none",
                letterSpacing: "-0.1px",
              }}
            >
              {children}
            </a>
          </td>
        </tr>
      </table>
    </div>
  );
}

/** Quiet secondary action, rendered as a pill in the same kit as Button. */
export function PillLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <table
      cellPadding={0}
      cellSpacing={0}
      role="presentation"
      style={{ display: "inline-block", margin: "0 8px 8px 0", borderCollapse: "separate" }}
    >
      <tr>
        <td
          style={{
            border: `1px solid ${EMAIL_HAIRLINE}`,
            borderRadius: "999px",
            background: "#ffffff",
          }}
        >
          <a
            href={href}
            style={{
              display: "inline-block",
              borderRadius: "999px",
              padding: "9px 16px",
              fontFamily: EMAIL_BASE_FONT,
              fontSize: "13px",
              fontWeight: 400,
              color: EMAIL_INK,
              textDecoration: "none",
              letterSpacing: "-0.1px",
            }}
          >
            {children}
          </a>
        </td>
      </tr>
    </table>
  );
}

export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <table
      cellPadding={0}
      cellSpacing={0}
      role="presentation"
      style={{ width: "100%", margin: "6px 0 18px" }}
    >
      <tr>
        <td
          style={{
            padding: "16px 18px",
            background: EMAIL_CARD,
            borderRadius: "12px",
            ...style,
          }}
        >
          {children}
        </td>
      </tr>
    </table>
  );
}

/** Centred mono code, the hero of every verification/security email. */
export function Code({ code }: { code: string }) {
  return (
    <Card style={{ padding: "22px 24px" }}>
      <div style={{ textAlign: "center" }}>
        <span
          style={{
            fontFamily: EMAIL_MONO_FONT,
            fontSize: "28px",
            fontWeight: 400,
            color: EMAIL_INK,
            letterSpacing: "6px",
            wordBreak: "break-all",
          }}
        >
          {code}
        </span>
      </div>
    </Card>
  );
}

export type EmailRow = {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
};

export function Rows({ rows }: { rows: EmailRow[] }) {
  return (
    <table
      cellPadding={0}
      cellSpacing={0}
      role="presentation"
      style={{ width: "100%", margin: "4px 0 20px", borderCollapse: "collapse" }}
    >
      <tbody>
        {rows.map((row) => {
          return (
            <tr key={row.label}>
              <td
                style={{
                  padding: "11px 0",
                  borderTop: `1px solid ${EMAIL_HAIRLINE}`,
                  fontFamily: EMAIL_BASE_FONT,
                  fontSize: "12.5px",
                  fontWeight: 400,
                  color: "#71717a",
                  verticalAlign: "top",
                }}
              >
                {row.label}
              </td>
              <td
                style={{
                  padding: "11px 0",
                  borderTop: `1px solid ${EMAIL_HAIRLINE}`,
                  textAlign: "right",
                  fontFamily: row.mono ? EMAIL_MONO_FONT : EMAIL_BASE_FONT,
                  fontSize: "13px",
                  fontWeight: 400,
                  color: "#18181b",
                  wordBreak: "break-word",
                }}
              >
                {row.value}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Link({ href, children }: { href: string; children?: React.ReactNode }) {
  return (
    <a href={href} style={{ color: EMAIL_INK, textDecoration: "underline", wordBreak: "break-all" }}>
      {children ?? href}
    </a>
  );
}

/** Renders blank-line separated copy as paragraphs, preserving single newlines. */
export function Paragraphs({ text }: { text: string }) {
  const blocks = text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  return (
    <>
      {blocks.map((block, index) => (
        <Text key={index}>
          {block.split("\n").map((line, lineIndex) => (
            <React.Fragment key={lineIndex}>
              {lineIndex > 0 ? <br /> : null}
              {line}
            </React.Fragment>
          ))}
        </Text>
      ))}
    </>
  );
}
