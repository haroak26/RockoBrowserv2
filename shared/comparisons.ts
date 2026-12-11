/**
 * Comparison articles and their shared facts.
 *
 * Pricing and product details were checked in November 2026. Keep the tone
 * direct and the claims narrow: competitors change, our pages should not
 * pretend otherwise. The article page and the comparison index both read
 * from this file so the copy cannot drift between routes.
 */

export type ComparisonSection = {
  heading: string;
  paragraphs: string[];
  points?: string[];
  quote?: string;
};

export type ComparisonRow = {
  label: string;
  waitimo: string;
  competitor: string;
};

export type Comparison = {
  slug: string;
  competitor: string;
  competitorUrl: string;
  /** Competitor mark shown in the card's circular logo badge. */
  logo: string;
  /** Brand accent used as a tint behind the logo. */
  accent: string;
  eyebrow: string;
  title: string;
  deck: string;
  published: string;
  readingTime: string;
  seoTitle: string;
  seoDescription: string;
  bestFor: string;
  shortVersion: {
    waitimo: string;
    them: string;
    pickThem: string;
  };
  intro: string[];
  sections: ComparisonSection[];
  rows: ComparisonRow[];
  verdict: string[];
};

export const COMPARISON_CHECKED = "November 2026";

export const COMPARISONS: Comparison[] = [
  {
    slug: "waitimo-vs-upvoty",
    competitor: "Upvoty",
    competitorUrl: "https://upvoty.com",
    logo: "/upvoty-logo.webp",
    accent: "#775EEB",
    eyebrow: "Rocko vs Upvoty",
    title: "Five years in the market. Five minutes in Claude.",
    deck: "Upvoty got here first. We will give it that. But the five-minute Claude look is hard to unsee: big purple buttons, over-bolded type and a card for everything.",
    published: "13 November 2026",
    readingTime: "6 min read",
    seoTitle: "Rocko vs Upvoty | Five Years in the Market, Five Minutes in Claude",
    seoDescription:
      "Upvoty has five years of feedback boards and no free plan. Rocko starts with the waitlist Upvoty does not have. An honest comparison of price, features and UI.",
    bestFor: "Teams that already have an audience and only need a feedback board.",
    shortVersion: {
      waitimo:
        "One workspace from waitlist to feedback to changelog, with a free plan and unlimited members.",
      them: "A mature feedback board with deep integrations, 20+ languages and no free plan.",
      pickThem:
        "You already have users, you only need a feedback portal, and $15/month is fine.",
    },
    intro: [
      "Upvoty has been around since 2019. That is roughly five years of feedback boards, roadmaps and changelogs. Rocko is the new kid, and we are not going to pretend five years of head start counts for nothing.",
      "But a head start only matters if you use it. Upvoty has clearly shipped a redesign in that time, and the result still has the classic five-minute Claude look: big purple buttons, over-bolded headings and rounded cards inside rounded cards. It is not a bad interface. It is just the design equivalent of a first draft.",
      "More importantly, Upvoty starts at feedback. If you are pre-launch, you do not have feedback yet. You have a waitlist, a link, and a hope.",
    ],
    sections: [
      {
        heading: "Where Upvoty actually wins",
        paragraphs: [
          "Credit where it is due: Upvoty is a mature feedback product. It has public boards, voting, a roadmap, a changelog on higher plans, moderation, tags, segmentation, email digests and integrations with Slack, Intercom, Jira, Linear and plenty more.",
          "It also supports 20+ languages and unlimited tracked users on every plan. If the job is to run a feedback portal for a product that already has customers, Upvoty has the checklist covered.",
        ],
        points: [
          "Mature feedback workflows and moderation",
          "20+ languages and an established integrations catalogue",
          "Unlimited tracked users on every plan",
        ],
      },
      {
        heading: "The five-minute Claude look",
        paragraphs: [
          "This is not an age thing. Upvoty has had years to iterate, and it has iterated. The interface still has the unmistakable shape of a five-minute Claude build: a big purple primary button, headings that are bold because bold is easier than hierarchy, and rounded cards inside rounded cards.",
          "It is not broken. It is just the design equivalent of accepting the first answer. A feedback tool people stare at every day deserves a point of view, and the first answer rarely has one.",
        ],
        quote: "Big purple buttons are not a design system. They are a vibe.",
      },
      {
        heading: "The waitlist-shaped hole",
        paragraphs: [
          "Upvoty assumes you already have users. That is fine for a product with customers and a queue of feature requests. It is not fine for a product that has not launched.",
          "Rocko starts one step earlier. You publish a waitlist, collect emails with double opt-in, run referrals and rewards, then give the same members a feedback board, roadmap and changelog. The first hundred people who join are the same people who tell you what to build.",
          "No migration, no second list, no awkward \"now let us move everyone to the feedback tool\" conversation.",
        ],
        points: [
          "Waitlist pages with double opt-in",
          "Referral links and rewards",
          "One member base across the waitlist, board and releases",
        ],
      },
      {
        heading: "Pricing is where the head start gets expensive",
        paragraphs: [
          "Upvoty has no free plan. You get a 14-day trial, then Power at $15/month, Super at $25/month and Hyper at $49/month. Unlimited tracked users are genuinely good. But the changelog starts on Super, and API and MCP access start on Hyper.",
          "Rocko is free forever with one waitlist, one community and unlimited members. Basic is $10/month with five waitlists, boards, API and MCP. Business is $30/month with unlimited waitlists, a custom domain and no Rocko branding.",
        ],
      },
      {
        heading: "Which one should you use?",
        paragraphs: [
          "If you already have an audience and only need a feedback board with a roadmap, Upvoty is a solid, mature choice. If you are still trying to get the audience, Rocko starts before the feedback exists and keeps the same people through launch.",
          "Upvoty spent five years building a feedback tool. We spent our time building the thing that comes before it. Pick the one that matches where your product actually is.",
        ],
      },
    ],
    rows: [
      { label: "Free plan", waitimo: "Free forever", competitor: "No free plan" },
      { label: "Entry price", waitimo: "$0", competitor: "$15/month after a 14-day trial" },
      { label: "Waitlist and referrals", waitimo: "Built in", competitor: "Not offered" },
      { label: "Feedback board", waitimo: "Included", competitor: "Included" },
      { label: "Public roadmap", waitimo: "Included", competitor: "Included" },
      { label: "Changelog", waitimo: "Included", competitor: "Super plan and up" },
      { label: "API and MCP", waitimo: "Basic, $10/month", competitor: "Hyper, $49/month" },
      { label: "Member limit", waitimo: "Unlimited on every plan", competitor: "Unlimited tracked users" },
      {
        label: "Interface",
        waitimo: "Designed as one product",
        competitor: "The five-minute Claude look",
      },
    ],
    verdict: [
      "Yes, Upvoty has five years on us. We would rather be late and look like ourselves.",
      "If you need a feedback board for users you already have, Upvoty is capable. If you need to find those users first, start with Rocko.",
    ],
  },
  {
    slug: "waitimo-vs-canny",
    competitor: "Canny",
    competitorUrl: "https://canny.io",
    logo: "/canny-logo.png",
    accent: "#525DF9",
    eyebrow: "Rocko vs Canny",
    title: "Canny collects feedback. We collect the people who have it.",
    deck: "Canny is one of the best feedback boards out there. It is also the wrong first tool if nobody has signed up yet.",
    published: "13 November 2026",
    readingTime: "5 min read",
    seoTitle: "Rocko vs Canny | Collect the People Before the Feedback",
    seoDescription:
      "Canny is a strong feedback board with tracked-user pricing. Rocko adds the waitlist and referrals Canny does not, with unlimited members on every plan.",
    bestFor: "Established products with a steady flow of customer feedback.",
    shortVersion: {
      waitimo:
        "The launch loop: waitlist, referrals, feedback, roadmap and changelog in one workspace.",
      them: "A polished feedback board with AI capture, deduplication and a mature roadmap.",
      pickThem:
        "You are post-launch, feedback volume is high, and you want a dedicated feedback suite.",
    },
    intro: [
      "Canny is the tool people name when they say \"we should get a feedback board\". It has earned that. Votes, comments, roadmaps, changelogs, AI capture, deduplication and integrations with the tools product teams already use.",
      "Rocko is not trying to out-Canny Canny on feedback depth. We are trying to solve the part before the board: getting the first members, learning what they want, and then giving them a place to say it.",
    ],
    sections: [
      {
        heading: "Where Canny wins",
        paragraphs: [
          "Canny is excellent at what it was built for. It captures feedback from support, sales and your own app, deduplicates requests, tracks votes and gives you a roadmap your customers can follow. The free plan includes 25 tracked users and unlimited feedback, which is a fair way to try it.",
          "If you already have a product with active users, Canny gives you a more mature feedback workflow than we do. We are not going to argue with that.",
        ],
        points: [
          "AI capture and duplicate detection",
          "Mature voting, commenting and prioritisation",
          "A feedback portal your customers already understand",
        ],
      },
      {
        heading: "The tracked-user meter",
        paragraphs: [
          "Canny's free plan covers 25 tracked users. Pro starts at $79/month billed yearly, or $99 monthly, for 100 tracked users and climbs in tiers as more people post, vote or comment. A tracked user is anyone associated with feedback, not just a seat.",
          "That model makes sense for a feedback company. It also means your bill grows as your audience engages. Rocko includes unlimited members on every plan, including Free. You pay for surfaces and capacity, not for people caring.",
        ],
        quote: "Paying more when more people talk to you is an odd incentive for a feedback tool.",
      },
      {
        heading: "The first step is not a feedback board",
        paragraphs: [
          "Canny assumes you have users. Before launch, you do not. You have a link, a landing page, and a list of people who might care. That is a waitlist problem, not a feedback problem.",
          "Rocko starts with a waitlist page and double opt-in, adds referral links and rewards, then carries the same members into a feedback board, roadmap and changelog. When someone asks for a feature, they are already a member. When you ship it, they are already in the room.",
        ],
        points: [
          "Collect and confirm signups before launch",
          "Reward the members who bring more members",
          "Turn the same list into a feedback community",
        ],
      },
      {
        heading: "A loop, not a destination",
        paragraphs: [
          "The strongest part of Rocko is not any single surface. It is the handoff. A member joins the waitlist, votes on an idea, watches it move across the roadmap, and gets told when it ships. One account, one list, one loop.",
          "Canny is a destination for feedback. Rocko is the loop that gets people there in the first place.",
        ],
      },
      {
        heading: "Which one should you use?",
        paragraphs: [
          "Pick Canny if you are post-launch, feedback volume is high, and you want a dedicated feedback suite with AI capture and mature prioritisation. Pick Rocko if you are pre-launch or launching, and you want the waitlist and the feedback board to share the same members.",
          "Both are good at different moments. The mistake is buying the board before you have the audience.",
        ],
      },
    ],
    rows: [
      { label: "Free plan", waitimo: "Free forever, unlimited members", competitor: "Free, 25 tracked users" },
      { label: "Paid entry", waitimo: "$10/month", competitor: "Pro from $79/month billed yearly" },
      { label: "Pricing basis", waitimo: "Flat plans", competitor: "Tracked users" },
      { label: "Waitlist and referrals", waitimo: "Built in", competitor: "Not offered" },
      { label: "Feedback board", waitimo: "Included", competitor: "Included" },
      { label: "Roadmap and changelog", waitimo: "Included", competitor: "Included" },
      { label: "AI triage", waitimo: "Arc Triage", competitor: "Canny Autopilot" },
    ],
    verdict: [
      "Canny is a better feedback board than a launch tool. Rocko is a better launch tool that also does feedback.",
      "If your product already has a queue of users asking for things, Canny is a safe choice. If you are still building the queue, start earlier.",
    ],
  },
  {
    slug: "waitimo-vs-featurebase",
    competitor: "Featurebase",
    competitorUrl: "https://www.featurebase.app",
    logo: "/featurebase-logo.png",
    accent: "#3B5BFF",
    eyebrow: "Rocko vs Featurebase",
    title: "Featurebase sells the helpdesk. We get you someone to help.",
    deck: "Featurebase is an all-in-one support suite. Rocko is the layer before support: the waitlist, the first members, and the feedback that tells you what to build.",
    published: "13 November 2026",
    readingTime: "5 min read",
    seoTitle: "Rocko vs Featurebase | The Front Door, Not the Helpdesk",
    seoDescription:
      "Featurebase bundles feedback, helpdesk, live chat and surveys. Rocko focuses on the launch loop: waitlist, referrals, feedback and releases in one place.",
    bestFor: "Support-heavy teams that want feedback and helpdesk in one subscription.",
    shortVersion: {
      waitimo:
        "A focused launch loop: waitlist, referrals, feedback, roadmap and changelog for one price.",
      them: "A broad support suite: feedback, helpdesk, live chat, help centre, surveys and changelog.",
      pickThem:
        "You already run support and want feedback sitting next to the helpdesk.",
    },
    intro: [
      "Featurebase is a lot of product. Feedback boards, a help desk, live chat, a help centre, surveys, an AI support agent, a roadmap and a changelog, all under one roof. For a support-heavy team, that bundling is the point.",
      "Rocko is deliberately smaller. We do the launch loop: collect members, learn what they want, publish what ships. If you need a helpdesk, Featurebase is a serious option. If you need your first hundred users, you need a front door first.",
    ],
    sections: [
      {
        heading: "Where Featurebase wins",
        paragraphs: [
          "Featurebase is a strong choice when support and feedback belong together. A customer complains in chat, the conversation becomes a feedback post, the post joins a roadmap, and the fix goes out as a changelog entry. That is a clean story.",
          "The free plan includes one seat, and paid plans add the helpdesk, AI support and integrations. If your team already lives in a support inbox, Featurebase removes a tool rather than adding one.",
        ],
        points: [
          "Feedback, helpdesk, live chat and surveys in one place",
          "AI support and automatic translations",
          "A credible free plan for a solo founder",
        ],
      },
      {
        heading: "Seat pricing versus member pricing",
        paragraphs: [
          "Featurebase charges per seat. Growth is $29 per seat per month billed yearly, or $37 monthly. Professional is $59 per seat on the same basis, with Enterprise above that. End users are not charged, which is fair.",
          "Rocko charges for the plan, not the team. Free is free forever with one waitlist, one community and unlimited members. Basic is $10/month and Business is $30/month. If you have a small team and a large audience, both models can work. If you want the waitlist and referrals included, only one of them does.",
        ],
        quote: "Breadth is useful. It is also how you end up paying for a helpdesk before you have a support ticket.",
      },
      {
        heading: "Support starts after launch",
        paragraphs: [
          "A helpdesk assumes people are already using your product and need help. That is a good assumption for an established product. It is a strange one for a team that has not launched yet.",
          "Rocko starts before the ticket. A waitlist collects the first members, referrals bring their friends, and the feedback board gives those members a place to shape the roadmap. Support can come later, when there is something to support.",
        ],
        points: [
          "Waitlist pages and double opt-in",
          "Referral rewards that work before launch",
          "Feedback, roadmap and changelog from the same member base",
        ],
      },
      {
        heading: "One loop or five modules",
        paragraphs: [
          "Featurebase gives you a lot of surface area. That is the right call if you need all of it. But every module is something to configure, brand and keep tidy.",
          "Rocko is one loop with fewer decisions. Publish the waitlist, collect members, read the feedback, move the roadmap, ship the release. If that is the whole job, you do not need a suite.",
        ],
      },
      {
        heading: "Which one should you use?",
        paragraphs: [
          "Pick Featurebase if you are already running support and want feedback, chat, help centre and surveys in one subscription. Pick Rocko if you are launching, want a waitlist with referrals, and want the same members to shape what you build next.",
          "One is a support suite. The other is a launch tool. Choose the job you actually have.",
        ],
      },
    ],
    rows: [
      { label: "Free plan", waitimo: "Free forever, unlimited members", competitor: "Free, 1 seat" },
      { label: "Paid entry", waitimo: "$10/month", competitor: "Growth at $29/seat/month billed yearly" },
      { label: "Pricing basis", waitimo: "Flat plans", competitor: "Per seat" },
      { label: "Waitlist and referrals", waitimo: "Built in", competitor: "Not offered" },
      { label: "Feedback board", waitimo: "Included", competitor: "Included" },
      { label: "Helpdesk and live chat", waitimo: "Not the job", competitor: "Included" },
      { label: "Roadmap and changelog", waitimo: "Included", competitor: "Included" },
    ],
    verdict: [
      "Featurebase is the better choice if you need a helpdesk and feedback in the same place. Rocko is the better choice if the helpdesk is still a future problem.",
      "Start with the front door. You can always add the support desk later.",
    ],
  },
  {
    slug: "waitimo-vs-uservoice",
    competitor: "UserVoice",
    competitorUrl: "https://www.uservoice.com",
    logo: "/uservoice-logo.png",
    accent: "#FF6721",
    eyebrow: "Rocko vs UserVoice",
    title: "$12,000 a year is a lot to pay for a feedback board.",
    deck: "UserVoice is enterprise feedback software with an enterprise sales process. Rocko is a free place to find out if anyone wants what you are building.",
    published: "13 November 2026",
    readingTime: "5 min read",
    seoTitle: "Rocko vs UserVoice | $12,000 a Year vs Free",
    seoDescription:
      "UserVoice starts at $12,000 a year and requires a demo. Rocko starts free, includes a waitlist and unlimited members, and is built for launch-stage products.",
    bestFor: "Large organisations with formal feedback programmes and procurement.",
    shortVersion: {
      waitimo: "Free to start, no demo, and a waitlist included.",
      them: "Enterprise feedback software with segmentation, admin controls and a sales-led contract.",
      pickThem:
        "You have a procurement process, a large customer base and a formal feedback programme.",
    },
    intro: [
      "UserVoice is the grown-up option. It is built for organisations that have product teams, revenue teams, security reviews and a procurement process. That is a real job, and UserVoice does it.",
      "Rocko is for the part before the org chart. You have an idea, a landing page and maybe a handful of early signups. You need to know what to build next, not schedule a demo.",
    ],
    sections: [
      {
        heading: "Where UserVoice wins",
        paragraphs: [
          "UserVoice is built for large organisations coordinating feedback across teams. Segmentation, admin workflows, managed programmes and enterprise controls are the point. If you need a vendor that can pass procurement, UserVoice is in that conversation.",
          "It is not trying to be a lightweight launch tool. It is trying to be the system a big company runs its feedback programme on. That is a different product with a different buyer.",
        ],
        points: [
          "Enterprise feedback programmes and segmentation",
          "Admin controls and managed onboarding",
          "A vendor built for procurement and large teams",
        ],
      },
      {
        heading: "The $12,000 starting line",
        paragraphs: [
          "UserVoice pricing starts at $12,000 per year for Launch, which includes 20 admins. Business starts at $22,000 per year for 50 admins, and Enterprise is custom. There is no free plan, and the trial runs for 30 days after a demo.",
          "Rocko is free forever with one waitlist, one community and unlimited members. Basic is $10/month and Business is $30/month. The gap is not a discount. It is a different market.",
        ],
        quote: "You do not need a procurement process to find out if your idea has legs.",
      },
      {
        heading: "No waitlist, no launch loop",
        paragraphs: [
          "UserVoice starts at feedback from existing customers. It assumes you have a customer base, a support organisation and a product team ready to act on what they hear.",
          "Rocko starts before that. A waitlist collects the first members, referrals bring more, and the feedback board gives those members a place to shape the roadmap. The same people stay through launch and into the changelog.",
        ],
        points: [
          "Collect and confirm early signups",
          "Reward referrals before launch",
          "Close the loop when a request ships",
        ],
      },
      {
        heading: "Enterprise is a feature, not a default",
        paragraphs: [
          "If you need SAML, a custom DPA, a dedicated success manager and a contract that satisfies legal, UserVoice is built for you. That is worth paying for at the right company.",
          "If you need to publish a waitlist this afternoon and learn from your first hundred users this month, enterprise software is not the constraint you need. Start smaller, then grow into the bigger tool if you need it.",
        ],
      },
      {
        heading: "Which one should you use?",
        paragraphs: [
          "Pick UserVoice if you are a large organisation with a formal feedback programme and a procurement process. Pick Rocko if you are launching, testing an idea, or running a product that needs the waitlist and feedback loop without the contract.",
          "One sells certainty to enterprises. The other gives early teams a place to start.",
        ],
      },
    ],
    rows: [
      { label: "Free plan", waitimo: "Free forever", competitor: "No free plan" },
      { label: "Entry price", waitimo: "$0", competitor: "From $12,000/year" },
      { label: "Buying process", waitimo: "Sign up and go", competitor: "Demo and sales call" },
      { label: "Waitlist and referrals", waitimo: "Built in", competitor: "Not offered" },
      { label: "Feedback board", waitimo: "Included", competitor: "Included" },
      { label: "Roadmap and changelog", waitimo: "Included", competitor: "Included" },
      { label: "Enterprise controls", waitimo: "Not the focus", competitor: "Built for enterprise" },
    ],
    verdict: [
      "UserVoice is a serious tool for serious organisations. Rocko is a serious tool for the part where you are still figuring out if you have an organisation.",
      "If you need the enterprise contract, buy it. If you need your first hundred users, start free.",
    ],
  },
];

