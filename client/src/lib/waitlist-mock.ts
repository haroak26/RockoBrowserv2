import {
  defaultWaitlistConfig,
  defaultWaitlistSection,
  type WaitlistConfig,
  type WaitlistSection,
  type WaitlistTemplate,
} from "@shared/waitlist";

/**
 * Mock data for the waitlist feature previews on the marketing site.
 *
 * Every template renders the exact same config so they can be compared side by
 * side, and the config includes one of each section type so new section work
 * shows up in the preview immediately.
 */

export const MOCK_WAITLIST_COUNT = 1847;

/**
 * Stand-in workspace logo, drawn the same way derived workspace logos are (an
 * initials tile), so the template previews show the logo treatment instead of
 * the wordmark fallback.
 */
const MOCK_LOGO_URL = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" fill="#284B63"/><text x="64" y="66" text-anchor="middle" dominant-baseline="middle" font-family="Inter, Helvetica, Arial, sans-serif" font-size="52" font-weight="600" fill="#ffffff">N</text></svg>',
)}`;

function section(
  type: WaitlistSection["type"],
  id: string,
  overrides: Partial<WaitlistSection> = {},
): WaitlistSection {
  return { ...defaultWaitlistSection(type, id), ...overrides };
}

export function mockWaitlistConfig(template: WaitlistTemplate): WaitlistConfig {
  const config = defaultWaitlistConfig(template);

  config.brand = { ...config.brand, name: "Northwind", logoUrl: MOCK_LOGO_URL };

  config.content = {
    ...config.content,
    eyebrow: "Private beta",
    headline: "One calm project for everything your team ships",
    subheadline:
      "Northwind keeps your plans, docs and decisions in one place. We are opening access in small batches, join the list and we will send your invite as soon as your spot comes up.",
    ctaLabel: "Request access",
    note: "No spam. One email when your invite is ready.",
  };

  config.sections = [
    section("text", "mock-text", {
      heading: "Why we are building Northwind",
      body: "Every launch we ran started the same way: a dozen docs, three threads and no single source of truth. Northwind is the workspace we wished we had, and this first cohort shapes what it becomes.",
    }),
    section("features", "mock-features", {
      heading: "What early members get",
    }),
    section("steps", "mock-steps"),
    section("stats", "mock-stats", {
      items: [
        { title: "12,000+", body: "people on the list" },
        { title: "3 weeks", body: "average wait to access" },
        { title: "98%", body: "would recommend it" },
      ],
    }),
    section("image", "mock-image", {
      heading: "Built for the way teams actually work",
      body: "Northwind brings your roadmap, docs and decisions into one calm project, with a live view of what shipped this week.",
      imageUrl: "/landing-hero.png",
    }),
    section("testimonials", "mock-testimonials", {
      heading: "What early members say",
      items: [
        {
          title: "Jane Cooper",
          role: "Founder, Helios",
          body: "We joined the beta on day one and Northwind has been part of our stack ever since.",
        },
        {
          title: "Marcus Lee",
          role: "Head of Product, Acme Labs",
          body: "The referral loop did the launch work for us, our first thousand signups came from existing members.",
        },
        {
          title: "Priya Shah",
          role: "Engineering Lead, Sunrise",
          body: "Setup took minutes and the page looked like ours from the very first share.",
        },
      ],
    }),
    section("faq", "mock-faq"),
    section("cta", "mock-cta"),
    section("footer", "mock-footer", {
      heading: "© {{year}} Northwind Labs",
      items: [
        { title: "Twitter", body: "https://x.com/northwind" },
        { title: "Contact", body: "mailto:hello@northwind.dev" },
        { title: "Privacy", body: "/privacy" },
      ],
    }),
  ];

  return config;
}
