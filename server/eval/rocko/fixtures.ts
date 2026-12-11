import type { AgentDeliverable } from "@shared/rocko";
import type { AgentRoute, PipelineId } from "../../lib/rocko/shared/events";

export interface EvalFixture {
  id: string;
  description: string;
  pipelines?: PipelineId[];
  message: string;
  userName?: string;
  history?: string[];
  search?: boolean;
  chat: (input: {
    index: number;
    stream: boolean;
    body: Record<string, unknown>;
  }) => {
    content: string;
    reasoning?: string;
    toolCalls?: { id: string; name: string; arguments: string }[];
  };
  decisions?: Record<string, unknown>;
  expect: {
    includes?: string[];
    excludes?: string[];
    format?: "markdown" | "code" | "visual";
    route?: AgentRoute;
    skill?: string;
    noRawScaffolding?: boolean;
    noRepeatedParagraph?: boolean;
    deliverable?: AgentDeliverable;
  };
}

const EMAIL_WITH_TYPO = [
  "Subject: Follow-up on our pitch deck",
  "",
  "Hi Sam,",
  "",
  "Thanks for taking the time last week. I attached the putch deck we discussed and would love your feedback on the seed round before Friday.",
  "",
  "Best,",
  "Harry",
].join("\n");

const MESSY_ITINERARY = [
  "```",
  "Root = Stack([",
  '  InlineHeader("Two Week Road Trip Across America", "Illustrative plan"),',
  '  ListBlock([ListItem("Day 1-2: New York City - Statue of Liberty, Central Park", "")])',
  '], "column", "l")',
  "```",
  "Helper definitions:",
  'Card = Card(children, "", "", "", "", "", "")',
  'InlineHeader = InlineHeader(heading="", description="")',
  "",
  "Final Answer:",
  "Two Week Road Trip Across America",
  "",
  "Day 1-2: New York City - Statue of Liberty, Central Park, Empire State Building.",
  "Day 3-4: Philadelphia - Independence Hall, Liberty Bell.",
  "Day 5-6: Washington DC - National Mall, Lincoln Memorial.",
  "",
  "Two Week Road Trip Across America",
  "",
  "Day 1-2: New York City - Statue of Liberty, Central Park, Empire State Building.",
  "Day 3-4: Philadelphia - Independence Hall, Liberty Bell.",
  "Day 5-6: Washington DC - National Mall, Lincoln Memorial.",
].join("\n");

const OPENUI_DASHBOARD = [
  'root = Stack([header, kpis, chartCard, detailCard], "column", "l")',
  'header = InlineHeader("Q4 Sales Dashboard", "Revenue and pipeline")',
  'kpis = OverviewCardBlock([kpi1, kpi2, kpi3], "grid", true)',
  'kpi1 = OverviewCardItem("revenue", IconText(Icon("circle-dollar-sign", "finance"), "neutral", "m", "Revenue", "QTD", false, "vertical"), MetricIndicatorInline("$1.24M", "vs $1.05M last quarter"))',
  'kpi2 = OverviewCardItem("deals", IconText(Icon("handshake", "people"), "neutral", "m", "Deals", "This quarter", false, "vertical"), MetricIndicatorInline("142", "target 120"))',
  'kpi3 = OverviewCardItem("win", IconText(Icon("target", "tools"), "neutral", "m", "Win Rate", "90 days", false, "vertical"), MetricIndicatorInline("38%", "up from 31%"))',
  "chartCard = Card([chartHeader, chart])",
  'chartHeader = CardHeader("Monthly Revenue", "January to June")',
  'chart = LineChart(["Jan", "Feb", "Mar", "Apr", "May", "Jun"], [series], "linear", "Month", "Revenue", 240)',
  'series = Series("Revenue", [120, 145, 138, 172, 190, 214])',
  "detailCard = Card([detailHeader, detailTable])",
  'detailHeader = CardHeader("Top Accounts", "By booked revenue")',
  'detailTable = Table([Col("Account", ["Northwind", "Contoso"]), Col("Revenue", [320, 284], "number")])',
].join("\n");

const VISUAL_JSON = JSON.stringify({
  title: "Q4 Sales Dashboard",
  subtitle: "Revenue and pipeline",
  kpis: [
    { label: "Revenue", value: "$1.24M", subtext: "vs $1.05M last quarter" },
    { label: "Deals", value: "142", subtext: "target 120" },
    { label: "Win rate", value: "38%", subtext: "up from 31%" },
  ],
  charts: [
    {
      type: "line",
      title: "Monthly Revenue",
      subtitle: "January to June",
      labels: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
      series: [{ name: "Revenue", values: [120, 145, 138, 172, 190, 214] }],
      yLabel: "Revenue",
    },
  ],
  table: {
    title: "Top Accounts",
    columns: [
      { label: "Account" },
      { label: "Revenue", type: "number" as const },
    ],
    rows: [
      ["Northwind", 320],
      ["Contoso", 284],
    ],
  },
});