export const COMPARISON_OVERVIEW: {
  tool: string;
  bestFor: string;
  freePlan: string;
  entryPrice: string;
  waitlist: string;
  to?: string;
}[] = [
  {
    tool: "Rocko",
    bestFor: "Launch-stage products that need a waitlist and a feedback loop.",
    freePlan: "Yes, free forever",
    entryPrice: "$0, paid from $10/month",
    waitlist: "Yes",
  },
  {
    tool: "Upvoty",
    bestFor: "Mature feedback boards for existing audiences.",
    freePlan: "No, 14-day trial",
    entryPrice: "$15/month",
    waitlist: "No",
    to: "/compare/waitimo-vs-upvoty",
  },
  {
    tool: "Canny",
    bestFor: "High-volume feedback with AI capture and prioritisation.",
    freePlan: "Yes, 25 tracked users",
    entryPrice: "$0, Pro from $79/month billed yearly",
    waitlist: "No",
    to: "/compare/waitimo-vs-canny",
  },
  {
    tool: "Featurebase",
    bestFor: "Support-heavy teams that want feedback and helpdesk together.",
    freePlan: "Yes, 1 seat",
    entryPrice: "$0, paid from $29/seat/month billed yearly",
    waitlist: "No",
    to: "/compare/waitimo-vs-featurebase",
  },
  {
    tool: "UserVoice",
    bestFor: "Large organisations with formal feedback programmes.",
    freePlan: "No, demo and trial",
    entryPrice: "From $12,000/year",
    waitlist: "No",
    to: "/compare/waitimo-vs-uservoice",
  },
];

export function comparisonFor(slug: string): Comparison | undefined {
  return COMPARISONS.find((comparison) => comparison.slug === slug);
}
