import test from "node:test";
import assert from "node:assert/strict";
import {
  connectorWaitlistFields,
  connectorWaitlistSections,
  createWaitlistSchema,
  defaultWaitlistConfig,
  defaultWaitlistSection,
  normalizeWaitlistConfig,
  normalizeWaitlistTemplate,
  waitlistConfigSchema,
  waitlistSignupState,
  waitlistConfirmationCopy,
} from "@shared/waitlist";
import { parseCsv } from "../routes/waitlists";
import { canDeliverMail } from "../email";
import { PLAN_LIMITS, PLAN_TIERS } from "@shared/schema";

test("default config has no sections and validates", () => {
  const config = defaultWaitlistConfig("round");
  assert.deepEqual(config.sections, []);
  const parsed = waitlistConfigSchema.safeParse(config);
  assert.equal(parsed.success, true);
});

test("default sections carry starter copy for their type", () => {
  const features = defaultWaitlistSection("features", "abc");
  assert.equal(features.type, "features");
  assert.equal(features.id, "abc");
  assert.ok(features.items.length >= 2);

  const quote = defaultWaitlistSection("quote", "q1");
  assert.ok(quote.body.length > 0);
  assert.ok(quote.attribution.length > 0);
  assert.deepEqual(quote.items, []);
});

test("default sections use placeholder copy rather than fake data", () => {
  const stats = defaultWaitlistSection("stats", "s1");
  assert.ok(
    !stats.items.some((item) => /12,000|98%|3 weeks/.test(`${item.title} ${item.body}`)),
    "stats seeds must not look like real numbers",
  );

  const testimonials = defaultWaitlistSection("testimonials", "t1");
  assert.ok(
    !testimonials.items.some((item) => /Jane Cooper|Northwind|Helios|Acme Labs/.test(item.title)),
    "testimonial seeds must not use fake people",
  );

  const quote = defaultWaitlistSection("quote", "q1");
  assert.equal(quote.attribution, "Customer name");
});

test("legacy launch configs gain the default How it works section", () => {
  const legacy = {
    template: "launch",
    brand: { name: "Acme", logoUrl: null, accent: "#000000", theme: "light", font: "sans" },
    content: { eyebrow: "", headline: "Hi", subheadline: "", ctaLabel: "Join", note: "" },
    form: { fields: [{ key: "email", label: "Email", type: "email", required: true }], showCount: true },
    success: { headline: "", body: "", showReferral: false },
    custom: { html: "", css: "", successHtml: "" },
  };
  const normalized = normalizeWaitlistConfig(legacy, "launch");
  assert.equal(normalized.sections.length, 1);
  assert.equal(normalized.sections[0].id, "how-it-works");
  assert.equal(normalized.sections[0].type, "steps");
  assert.equal(normalized.sections[0].heading, "How it works");
  assert.equal(normalized.content.headline, "Hi");

  // Other templates still normalize to an empty list.
  assert.deepEqual(normalizeWaitlistConfig(legacy, "round").sections, []);
});

test("stored sections normalize unknown types, ids and array bounds", () => {
  const raw = {
    sections: [
      { type: "carousel", heading: "Unknown" },
      { id: "keep", type: "faq", heading: "Q", items: Array.from({ length: 12 }, (_, i) => ({ title: `Q${i}`, body: "" })) },
    ],
  };
  const normalized = normalizeWaitlistConfig(raw, "round");
  assert.equal(normalized.sections.length, 2);
  assert.equal(normalized.sections[0].type, "text");
  assert.equal(normalized.sections[0].id, "section-0");
  assert.equal(normalized.sections[1].type, "faq");
  assert.equal(normalized.sections[1].id, "keep");
  assert.equal(normalized.sections[1].items.length, 8);
});

test("legacy template ids resolve to their renamed replacement", () => {
  assert.equal(normalizeWaitlistTemplate("classic"), "round");
  assert.equal(normalizeWaitlistTemplate("ledger"), "round");
  assert.equal(normalizeWaitlistTemplate("atelier"), "launch");
  assert.equal(normalizeWaitlistTemplate("signal"), "launch");
  assert.equal(normalizeWaitlistTemplate("enterprise"), "launch");
  assert.equal(normalizeWaitlistTemplate("showcase"), "launch");
  assert.equal(normalizeWaitlistTemplate("custom"), "custom");
  assert.equal(normalizeWaitlistTemplate("launch"), "launch");
  assert.equal(normalizeWaitlistTemplate("nonsense"), "round");
  assert.equal(normalizeWaitlistTemplate(undefined), "round");
});

test("retired focus template resolves to Studio", () => {
  assert.equal(normalizeWaitlistTemplate("focus"), "studio");
  assert.equal(normalizeWaitlistTemplate("studio"), "studio");
  for (const template of ["round", "launch", "studio"] as const) {
    const config = defaultWaitlistConfig(template);
    assert.equal(config.template, template);
    assert.equal(waitlistConfigSchema.safeParse(config).success, true);
  }
});

test("legacy logos sections resolve to testimonials", () => {
  const normalized = normalizeWaitlistConfig(
    {
      sections: [
        {
          id: "l1",
          type: "logos",
          heading: "Trusted by",
          items: [{ title: "Acme Labs", body: "" }],
        },
      ],
    },
    "round",
  );
  assert.equal(normalized.sections[0].type, "testimonials");
  assert.equal(normalized.sections[0].items[0].title, "Acme Labs");
});

