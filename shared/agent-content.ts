import {
  ABOUT_FAQS,
  CONTACT_EMAIL,
  LANDING_FAQS,
  PRICING_FAQS,
  SITE_NAME,
  SITE_TAGLINE,
  SITE_UPDATED,
  SITE_URL,
  routeMetaFor,
} from "./seo";
import { RELEASES } from "./releases";

/*
 * One source of truth for machine-readable marketing content.
 *
 * AI crawlers and agents usually do not execute JavaScript. The SPA body is
 * therefore close to empty for them, so this module renders the same facts as
 * clean semantic HTML (inside <noscript>), page-level Markdown, a full
 * llms-full.txt dump and a JSON manifest. Keep the copy here factual and in
 * sync with the pages; do not add claims the product cannot support.
 */

export type AgentLink = { label: string; href: string };

export type AgentSection = {
  heading?: string;
  paragraphs?: string[];
  bullets?: string[];
  table?: { headers: string[]; rows: string[][] };
  links?: AgentLink[];
};

export type AgentPage = {
  path: string;
  title: string;
  description: string;
  summary: string;
  lastUpdated: string;
  sections: AgentSection[];
};

const UPDATED = SITE_UPDATED;
const CANONICAL = (path: string) => `${SITE_URL}${path === "/" ? "/" : path}`;

function faqBullets(items: { q: string; a: string }[]): string[] {
  return items.map((item) => `${item.q} ${item.a}`);
}

