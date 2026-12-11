import assert from "node:assert/strict";
import test from "node:test";
import { formatUserDate, normalizeUserDates, todayUserDate } from "@shared/dates";
import { planEvidenceWave } from "../lib/rocko/v12/evidence";
import { cleanAnswer, mergeContinuation } from "../lib/rocko/v11/engine/hygiene";

test("v12.5 formats dates as dd/mm/yy with the year last", () => {
  assert.equal(formatUserDate(new Date("2026-11-21T09:30:00Z")), "21/11/26");
  assert.equal(formatUserDate(new Date("2027-01-03T00:00:00Z")), "03/01/27");
  assert.equal(formatUserDate(new Date("2026-03-05T00:00:00Z")), "05/03/26");
  assert.match(todayUserDate(new Date("2026-11-21T09:30:00Z")), /^21\/11\/26$/);
});

test("v12.5 normalizes user-facing dates without mangling code or versions", () => {
  assert.equal(
    normalizeUserDates("As of 2026-11-21, the lineup changed."),
    "As of 21/11/26, the lineup changed.",
  );
  assert.equal(
    normalizeUserDates("Released on 2026-11-17T10:00:00Z."),
    "Released on 17/11/26T10:00:00Z.",
  );
  assert.equal(
    normalizeUserDates("It shipped on 17 November 2026 and 2026-12-01."),
    "It shipped on 17/11/26 and 01/12/26.",
  );
  assert.equal(
    normalizeUserDates("November 17, 2026 was the date."),
    "17/11/26 was the date.",
  );
  assert.equal(normalizeUserDates("Version 2026-11 stays untouched."), "Version 2026-11 stays untouched.");
  assert.equal(
    normalizeUserDates("`2026-11-21` and ```\n2026-11-21\n``` stay."),
    "`2026-11-21` and ```\n2026-11-21\n``` stay.",
  );
  assert.equal(
    normalizeUserDates("See https://example.com/2026-11-21/report"),
    "See https://example.com/2026-11-21/report",
  );
});

test("v12.5 strips per-item source lists without touching real sentences", () => {
  const cleaned = cleanAnswer(
    [
      "Gemini 4 Carbon leads the lineup [2].",
      "Sources: [29, 24, 2]",
      "- **Sources:** [3]",
      "Sources: [1] show the release date, so this sentence stays.",
    ].join("\n"),
  );
  assert.equal(cleaned.includes("Sources: [29"), false);
  assert.equal(cleaned.includes("**Sources:** [3]"), false);
  assert.match(cleaned, /Sources: \[1\] show the release date/);
});

test("v12.5 continuation drops paragraphs repeated from the draft", () => {
  const first =
    "Tea spread along trade routes because it kept well and became part of everyday hospitality across many regions and social classes.";
  const second =
    "By the nineteenth century, plantations and fast clippers turned tea into a global commodity with standardised grading and auctions.";
  const third =
    "Modern tea culture combines those older rituals with industrial blending, ready-to-drink formats and a growing speciality market.";
  const merged = mergeContinuation(`${first}\n\n${second}`, `${first}\n\n${third}`);
  assert.equal(merged.split(first).length - 1, 1);
  assert.match(merged, /Modern tea culture/);
});

test("v12.5 plans a comparison follow-up search when the first wave only gathered sides", () => {
  const wave = planEvidenceWave({
    prompt: "What are the latest OpenAI models and how do they compare to the previous generation?",
    queries: ["latest OpenAI models", "older OpenAI generation"],
    sources: [
      {
        title: "OpenAI model cards",
        url: "https://example.com/openai",
        excerpt: "GPT-6.2 Astra and Sol replace the older GPT-6.1 family.",
      },
    ],
    findings:
      "Latest: GPT-6.2 Astra and Sol. Older: GPT-6.1 and GPT-5.",
    stage: "compare",
    today: new Date("2026-11-21T00:00:00Z"),
  });
  assert.ok(wave);
  assert.ok(
    wave.queries.some((query) => /compar/i.test(query)),
    wave.queries.join(" | "),
  );
});

test("v12.5 forces an explicitly comparative query in the compare stage", () => {
  const wave = planEvidenceWave({
    prompt: "Compare the latest iPhone and Samsung Galaxy flagship.",
    queries: ["latest iPhone", "latest Samsung Galaxy"],
    sources: [
      {
        title: "iPhone vs Galaxy comparison",
        url: "https://example.com/compare",
        excerpt: "The two flagships differ on price, battery and performance.",
      },
      {
        title: "Samsung Galaxy review",
        url: "https://example.com/samsung",
        excerpt: "Review of the newest Galaxy flagship.",
      },
    ],
    stage: "compare",
    today: new Date("2026-11-21T00:00:00Z"),
    requireComparisonQuery: true,
  });
  assert.ok(wave);
  assert.match(wave.queries.join(" | "), /compar|vs|benchmark/i);
});

test("v12.5 does not spend another search when the evidence already covers every side", () => {
  const wave = planEvidenceWave({
    prompt: "What are the latest OpenAI models and how do they compare to the previous generation?",
    queries: [
      "latest OpenAI models 2026",
      "OpenAI previous generation models",
      "OpenAI latest vs previous generation comparison",
    ],
    sources: [
      {
        title: "OpenAI comparison: GPT-6.2 vs GPT-6.1",
        url: "https://example.com/openai",
        excerpt: "OpenAI compares GPT-6.2 Astra with the older GPT-6.1 and GPT-5.",
      },
    ],
    findings:
      "OpenAI's latest GPT-6.2 models are faster than GPT-6.1 on coding benchmarks.",
    stage: "compare",
    today: new Date("2026-11-21T00:00:00Z"),
    requireComparisonQuery: true,
  });
  assert.equal(wave, null);
});

test("v12.5 adds queries for uncovered named entities in multi-lab research", () => {
  const wave = planEvidenceWave({
    prompt: "Find the latest AI models from Anthropic and OpenAI and compare them.",
    queries: ["latest Anthropic models 2026"],
    sources: [
      {
        title: "Anthropic model release",
        url: "https://example.com/anthropic",
        excerpt: "Anthropic announced a new flagship model.",
      },
    ],
    stage: "research",
    today: new Date("2026-11-21T00:00:00Z"),
  });
  assert.ok(wave);
  assert.ok(
    wave.queries.some((query) => /openai/i.test(query)),
    wave.queries.join(" | "),
  );
});