test("testimonial roles survive normalization", () => {
  const normalized = normalizeWaitlistConfig(
    {
      sections: [
        {
          id: "t1",
          type: "testimonials",
          items: [{ title: "Jane Cooper", body: "Great product.", role: "Founder, Northwind" }],
        },
      ],
    },
    "round",
  );
  assert.equal(normalized.sections[0].type, "testimonials");
  assert.equal(normalized.sections[0].items[0].role, "Founder, Northwind");
});

test("schema rejects duplicate field variables and unknown section types", () => {
  const config = defaultWaitlistConfig("launch");
  const duplicate = {
    ...config,
    form: {
      ...config.form,
      fields: [...config.form.fields, { key: "email", label: "Backup email", type: "email", required: false }],
    },
  };
  assert.equal(waitlistConfigSchema.safeParse(duplicate).success, false);

  const badSection = {
    ...config,
    sections: [{ id: "s1", type: "carousel", heading: "Nope", body: "", attribution: "", role: "", items: [] }],
  };
  assert.equal(waitlistConfigSchema.safeParse(badSection).success, false);
});

test("signup state respects draft, paused, closed and plan caps", () => {
  assert.equal(waitlistSignupState("draft", 0, 50), "draft");
  assert.equal(waitlistSignupState("paused", 0, 50), "paused");
  assert.equal(waitlistSignupState("closed", 0, 50), "closed");
  assert.equal(waitlistSignupState("closed", 0, null), "closed");
  assert.equal(waitlistSignupState("published", 49, 50), "open");
  assert.equal(waitlistSignupState("published", 50, 50), "full");
  assert.equal(waitlistSignupState("published", 500, null), "open");
});

test("mail transport detection decides when signups confirm instantly", () => {
  const saved = {
    resend: process.env.RESEND_API_KEY,
  };
  try {
    delete process.env.RESEND_API_KEY;
    assert.equal(canDeliverMail(), false);
    process.env.RESEND_API_KEY = "re_test";
    assert.equal(canDeliverMail(), true);
  } finally {
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    restore("RESEND_API_KEY", saved.resend);
  }
});

test("CSV import parser handles quotes, commas and CRLF", () => {
  const rows = parseCsv('email,name,field:company\r\nada@example.com,"Ada, L.",Lovelace Labs\r\n\r\n');
  assert.deepEqual(rows, [
    ["email", "name", "field:company"],
    ["ada@example.com", "Ada, L.", "Lovelace Labs"],
  ]);
  assert.deepEqual(parseCsv('a,b\n"say ""hi""",2'), [["a", "b"], ['say "hi"', "2"]]);
});

test("confirmation copy matches instant access and manual review", () => {
  const auto = waitlistConfirmationCopy({
    brandName: "Acme",
    community: { name: "Acme Builders", slug: "acme", status: "approved", approval: "on_join" },
  });
  assert.match(auto.title, /on the list/i);
  assert.doesNotMatch(auto.body, /gradually|letting people in/i);
  assert.match(auto.body, /membership is active/i);

  const manual = waitlistConfirmationCopy({
    brandName: "Acme",
    community: { name: "Acme Builders", slug: "acme", status: "pending", approval: "manual" },
  });
  assert.match(manual.title, /submitted/i);
  assert.match(manual.body, /as soon as there's a decision/i);

  const atLaunch = waitlistConfirmationCopy({
    brandName: "Acme",
    community: {
      name: "Acme Builders",
      slug: "acme",
      status: "pending",
      approval: "on_launch",
    },
  });
  assert.match(atLaunch.title, /on the list/i);
  assert.match(atLaunch.body, /opens access when it launches/i);

  const waitlistOnly = waitlistConfirmationCopy({ brandName: "Acme" });
  assert.match(waitlistOnly.title, /on the list/i);
  assert.match(waitlistOnly.body, /spot is saved/i);
});

test("connector waitlist input fills ids and guarantees an email field", () => {
  const parsed = createWaitlistSchema.safeParse({
    name: "Acme Beta",
    template: "round",
    content: { headline: "Join the beta" },
    sections: [{ type: "faq", heading: "FAQ", items: [{ title: "When?" }] }],
    fields: [{ key: "name", label: "Name" }],
  });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;

  const sections = connectorWaitlistSections(parsed.data.sections ?? []);
  assert.equal(sections[0].id, "section-1");
  assert.equal(sections[0].attribution, "");
  assert.equal(sections[0].items[0].body, "");

  const fields = connectorWaitlistFields(parsed.data.fields ?? []);
  assert.equal(fields[0].key, "email");
  assert.equal(fields[0].type, "email");
  assert.equal(fields[0].required, true);
  assert.equal(fields[1].key, "name");
});

test("connector waitlist input rejects duplicate field keys", () => {
  const parsed = createWaitlistSchema.safeParse({
    name: "Acme Beta",
    fields: [
      { key: "email", label: "Email" },
      { key: "email", label: "Email again" },
    ],
  });
  assert.equal(parsed.success, false);
});

test("members are unlimited on every plan", () => {
  for (const tier of PLAN_TIERS) {
    assert.equal(PLAN_LIMITS[tier].subscribers, "unlimited");
  }
});