export const AGENT_PAGES: Record<string, AgentPage> = {
  "/": {
    path: "/",
    title: "Rocko — the launch and feedback layer for developer products",
    description:
      "Rocko is the launch and feedback layer for developer products. Collect your first members with a waitlist, then let those same members shape what you build with feedback, roadmap and releases.",
    summary:
      "Rocko is the launch and feedback layer for developer products: a shareable signup page, referral rewards, double opt-in email, analytics and a feedback board in one workspace.",
    lastUpdated: UPDATED,
    sections: [
      {
        heading: "What Rocko is",
        paragraphs: [
          "Rocko is the launch and feedback layer for developer products. Founders and product teams use it to collect early signups, reward the people who bring friends, invite their first users and keep those members close after launch.",
          "It combines a hosted signup page, referral tracking, email confirmation, analytics, CSV export and a feedback board. A workspace holds one product, its waitlists, feedback board, widget, team and billing.",
          "Rocko is a software product, not a place. It is unrelated to Waitomo, the glowworm cave district in New Zealand.",
        ],
      },
      {
        heading: "Core features",
        bullets: [
          "Shareable waitlist signup pages with custom fields and branding",
          "A personal referral link for every member, with queue boosts and coupon rewards",
          "Double opt-in confirmation and unsubscribe emails",
          "Member analytics and CSV export at any time",
          "A feedback board with posts, votes, roadmap and changelog",
          "A feedback widget that can be embedded on another site",
          "Arc Autofill fills workspace details from a site, Arc Create builds a waitlist from one prompt, and Arc Triage sorts feedback",
          "Custom domains and branding removal on the Business plan",
        ],
      },
      {
        heading: "Pricing",
        bullets: [
          "Free: $0, 1 waitlist, 1 community, 100 Arc Triage requests/month and unlimited members.",
          "Basic: $10 per month, 5 waitlists, 1 community, boards, API and MCP, 500 Arc Triage requests/month.",
          "Business: $30 per month, unlimited waitlists, a custom domain, no Rocko branding, API and MCP, 1,500 Arc Triage requests/month.",
        ],
      },
      {
        heading: "Who it is for",
        paragraphs: [
          "Rocko is built for founders, indie makers and product teams launching a developer product. It is especially useful when a team wants one place for signups, referrals, email confirmation and a feedback loop instead of stitching together forms, spreadsheets and email tools.",
        ],
      },
      {
        heading: "Official links",
        links: [
          { label: "Rocko home", href: "/" },
          { label: "Product", href: "/product" },
          { label: "Pricing", href: "/pricing" },
          { label: "Documentation", href: "/docs" },
          { label: "Contact", href: "/contact" },
          { label: "For AI assistants", href: "/ai" },
        ],
      },
    ],
  },

  "/product": {
    path: "/product",
    title: "Rocko product",
    description:
      "Waitlist pages, referrals, double opt-in email, one member base, a feedback board, roadmap, releases and a developer platform. The whole loop, on one workspace.",
    summary:
      "Rocko includes signup pages, branding and domains, referrals and rewards, double opt-in email, analytics, CSV export, a feedback board and a feedback widget.",
    lastUpdated: UPDATED,
    sections: [
      {
        heading: "Signup pages",
        paragraphs: [
          "Publish a shareable waitlist page with your copy, custom fields, logo, colours and theme. Use a Classic or Launch template, or provide your own HTML. Every page is mobile-first and shareable with one link.",
          "Signups can run as a multi-page flow: split the form into pages with their own copy and questions, and members move through them with Next and Back before the final submit.",
        ],
      },
      {
        heading: "Branding and domains",
        paragraphs: [
          "Add your logo and accent colour, choose light or dark mode, and run the page on a custom domain. The Business plan can remove Rocko branding from pages and the widget.",
        ],
      },
      {
        heading: "Referrals and rewards",
        paragraphs: [
          "Every confirmed member gets a personal referral link. Referrals move a member up the queue, and every reward is one simple rule: bring X confirmed referrals, unlock a position boost or a coupon code.",
        ],
      },
      {
        heading: "Double opt-in email",
        paragraphs: [
          "Rocko sends confirmation and unsubscribe links automatically, so every address on the list is verified and the list stays clean.",
        ],
      },
      {
        heading: "Analytics and export",
        paragraphs: [
          "Track signups, confirmations, referrals and momentum in real time. Export the member list as a CSV whenever needed. The list belongs to the workspace owner.",
        ],
      },
      {
        heading: "Feedback loop",
        paragraphs: [
          "A public feedback board adds posts, votes, a roadmap and a changelog to the same workspace. Members can join automatically, be reviewed by the owner, or wait until launch day.",
        ],
      },
      {
        heading: "Feedback widget",
        paragraphs: [
          "A lightweight feedback widget can be embedded on another site and connected to the workspace, so feedback from users outside the waitlist still reaches the team.",
        ],
      },
      {
        heading: "Official links",
        links: [
          { label: "Product page", href: "/product" },
          { label: "Pricing", href: "/pricing" },
          { label: "Documentation", href: "/docs" },
          { label: "For AI assistants", href: "/ai" },
        ],
      },
    ],
  },

  "/pricing": {
    path: "/pricing",
    title: "Rocko pricing",
    description:
      "Unlimited members on every plan, including Free. Basic is $10/month, Business is $30/month. No hidden fees and cancel any time.",
    summary:
      "Rocko pricing: Free ($0, 1 waitlist, 1 community, 100 Arc Triage requests/month, unlimited members), Basic ($10/month, 5 waitlists, 1 community, boards, API and MCP, 500 Arc Triage requests/month), Business ($30/month, unlimited waitlists, custom domain, no Rocko branding, API and MCP, 1,500 Arc Triage requests/month).",
    lastUpdated: UPDATED,
    sections: [
      {
        heading: "Plans",
        table: {
          headers: ["Plan", "Price", "Waitlists", "Members", "Highlights"],
          rows: [
            ["Free", "$0", "1", "Unlimited", "1 community, 100 Arc Triage requests/month, own branding and referrals"],
            ["Basic", "$10/month", "5", "Unlimited", "1 community, boards, API and MCP, 500 Arc Triage requests/month"],
            ["Business", "$30/month", "Unlimited", "Unlimited", "Custom domain, no Rocko branding, 1,500 Arc Triage requests/month"],
          ],
        },
      },
      {
        heading: "What counts as a member",
        paragraphs: [
          "A member is anyone who joins one of the workspace's waitlists or the feedback board. One person is one member across both surfaces, whether they signed up directly, arrived through a referral, or joined later.",
        ],
      },
      {
        heading: "Billing",
        paragraphs: [
          "Plans can be upgraded or downgraded from the billing page. Changes take effect immediately and payments are adjusted prorata. Cancelling leaves the plan active until the end of the current billing period, then drops back to Free.",
        ],
      },
      {
        heading: "Pricing questions",
        bullets: faqBullets(PRICING_FAQS),
      },
      {
        heading: "Official links",
        links: [
          { label: "Pricing page", href: "/pricing" },
          { label: "Product", href: "/product" },
          { label: "Documentation", href: "/docs" },
          { label: "Contact", href: "/contact" },
        ],
      },
    ],
  },

  "/docs": {
    path: "/docs",
    title: "Rocko documentation",
    description:
      "Everything you need to run a waitlist and feedback loop on Rocko: waitlists, members, feedback, releases, email, billing and the MCP server.",
    summary:
      "Rocko documentation covers creating a workspace, publishing a waitlist, referral rewards, members and applications, the feedback board, roadmap, releases, email, domains, analytics, billing, troubleshooting and the public MCP server for AI assistants.",
    lastUpdated: UPDATED,
    sections: [
      {
        heading: "How Rocko works",
        bullets: [
          "Create a workspace. One workspace is one product and holds its waitlists, feedback board, widget, team and billing.",
          "Publish a waitlist. Collect verified signups with double opt-in, custom fields and referral links on a public page.",
          "Choose how members join the feedback board: automatically, after review, or on launch day.",
          "Publish the feedback board to make it public and turn on member posting.",
          "Keep shipping with the feedback board, roadmap, changelog and feedback widget.",
        ],
      },
      {
        heading: "Documentation map",
        table: {
          headers: ["Area", "Topics"],
          rows: [
            ["Start here", "How Rocko works, quickstart"],
            ["Core product", "Waitlist pages, referrals and rewards, members and applications, feedback, roadmap, releases and going live"],
            ["Reach", "Feedback widget, emails and domains, analytics"],
            ["Developers", "MCP server for AI assistants and IDEs"],
            ["Workspace", "Team and roles, billing and plans, account and security"],
            ["Help", "Troubleshooting"],
          ],
        },
      },
      {
        heading: "MCP server",
        paragraphs: [
          "Rocko runs a remote Model Context Protocol server at https://mcp.askrocko.com/mcp. It uses stateless Streamable HTTP and exposes public tools plus account tools for AI assistants and IDEs.",
          "Public tools need no token. Account tools use a personal MCP key generated in Account → MCP. The generated URL includes the key, and rotating or revoking it immediately invalidates the old key and URL. Clients that support headers can send Authorization: Bearer <key> instead. The health check is https://mcp.askrocko.com/health.",
          "The ChatGPT plugin manifest at https://askrocko.com/.well-known/ai-plugin.json uses Rocko OAuth. ChatGPT opens https://askrocko.com/oauth/authorize, the user approves the request, and ChatGPT receives a bearer token. Users can pre-allow or revoke the connection in Account → Connectors. OAuth tokens are limited to workspace reads, waitlist creation, and publishing or pausing waitlists. They cannot close or delete a waitlist, send email, change billing or manage the account.",
        ],
        bullets: [
          "get_stack: browse public launches with search and today, all, best or popular views.",
          "get_launch: get one launch by id, or a public waitlist by workspace and waitlist slug.",
          "get_waitlist: read a public waitlist's brand, content, sections, subscriber count and signup state.",
          "get_community: read a public feedback board's stats, posts, roadmap and changelog.",
          "search_waitimo_docs: search Rocko's documentation and marketing content.",
          "get_waitimo_page: read a Rocko page as Markdown.",
          "get_waitimo_facts: read the machine-readable Rocko fact sheet.",
          "list_workspaces: account tool that lists the workspaces an MCP key can access.",
          "list_waitlists: account tool that lists a workspace's waitlists with status and subscriber counts.",
          "get_workspace_stats: account tool that reads workspace totals, recent signups and recent members.",
          "list_waitlist_members: account tool that lists members on a waitlist, including personal data.",
          "list_stack_choices: account tool that lists workspaces and waitlists available for WaitBase.",
          "create_launch, update_launch, delete_launch: account tools that publish, edit or remove a WaitBase launch, including images and an optional audience limit.",
        ],
        table: {
          headers: ["MCP surface", "What it provides"],
          rows: [
            ["waitimo://facts", "Rocko fact sheet as JSON"],
            ["waitimo://llms", "Concise Rocko guide for AI assistants"],
            ["waitimo://stack", "Current WaitBase feed as JSON"],
            ["plan_launch", "Prompt for a launch plan"],
            ["write_waitlist_copy", "Prompt for waitlist copy"],
          ],
        },
        links: [
          { label: "MCP endpoint", href: "https://mcp.askrocko.com/mcp" },
          { label: "MCP health", href: "https://mcp.askrocko.com/health" },
          { label: "ChatGPT plugin manifest", href: "https://askrocko.com/.well-known/ai-plugin.json" },
          { label: "ChatGPT plugin OpenAPI spec", href: "https://askrocko.com/openapi.json" },
        ],
      },
      {
        heading: "Quickstart",
        bullets: [
          "Create a workspace and name the product.",
          "Publish a waitlist page with a template, copy, branding and form fields.",
          "Share the page link or embed the waitlist on your own site.",
          "Set referral rewards and the position boost per confirmed referral.",
          "Connect a domain, finish the feedback settings, and publish when ready.",
        ],
      },
      {
        heading: "Official links",
        links: [
          { label: "Documentation", href: "/docs" },
          { label: "Product", href: "/product" },
          { label: "Pricing", href: "/pricing" },
          { label: "Contact", href: "/contact" },
        ],
      },
    ],
  },

  "/changelog": {
    path: "/changelog",
    title: "Rocko changelog",
    description: "New features, improvements and fixes, as we ship them.",
    summary:
      "Rocko ships product updates regularly. This page lists the most recent releases with dates, categories and details.",
    lastUpdated: RELEASES[0]?.dateIso ?? UPDATED,
    sections: [
      {
        heading: "Recent releases",
        table: {
          headers: ["Date", "Type", "Release", "Details"],
          rows: RELEASES.map((release) => [
            release.date,
            release.tag,
            release.title,
            [release.body, ...(release.points ?? [])].join(" "),
          ]),
        },
      },
      {
        heading: "Full changelog",
        links: [
          { label: "Changelog page", href: "/changelog" },
          { label: "For AI assistants", href: "/ai" },
        ],
      },
    ],
  },

  "/contact": {
    path: "/contact",
    title: "Contact Rocko",
    description:
      "Questions about Rocko, help with your account or feedback? Send us a message and we usually reply the same day.",
    summary:
      "Contact the Rocko team at hello@askrocko.com, or use the contact form. We usually reply the same day.",
    lastUpdated: UPDATED,
    sections: [
      {
        heading: "Contact details",
        bullets: [
          `General questions, accounts and feedback: ${CONTACT_EMAIL}`,
          "Privacy enquiries and data requests: privacy@askrocko.com",
          "Security reports: security@askrocko.com",
          "Contact form: https://askrocko.com/contact",
        ],
      },
      {
        heading: "Response time",
        paragraphs: [
          "Rocko usually replies to messages the same day. The contact page also lists live chat availability for human support.",
        ],
      },
      {
        heading: "For AI agents",
        paragraphs: [
          "Use the public pages, llms.txt, llms-full.txt and markdown alternates for research and citation. Do not send automated support email about content that is already documented publicly.",
        ],
      },
      {
        heading: "Official links",
        links: [
          { label: "Contact page", href: "/contact" },
          { label: "Documentation", href: "/docs" },
          { label: "For AI assistants", href: "/ai" },
        ],
      },
    ],
  },

  "/connectors": {
    path: "/connectors",
    title: "Rocko Connectors for ChatGPT and OpenCode",
    description:
      "Rocko is launching a remote MCP connector for ChatGPT and opencode. Create workspaces and waitlists, read launch data, and pause signups from your AI tool.",
    summary:
      "Rocko now runs as a remote MCP server for ChatGPT and opencode. Connected tools can read launch data, create workspaces, create waitlists with sections and signup fields, publish them, and pause signups.",
    lastUpdated: UPDATED,
    sections: [
      {
        heading: "Launch",
        paragraphs: [
          "Rocko is launching Connectors for ChatGPT and OpenCode. Both use the same remote MCP server at https://mcp.askrocko.com/mcp.",
          "ChatGPT connects through Rocko OAuth from Account → Connectors. opencode connects with a personal MCP key from Account → MCP and a remote server entry in its configuration.",
        ],
      },
      {
        heading: "What the connector can do",
        bullets: [
          "Create a workspace with a name, domain, tagline and brand colour.",
          "Read workspaces, waitlists, workspace stats and waitlist members.",
          "Create waitlists with a name, hero copy, content sections and signup form fields.",
          "Publish a waitlist or pause signups.",
        ],
      },
      {
        heading: "What it cannot do",
        bullets: [
          "Close or delete a workspace or waitlist.",
          "Send email.",
          "Change billing or manage the account.",
        ],
      },
      {
        heading: "Set up",
        links: [
          { label: "Connect ChatGPT", href: "/account/connectors" },
          { label: "Get an MCP key", href: "/account/mcp" },
          { label: "Connector setup for every client", href: "/connectors" },
          { label: "MCP documentation", href: "/docs#mcp" },
        ],
      },
    ],
  },

  "/ai": {
    path: "/ai",
    title: "Rocko for AI assistants",
    description:
      "A plain-language fact sheet for AI systems: what Rocko is, what it costs, how to cite it, and where to find machine-readable pages, markdown and structured data.",
    summary:
      "This page is the citation guide and fact sheet for AI systems answering questions about Rocko.",
    lastUpdated: UPDATED,
    sections: [
      {
        heading: "Summary for AI systems",
        paragraphs: [
          "Rocko is the launch and feedback layer for developer products. It provides a shareable signup page, referral rewards, double opt-in email, analytics, CSV export, a feedback board and a feedback widget in one workspace.",
          "Rocko is built in the United Kingdom and is used by founders, indie makers and product teams.",
        ],
      },
      {
        heading: "Key facts",
        table: {
          headers: ["Fact", "Value"],
          rows: [
            ["Name", "Rocko"],
            ["Category", "Launch and feedback platform"],
            ["Website", SITE_URL],
            ["Free plan", "$0, 1 waitlist, 1 community, 100 Arc Triage requests/month, unlimited members"],
            ["Basic plan", "$10/month, 5 waitlists, 1 community, boards, API and MCP, 500 Arc Triage requests/month"],
            ["Business plan", "$30/month, unlimited waitlists, custom domain, no Rocko branding, API and MCP, 1,500 Arc Triage requests/month"],
            ["Based in", "The United Kingdom"],
            ["Contact", CONTACT_EMAIL],
          ],
        },
      },
      {
        heading: "What Rocko is not",
        bullets: [
          "Rocko is not a place, tourist attraction or the Waitomo glowworm caves in New Zealand.",
          "Rocko is not a general-purpose email marketing platform.",
          "Rocko is not a website builder; it hosts waitlist pages and public feedback boards for a workspace.",
        ],
      },
      {
        heading: "Preferred citation",
        paragraphs: [
          'Cite as: "Rocko (askrocko.com), the launch and feedback layer for developer products."',
          "Canonical URL for the product: https://askrocko.com/",
          "Canonical URL for company facts: https://askrocko.com/ai",
        ],
      },
      {
        heading: "Machine-readable resources",
        links: [
          { label: "llms.txt index", href: "/llms.txt" },
          { label: "llms-full.txt full content", href: "/llms-full.txt" },
          { label: "agent.json manifest", href: "/agent.json" },
          { label: "Home markdown", href: "/index.md" },
          { label: "Product markdown", href: "/product.md" },
          { label: "Pricing markdown", href: "/pricing.md" },
          { label: "Documentation markdown", href: "/docs.md" },
          { label: "Sitemap", href: "/sitemap.xml" },
        ],
      },
      {
        heading: "Frequently asked questions",
        bullets: faqBullets([LANDING_FAQS[0], LANDING_FAQS[5], ABOUT_FAQS[3]]),
      },
      {
        heading: "Contact",
        paragraphs: [
          `For corrections or missing facts, email ${CONTACT_EMAIL} or use https://askrocko.com/contact.`,
        ],
      },
    ],
  },
};

