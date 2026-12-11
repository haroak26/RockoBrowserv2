import test from "node:test";
import assert from "node:assert/strict";
import {
  WAITLIST_MAX_FIELDS,
  WAITLIST_MAX_FLOW_PAGES,
  defaultWaitlistConfig,
  defaultWaitlistFlow,
  normalizeWaitlistConfig,
  seedWaitlistFlow,
  waitlistConfigSchema,
  type WaitlistConfig,
} from "@shared/waitlist";

function configWithFields(): WaitlistConfig {
  const config = defaultWaitlistConfig("round");
  config.form.fields = [
    { key: "name", label: "Name", type: "text", required: false },
    { key: "email", label: "Email", type: "email", required: true },
    { key: "role", label: "Role", type: "select", required: false, options: ["Founder", "Engineer"] },
  ];
  return config;
}

test("flows are off by default and legacy configs stay single-page", () => {
  const config = defaultWaitlistConfig("round");
  assert.deepEqual(config.flow, defaultWaitlistFlow());
  assert.equal(waitlistConfigSchema.safeParse(config).success, true);

  const legacy = {
    template: "round",
    brand: { name: "Acme", logoUrl: null, accent: "#2E933C", theme: "light", font: "inter" },
    content: { eyebrow: "", headline: "Join", subheadline: "", ctaLabel: "Join", note: "" },
    form: { fields: [{ key: "email", label: "Email", type: "email", required: true }], showCount: true },
    success: { headline: "", body: "", showReferral: false },
    custom: { html: "", css: "", successHtml: "" },
  };
  const normalized = normalizeWaitlistConfig(legacy, "round");
  assert.equal(normalized.flow.enabled, false);
  assert.deepEqual(normalized.flow.pages, []);
  assert.equal(normalized.flow.progress, "bar");
  assert.equal(normalized.flow.backButton, true);
});

test("enabled flows keep one placement per field and append unplaced questions", () => {
  const config = configWithFields();
  const normalized = normalizeWaitlistConfig(
    {
      ...config,
      flow: {
        enabled: true,
        progress: "count",
        backButton: false,
        pages: [
          {
            id: "intro",
            kind: "welcome",
            eyebrow: "Welcome",
            title: "Before we start",
            body: "",
            fieldKeys: ["role", "missing", "role"],
          },
          {
            id: "finish",
            kind: "final",
            eyebrow: "",
            title: "Almost there",
            body: "",
            fieldKeys: ["email"],
          },
        ],
      },
    },
    "round",
  );

  assert.equal(normalized.flow.enabled, true);
  assert.equal(normalized.flow.progress, "count");
  assert.equal(normalized.flow.backButton, false);
  assert.deepEqual(normalized.flow.pages[0].fieldKeys, ["role"]);
  assert.equal(normalized.flow.pages[0].eyebrow, "Welcome");
  // `name` was not placed, so it joins the last page after `email`.
  assert.deepEqual(normalized.flow.pages[1].fieldKeys, ["email", "name"]);
});

test("an enabled flow with no pages grows pages that cover every field", () => {
  const config = configWithFields();
  const normalized = normalizeWaitlistConfig(
    { ...config, flow: { enabled: true, pages: [], progress: "bar", backButton: true } },
    "round",
  );
  assert.equal(normalized.flow.enabled, true);
  assert.ok(normalized.flow.pages.length >= 1);
  const placed = normalized.flow.pages.flatMap((page) => page.fieldKeys).sort();
  assert.deepEqual(placed, ["email", "name", "role"]);
});

test("page ids are sanitized and deduplicated, and unknown kinds fall back", () => {
  const normalized = normalizeWaitlistConfig(
    {
      ...configWithFields(),
      flow: {
        enabled: true,
        progress: "nonsense",
        backButton: true,
        pages: [
          { id: "Page One!", kind: "nonsense", fieldKeys: [] },
          { id: "Page One!", kind: "welcome", fieldKeys: [] },
        ],
      },
    },
    "round",
  );
  assert.equal(normalized.flow.progress, "bar");
  assert.equal(normalized.flow.pages[0].id, "page-one");
  assert.equal(normalized.flow.pages[0].kind, "question");
  assert.equal(normalized.flow.pages[1].id, "page-one-2");
  assert.equal(normalized.flow.pages[1].kind, "welcome");
});

test("flow pages and questions honour the caps", () => {
  const pages = Array.from({ length: WAITLIST_MAX_FLOW_PAGES + 5 }, (_, index) => ({
    id: `page-${index + 1}`,
    kind: "question",
    fieldKeys: [],
  }));
  const normalized = normalizeWaitlistConfig(
    {
      ...configWithFields(),
      flow: { enabled: true, progress: "bar", backButton: true, pages },
    },
    "round",
  );
  assert.equal(normalized.flow.pages.length, WAITLIST_MAX_FLOW_PAGES);

  const wide = normalizeWaitlistConfig(
    {
      ...configWithFields(),
      flow: {
        enabled: true,
        progress: "bar",
        backButton: true,
        pages: [
          {
            id: "wide",
            kind: "question",
            fieldKeys: [
              "name",
              "email",
              "role",
              ...Array.from({ length: WAITLIST_MAX_FIELDS }, (_, i) => `missing_${i}`),
            ],
          },
        ],
      },
    },
    "round",
  );
  assert.deepEqual(wide.flow.pages[0].fieldKeys, ["name", "email", "role"]);
});

test("the Custom template never runs a flow", () => {
  const normalized = normalizeWaitlistConfig(
    {
      ...configWithFields(),
      flow: seedWaitlistFlow(configWithFields()),
    },
    "custom",
  );
  assert.equal(normalized.flow.enabled, false);
  assert.ok(normalized.flow.pages.length > 0);
});

test("enabling a flow seeds one page with the current questions", () => {
  const config = configWithFields();
  const flow = seedWaitlistFlow(config);
  assert.equal(flow.enabled, true);
  assert.equal(flow.pages.length, 1);
  assert.deepEqual(flow.pages[0].fieldKeys, ["name", "email", "role"]);
  assert.equal(flow.pages[0].kind, "final");
});

test("config schema accepts valid flows and rejects broken ones", () => {
  const config = configWithFields();
  const { flow: _omitted, ...withoutFlow } = config;
  const defaulted = waitlistConfigSchema.safeParse(withoutFlow);
  assert.equal(defaulted.success, true);
  if (defaulted.success) {
    assert.deepEqual(defaulted.data.flow, defaultWaitlistFlow());
  }

  const valid = {
    ...config,
    flow: {
      enabled: true,
      progress: "bar",
      backButton: true,
      pages: [
        {
          id: "page-1",
          kind: "final",
          eyebrow: "",
          title: "Join",
          body: "",
          fieldKeys: ["name", "email", "role"],
        },
      ],
    },
  };
  assert.equal(waitlistConfigSchema.safeParse(valid).success, true);

  const badProgress = {
    ...valid,
    flow: { ...valid.flow, progress: "wheel" },
  };
  assert.equal(waitlistConfigSchema.safeParse(badProgress).success, false);

  const tooManyPages = {
    ...valid,
    flow: {
      ...valid.flow,
      pages: Array.from({ length: WAITLIST_MAX_FLOW_PAGES + 1 }, (_, index) => ({
        ...valid.flow.pages[0],
        id: `page-${index + 1}`,
      })),
    },
  };
  assert.equal(waitlistConfigSchema.safeParse(tooManyPages).success, false);
});