export const FIXTURES: EvalFixture[] = [
  {
    id: "pitch-deck-email",
    description:
      "Email about a misspelled pitch deck. Deterministic typo scrubbing is small-model-era machinery; v8.5 fixes the input and trusts the writer instead.",
    pipelines: ["v1", "v2", "v3", "v4", "v6", "v7", "v7.5", "v8"],
    message:
      "Write a short email to my investor Sam about our putch deck and the seed round.",
    userName: "Harry Oakley",
    chat: () => ({ content: EMAIL_WITH_TYPO }),
    expect: {
      includes: ["pitch deck", "Subject:", "Sam"],
      excludes: ["putch"],
      format: "markdown",
      skill: "email",
      deliverable: "message",
      noRepeatedParagraph: true,
    },
  },
  {
    id: "itinerary-repetition",
    description:
      "Itinerary that v1 lets leak raw OpenUI, helper dumps and a repeated answer. The scaffolding strip and paragraph dedupe are small-model-era machinery; v8.5 drops both.",
    pipelines: ["v1", "v2", "v3", "v4", "v6", "v7", "v7.5", "v8"],
    message: "Plan a two week road trip across America.",
    userName: "Harry Oakley",
    chat: () => ({ content: MESSY_ITINERARY }),
    expect: {
      includes: ["Two Week Road Trip", "Day 1-2"],
      excludes: ["Helper definitions", "Root =", "root = Stack", "Final Answer:"],
      format: "markdown",
      skill: "itinerary",
      deliverable: "plan",
      noRawScaffolding: true,
      noRepeatedParagraph: true,
    },
  },
  {
    id: "factual-lookup",
    description: "A simple factual question about a public figure.",
    message: "What school does Prince William's son go to?",
    userName: "Harry Oakley",
    chat: () => ({
      content:
        "Prince George attends Lambrook School in Berkshire. The school sits on a 52-acre estate near Bracknell.",
    }),
    expect: {
      includes: ["Lambrook"],
      format: "markdown",
      route: "web",
      deliverable: "answer",
      noRepeatedParagraph: true,
    },
  },
  {
    id: "fact-file-profile",
    description: "A fact file built by the v7.5 dossier skill.",
    pipelines: ["v7.5"],
    message: "Build a fact file about Bernard Arnault, the LVMH chairman.",
    userName: "Harry Oakley",
    decisions: {
      skill: { type: "choice", choice: "fact-file", confidence: 0.96 },
      shape: { type: "choice", choice: "snapshot", confidence: 0.9 },
      evidence: { type: "choice", choice: "web_images", confidence: 0.9 },
      facts: {
        type: "text",
        text: "Role: Chairman of LVMH [1]\nNationality: French [1]\nSector: Luxury goods [1]\nKnown for: Building a global luxury group [1]\nKey company: LVMH [1]",
      },
      identity: {
        type: "text",
        text: "Bernard Arnault is a French businessman and the chairman of LVMH.",
      },
    },
    chat: () => ({
      content:
        "# Bernard Arnault\n\nBernard Arnault is a French businessman and the chairman of LVMH.\n\n## Why it matters\n\nHe leads one of the largest luxury groups in the world and has shaped the luxury sector for decades.\n\n## Background\n\nHe began his career in construction and later moved into luxury goods, assembling a portfolio of brands.\n\n## Key numbers\n\nThe supplied notes do not include a current net-worth figure, so no number is stated here.",
    }),
    expect: {
      includes: ["Bernard Arnault", "Why it matters"],
      excludes: ["Sources", "References"],
      format: "markdown",
      skill: "fact-file",
      deliverable: "document",
      noRepeatedParagraph: true,
    },
  },
  {
    id: "dashboard",
    description: "Dashboard with KPIs and a chart.",
    pipelines: ["v1", "v2", "v3", "v4", "v6", "v7"],
    message: "Build a sales dashboard with KPIs and charts for Q4.",
    chat: ({ stream }) =>
      stream ? { content: OPENUI_DASHBOARD } : { content: VISUAL_JSON },
    expect: {
      includes: ["root = Stack"],
      format: "visual",
      skill: "dashboard",
      deliverable: "visual",
      noRawScaffolding: false,
    },
  },
  {
    id: "simple-answer",
    description: "A direct short answer.",
    message: "What is a waitlist?",
    chat: () => ({
      content:
        "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand, collect emails and reward referrals before launch.",
    }),
    expect: {
      includes: ["queue", "demand"],
      format: "markdown",
      skill: "answer",
      deliverable: "answer",
      noRepeatedParagraph: true,
    },
  },
  {
    id: "reasoning-leak",
    description: "The first draft is analysis; v7.5 repairs it before delivery.",
    pipelines: ["v7", "v7.5"],
    message: "What is a waitlist?",
    chat: ({ index }) =>
      index === 0
        ? {
            content:
              "The user is asking what a waitlist is. We need to answer clearly. I should start with a definition and then explain the use.",
          }
        : {
            content:
              "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand, collect emails and reward referrals before launch.",
          },
    expect: {
      includes: ["queue", "demand"],
      excludes: ["The user is asking", "We need to", "I should start"],
      format: "markdown",
      skill: "answer",
      deliverable: "answer",
      noRepeatedParagraph: true,
    },
  },
  {
    id: "tool-cited-news",
    description:
      "v8.5 routes itself: the writer calls web_search, then answers with [1] and keeps its natural em dash.",
    pipelines: ["v8.5"],
    message: "What's the latest news about LVMH profits?",
    search: true,
    chat: ({ index }) =>
      index === 0
        ? {
            content: "",
            toolCalls: [
              {
                id: "call_1",
                name: "web_search",
                arguments: JSON.stringify({ query: "LVMH profits latest" }),
              },
            ],
          }
        : {
            content:
              "LVMH's profits are holding up across its luxury brands [1] — pricing power and a strong spirits arm keep the group ahead of the market.",
          },
    expect: {
      includes: ["LVMH", "[1]", "—"],
      excludes: ["Sources", "【"],
      format: "markdown",
    },
  },
  {
    id: "natural-tone",
    description:
      "v8.5 ships the model's own voice: conversational opener, em dash and a friendly closer all survive.",
    pipelines: ["v8.5"],
    message: "What is a waitlist?",
    chat: () => ({
      content:
        "Sure — a waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand and collect emails before launch.\n\nLet me know if you want tips on running one!",
    }),
    expect: {
      includes: ["Sure —", "Let me know"],
      excludes: ["【", "[Name]"],
      format: "markdown",
    },
  },
];