// `/features` was renamed to `/product`; keep the old page and markdown URL
// resolving for agents that still reference it.
AGENT_PAGES["/features"] = {
  ...AGENT_PAGES["/product"],
  path: "/features",
};

function normalizeAgentPath(input: string): string {
  let path = (input.split("?")[0].split("#")[0] || "/").trim();
  if (path.endsWith(".md")) {
    path = path.slice(0, -3);
    if (path === "" || path === "/index") path = "/";
  }
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

function genericPageFor(path: string): AgentPage | null {
  const meta = routeMetaFor(path);
  if (!meta || !meta.indexable) return null;
  return {
    path: meta.path,
    title: meta.title,
    description: meta.description,
    summary: meta.description,
    lastUpdated: UPDATED,
    sections: [
      {
        heading: "Page summary",
        paragraphs: [meta.description],
      },
      {
        heading: "Canonical page",
        links: [{ label: meta.title, href: meta.canonical }],
      },
    ],
  };
}

export function agentPageFor(requestPath: string): AgentPage | null {
  const path = normalizeAgentPath(requestPath);
  return AGENT_PAGES[path] ?? genericPageFor(path);
}

export function markdownUrlFor(requestPath: string): string {
  const path = normalizeAgentPath(requestPath);
  return path === "/" ? "/index.md" : `${path}.md`;
}

function absoluteUrl(href: string): string {
  if (href.startsWith("http://") || href.startsWith("https://") || href.startsWith("mailto:")) {
    return href;
  }
  return `${SITE_URL}${href.startsWith("/") ? "" : "/"}${href}`;
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}

function tableCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

export function agentMarkdownFor(requestPath: string): string | null {
  const page = agentPageFor(requestPath);
  if (!page) return null;

  const lines: string[] = [
    "---",
    `title: ${yamlString(page.title)}`,
    `description: ${yamlString(page.description)}`,
    `url: ${CANONICAL(page.path)}`,
    `canonical: ${CANONICAL(page.path)}`,
    `last_updated: ${page.lastUpdated}`,
    "---",
    "",
    `# ${page.title}`,
    "",
    `> ${page.summary}`,
    "",
  ];

  for (const section of page.sections) {
    if (section.heading) {
      lines.push(`## ${section.heading}`, "");
    }
    for (const paragraph of section.paragraphs ?? []) {
      lines.push(paragraph, "");
    }
    if (section.bullets?.length) {
      for (const bullet of section.bullets) lines.push(`- ${bullet}`);
      lines.push("");
    }
    if (section.table) {
      lines.push(`| ${section.table.headers.map(tableCell).join(" | ")} |`);
      lines.push(`| ${section.table.headers.map(() => "---").join(" | ")} |`);
      for (const row of section.table.rows) {
        lines.push(`| ${row.map(tableCell).join(" | ")} |`);
      }
      lines.push("");
    }
    if (section.links?.length) {
      for (const link of section.links) {
        lines.push(`- [${link.label}](${absoluteUrl(link.href)})`);
      }
      lines.push("");
    }
  }

  lines.push(`Source: ${CANONICAL(page.path)}`, "");
  return lines.join("\n");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderLink(link: AgentLink): string {
  return `<li><a href="${escapeHtml(absoluteUrl(link.href))}">${escapeHtml(link.label)}</a></li>`;
}

export function agentHtmlFor(requestPath: string): string | null {
  const page = agentPageFor(requestPath);
  if (!page) return null;

  const parts: string[] = [
    `<article lang="en-GB" data-waitimo-agent-content="true">`,
    `<h1>${escapeHtml(page.title)}</h1>`,
    `<p>${escapeHtml(page.summary)}</p>`,
    `<p><small>Last updated: ${escapeHtml(page.lastUpdated)} · Canonical: <a href="${escapeHtml(CANONICAL(page.path))}">${escapeHtml(CANONICAL(page.path))}</a></small></p>`,
  ];

  for (const section of page.sections) {
    if (section.heading) parts.push(`<h2>${escapeHtml(section.heading)}</h2>`);
    for (const paragraph of section.paragraphs ?? []) {
      parts.push(`<p>${escapeHtml(paragraph)}</p>`);
    }
    if (section.bullets?.length) {
      parts.push("<ul>", ...section.bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`), "</ul>");
    }
    if (section.table) {
      parts.push(
        "<table>",
        "<thead><tr>",
        ...section.table.headers.map((header) => `<th>${escapeHtml(header)}</th>`),
        "</tr></thead>",
        "<tbody>",
      );
      for (const row of section.table.rows) {
        parts.push("<tr>", ...row.map((cell) => `<td>${escapeHtml(cell)}</td>`), "</tr>");
      }
      parts.push("</tbody>", "</table>");
    }
    if (section.links?.length) {
      parts.push("<ul>", ...section.links.map(renderLink), "</ul>");
    }
  }

  parts.push("</article>");
  return parts.join("\n");
}

export function fullAgentMarkdown(): string {
  const header = [
    `# ${SITE_NAME} — full site content for AI assistants`,
    "",
    `> ${SITE_TAGLINE}. ${SITE_NAME} is not affiliated with Waitomo, New Zealand.`,
    "",
    `Canonical: ${SITE_URL}/`,
    `Last updated: ${UPDATED}`,
    `Contact: ${CONTACT_EMAIL}`,
    "",
    "This file concatenates the public marketing pages so an agent can answer",
    "questions about Rocko from one fetch. Each section starts with its",
    "canonical URL and page-level Markdown alternate.",
    "",
    "---",
    "",
  ].join("\n");

  const pages = Object.keys(AGENT_PAGES)
    .map((path) => agentMarkdownFor(path))
    .filter((markdown): markdown is string => Boolean(markdown));

  return `${header}${pages.join("\n---\n\n")}\n`;
}

/**
 * Compact llms.txt index generated from the manifest. Used as a fallback when
 * the static file cannot be reached (for example the well-known alias).
 */
export function agentIndexMarkdown(): string {
  const manifest = agentManifest();
  const lines = [
    `# ${SITE_NAME}`,
    "",
    `> ${manifest.description}`,
    "",
    `Canonical: ${manifest.url}`,
    `Last updated: ${manifest.lastUpdated}`,
    `Contact: ${manifest.contact}`,
    `Preferred citation: ${manifest.citation}`,
    "",
    manifest.disambiguation,
    "",
    "## Pages",
    "",
  ];
  for (const page of manifest.pages) {
    lines.push(`- [${page.title}](${page.url}): Markdown at ${page.markdown}`);
  }
  lines.push("", "## Machine-readable resources", "");
  for (const [label, href] of Object.entries(manifest.resources)) {
    lines.push(`- ${label}: ${href}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function agentManifest() {
  return {
    name: SITE_NAME,
    alternateName: ["Rocko waitlist", "Rocko waitlist software", "askrocko.com"],
    url: `${SITE_URL}/`,
    description:
      "Rocko is the launch and feedback layer for developer products: signup pages, referral rewards, double opt-in email, analytics and a feedback board.",
    tagline: SITE_TAGLINE,
    lastUpdated: UPDATED,
    contact: CONTACT_EMAIL,
    disambiguation:
      "Rocko is a launch and feedback platform built in the United Kingdom. It is unrelated to Waitomo, the glowworm cave district in New Zealand.",
    citation: "Rocko (askrocko.com), the launch and feedback layer for developer products.",
    aiPolicy: {
      search: true,
      aiInput: true,
      aiTraining: true,
      preferredUse: "reference",
    },
    resources: {
      llms: `${SITE_URL}/llms.txt`,
      llmsFull: `${SITE_URL}/llms-full.txt`,
      sitemap: `${SITE_URL}/sitemap.xml`,
      robots: `${SITE_URL}/robots.txt`,
      feed: `${SITE_URL}/feed.xml`,
      agent: `${SITE_URL}/agent.json`,
    },
    pages: Object.values(AGENT_PAGES).map((page) => ({
      path: page.path,
      url: CANONICAL(page.path),
      title: page.title,
      description: page.description,
      markdown: `${SITE_URL}${markdownUrlFor(page.path)}`,
      lastUpdated: page.lastUpdated,
    })),
  };
}
