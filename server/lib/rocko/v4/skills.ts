import type { AgentDeliverable } from "@shared/rocko";

export type SkillCategory =
  | "general"
  | "communication"
  | "writing"
  | "research"
  | "planning"
  | "creative"
  | "technical";

export interface V4Skill {
  id: string;
  label: string;
  category: SkillCategory;
  description: string;
  keywords: string[];
  instructions: string;
  output: AgentDeliverable;
  research: boolean;
}

export const V4_SKILLS: V4Skill[] = [
  {
    id: "general-answer",
    label: "General answer",
    category: "general",
    description: "Answer, explain or advise when no specialised skill fits.",
    keywords: [],
    instructions:
      "Answer the request directly. Lead with the answer, then only the detail that changes the decision.",
    output: "answer",
    research: false,
  },
  {
    id: "email-writer",
    label: "Email writer",
    category: "communication",
    description: "Draft or reply to an email with a subject line and sign-off.",
    keywords: [
      "email",
      "e mail",
      "write an email",
      "draft an email",
      "reply to",
      "respond to",
      "inbox",
      "subject line",
    ],
    instructions:
      "Write the finished email with a subject line, greeting, short body, clear ask and sign-off.",
    output: "message",
    research: false,
  },
  {
    id: "message-writer",
    label: "Message writer",
    category: "communication",
    description: "Write a short chat, Slack, SMS or direct message.",
    keywords: [
      "message",
      "text message",
      "slack",
      "whatsapp",
      "dm",
      "direct message",
      "chat message",
      "note to",
    ],
    instructions:
      "Write the finished short message in the user's voice with one clear ask or next step.",
    output: "message",
    research: false,
  },
  {
    id: "follow-up-writer",
    label: "Follow-up writer",
    category: "communication",
    description: "Write a follow-up after a meeting, pitch or application.",
    keywords: [
      "follow up",
      "followup",
      "checking in",
      "touch base",
      "circle back",
      "after the meeting",
      "after our call",
      "nudge",
    ],
    instructions:
      "Write a concise follow-up that references the prior conversation and ends with one clear next step.",
    output: "message",
    research: false,
  },
  {
    id: "cold-outreach",
    label: "Cold outreach",
    category: "communication",
    description: "Write cold emails or LinkedIn outreach that get replies.",
    keywords: [
      "cold email",
      "cold outreach",
      "linkedin message",
      "prospect",
      "outreach",
      "lead",
      "pitch to",
      "introduce myself",
    ],
    instructions:
      "Write personalised cold outreach with a specific reason to reply, proof and a low-friction ask.",
    output: "message",
    research: false,
  },
  {
    id: "cover-letter",
    label: "Cover letter",
    category: "communication",
    description: "Tailor a cover letter or job application message.",
    keywords: [
      "cover letter",
      "application letter",
      "applying for",
      "job application",
      "apply for a role",
      "hiring manager",
    ],
    instructions:
      "Write a tailored cover letter with role fit, concrete proof and a clear close.",
    output: "message",
    research: false,
  },
  {
    id: "resume-writer",
    label: "Resume writer",
    category: "communication",
    description: "Write or improve resume bullets, summaries and CVs.",
    keywords: [
      "resume",
      "cv",
      "curriculum vitae",
      "bullet point",
      "work experience",
      "achievement",
      "job history",
    ],
    instructions:
      "Rewrite resume content with strong verbs, measurable outcomes and role-relevant keywords.",
    output: "document",
    research: false,
  },
  {
    id: "apology-writer",
    label: "Apology writer",
    category: "communication",
    description: "Write a sincere apology or service recovery message.",
    keywords: [
      "apology",
      "apologise",
      "apologize",
      "say sorry",
      "service recovery",
      "make it right",
      "own the mistake",
    ],
    instructions:
      "Write a sincere apology that names the impact, takes responsibility and states the fix.",
    output: "message",
    research: false,
  },
  {
    id: "complaint-letter",
    label: "Complaint letter",
    category: "communication",
    description: "Write a complaint, claim or escalation with a clear remedy.",
    keywords: [
      "complaint",
      "complain",
      "claim",
      "refund",
      "escalate",
      "unacceptable",
      "bad service",
      "warranty",
    ],
    instructions:
      "Write a firm, factual complaint with the timeline, impact and the specific remedy requested.",
    output: "message",
    research: false,
  },
  {
    id: "negotiation-message",
    label: "Negotiation writer",
    category: "communication",
    description: "Write negotiation messages, counter-offers and salary asks.",
    keywords: [
      "negotiate",
      "negotiation",
      "counter offer",
      "salary",
      "raise",
      "compensation",
      "terms",
      "discount",
    ],
    instructions:
      "Write a calm negotiation message with a clear position, justification and room to agree.",
    output: "message",
    research: false,
  },
  {
    id: "customer-support",
    label: "Customer support",
    category: "communication",
    description: "Write help-desk replies, FAQ answers and customer updates.",
    keywords: [
      "customer support",
      "support reply",
      "help desk",
      "ticket",
      "faq",
      "customer question",
      "troubleshoot",
      "user issue",
    ],
    instructions:
      "Write a support reply that acknowledges the issue, gives the next step and sets expectations.",
    output: "message",
    research: false,
  },
  {
    id: "meeting-request",
    label: "Meeting request",
    category: "communication",
    description: "Write meeting invites, scheduling notes and reschedule messages.",
    keywords: [
      "meeting request",
      "schedule a meeting",
      "book a call",
      "availability",
      "calendar invite",
      "reschedule",
      "meet next week",
    ],
    instructions:
      "Write a short scheduling message with the purpose, options and expected duration.",
    output: "message",
    research: false,
  },
  {
    id: "social-post",
    label: "Social post",
    category: "writing",
    description: "Write LinkedIn, X, Instagram or Threads posts.",
    keywords: [
      "social post",
      "linkedin post",
      "twitter post",
      "tweet",
      "instagram caption",
      "threads",
      "caption",
      "social media",
    ],
    instructions:
      "Write a platform-native post with a strong opening line, one idea and a clear ending.",
    output: "message",
    research: false,
  },
  {
    id: "blog-post",
    label: "Blog post",
    category: "writing",
    description: "Write a blog article or thought-leadership piece.",
    keywords: [
      "blog post",
      "blog article",
      "article",
      "thought leadership",
      "guest post",
      "essay",
      "long form",
    ],
    instructions:
      "Write an article with a specific angle, useful sections and a conclusion that earns the read.",
    output: "document",
    research: false,
  },
  {
    id: "newsletter-writer",
    label: "Newsletter writer",
    category: "writing",
    description: "Write an email newsletter or product update.",
    keywords: [
      "newsletter",
      "email update",
      "product update",
      "weekly digest",
      "subscriber",
      "mailing list",
    ],
    instructions:
      "Write a newsletter with a sharp intro, skimmable sections and one clear action.",
    output: "message",
    research: false,
  },
  {
    id: "press-release",
    label: "Press release",
    category: "writing",
    description: "Write a press release or media statement.",
    keywords: [
      "press release",
      "media statement",
      "announcement",
      "news release",
      "press",
      "spokesperson",
      "public statement",
    ],
    instructions:
      "Write a press release with a headline, dateline, newsworthy lead, quote and boilerplate.",
    output: "document",
    research: false,
  },
  {
    id: "product-description",
    label: "Product description",
    category: "writing",
    description: "Write product descriptions, feature copy and store listings.",
    keywords: [
      "product description",
      "feature copy",
      "store listing",
      "product page",
      "catalog copy",
      "amazon listing",
      "benefits",
    ],
    instructions:
      "Write product copy that leads with the benefit, proves it and answers the top objection.",
    output: "document",
    research: false,
  },
  {
    id: "ad-copy",
    label: "Ad copy",
    category: "writing",
    description: "Write ads, headlines, hooks and marketing copy.",
    keywords: [
      "ad copy",
      "advertisement",
      "ad headline",
      "marketing copy",
      "landing page copy",
      "hook",
      "cta",
      "campaign copy",
    ],
    instructions:
      "Write ad copy with a sharp hook, one benefit, proof and a specific call to action.",
    output: "message",
    research: false,
  },
  {
    id: "seo-content",
    label: "SEO content",
    category: "writing",
    description: "Write search-optimised pages, meta text and content briefs.",
    keywords: [
      "seo",
      "search engine",
      "meta description",
      "title tag",
      "keyword",
      "search ranking",
      "content brief",
    ],
    instructions:
      "Write useful search-first content with a clear query match, headings and metadata.",
    output: "document",
    research: true,
  },
  {
    id: "proofreading",
    label: "Proofreading",
    category: "writing",
    description: "Edit, proofread, shorten or improve existing text.",
    keywords: [
      "proofread",
      "proofreading",
      "edit this",
      "grammar",
      "spelling",
      "tighten",
      "make this clearer",
      "rewrite this",
      "improve this text",
    ],
    instructions:
      "Return the edited text with errors fixed, meaning preserved and a short list of major changes.",
    output: "document",
    research: false,
  },
  {
    id: "translation",
    label: "Translation",
    category: "writing",
    description: "Translate and localise text between languages.",
    keywords: [
      "translate",
      "translation",
      "localise",
      "localize",
      "in spanish",
      "in french",
      "in german",
      "in arabic",
      "in chinese",
    ],
    instructions:
      "Translate naturally for the target audience while preserving names, numbers and intent.",
    output: "document",
    research: false,
  },
  {
    id: "research-brief",
    label: "Research brief",
    category: "research",
    description: "Build a structured brief on a topic, question or decision.",
    keywords: [
      "research",
      "research brief",
      "brief me",
      "investigate",
      "overview of",
      "find out",
      "background on",
      "what do we know",
    ],
    instructions:
      "Produce a research brief with the answer, key evidence, open questions and sources.",
    output: "document",
    research: true,
  },
  {
    id: "summarize",
    label: "Summarizer",
    category: "research",
    description: "Summarise articles, documents, transcripts, meetings or long threads.",
    keywords: [
      "summarise",
      "summarize",
      "summary",
      "tldr",
      "tl dr",
      "condense",
      "key points",
      "recap",
    ],
    instructions:
      "Summarise with a one-line takeaway, the key points and anything that needs a decision.",
    output: "document",
    research: false,
  },
  {
    id: "compare-options",
    label: "Comparison",
    category: "research",
    description: "Compare products, vendors, plans or choices.",
    keywords: [
      "compare",
      "comparison",
      "versus",
      "vs",
      "which is better",
      "pros and cons",
      "tradeoffs",
      "side by side",
    ],
    instructions:
      "Compare on criteria that change the decision, use a compact table and give a clear recommendation.",
    output: "answer",
    research: true,
  },
  {
    id: "fact-check",
    label: "Fact checker",
    category: "research",
    description: "Check a claim, verify a fact or assess evidence.",
    keywords: [
      "fact check",
      "factcheck",
      "is it true",
      "verify",
      "debunk",
      "evidence",
      "claim",
      "accurate",
    ],
    instructions:
      "Check the claim against reliable evidence, state the verdict and show the supporting sources.",
    output: "document",
    research: true,
  },
  {
    id: "market-research",
    label: "Market research",
    category: "research",
    description: "Assess a market, category, audience or opportunity.",
    keywords: [
      "market research",
      "market size",
      "market analysis",
      "industry",
      "trend",
      "opportunity",
      "target market",
      "category",
    ],
    instructions:
      "Produce a market overview with size, growth, segments, trends and the implication for the user.",
    output: "document",
    research: true,
  },
  {
    id: "competitor-analysis",
    label: "Competitor analysis",
    category: "research",
    description: "Analyse competitors, positioning and gaps.",
    keywords: [
      "competitor",
      "competition",
      "competitive analysis",
      "positioning",
      "market gap",
      "rival",
      "benchmark",
    ],
    instructions:
      "Map competitors on positioning and strengths, then name the gap the user can own.",
    output: "document",
    research: true,
  },
  {
    id: "data-analysis",
    label: "Data analysis",
    category: "research",
    description: "Interpret datasets, metrics, charts or experiments.",
    keywords: [
      "data analysis",
      "analyse data",
      "analyze data",
      "dataset",
      "metric",
      "kpi",
      "statistics",
      "experiment",
      "trend in numbers",
    ],
    instructions:
      "Analyse the data, separate signal from noise and state what the numbers mean for the decision.",
    output: "document",
    research: false,
  },
  {
    id: "literature-review",
    label: "Literature review",
    category: "research",
    description: "Survey sources and synthesize findings on a question.",
    keywords: [
      "literature review",
      "academic",
      "papers",
      "studies",
      "sources",
      "state of research",
      "evidence review",
    ],
    instructions:
      "Synthesize the strongest sources, compare findings and state where the evidence is weak.",
    output: "document",
    research: true,
  },
  {
    id: "explain-concept",
    label: "Explain concept",
    category: "research",
    description: "Explain a topic simply with examples and analogies.",
    keywords: [
      "explain",
      "what is",
      "how does",
      "why does",
      "teach me",
      "meaning of",
      "concept",
      "eli5",
    ],
    instructions:
      "Explain the concept in plain language, then add one worked example and one common mistake.",
    output: "answer",
    research: false,
  },
  {
    id: "interview-prep",
    label: "Interview prep",
    category: "research",
    description: "Prepare interview questions, answers and practice plans.",
    keywords: [
      "interview",
      "interview prep",
      "job interview",
      "behavioural interview",
      "behavioral interview",
      "star answer",
      "hiring",
    ],
    instructions:
      "Prepare role-specific questions, strong sample answers and a focused practice plan.",
    output: "document",
    research: false,
  },
  {
    id: "project-plan",
    label: "Project plan",
    category: "planning",
    description: "Turn a goal into milestones, owners and a timeline.",
    keywords: [
      "project plan",
      "project",
      "milestone",
      "timeline",
      "deliverable",
      "launch plan",
      "workback",
      "sprint plan",
    ],
    instructions:
      "Build a project plan with phases, owners, dependencies, risks and a realistic timeline.",
    output: "plan",
    research: false,
  },
  {
    id: "itinerary",
    label: "Travel itinerary",
    category: "planning",
    description: "Plan a trip day by day with practical logistics.",
    keywords: [
      "itinerary",
      "travel plan",
      "trip",
      "holiday",
      "vacation",
      "day trip",
      "things to do in",
      "visit",
    ],
    instructions:
      "Build a day-by-day itinerary with timing, logistics, costs and a backup option.",
    output: "plan",
    research: true,
  },
  {
    id: "study-plan",
    label: "Study plan",
    category: "planning",
    description: "Create a learning plan, revision schedule or practice routine.",
    keywords: [
      "study plan",
      "revision plan",
      "learning plan",
      "learn",
      "course plan",
      "practice schedule",
      "exam",
    ],
    instructions:
      "Create a realistic study plan with topics, practice, review cycles and checkpoints.",
    output: "plan",
    research: false,
  },
  {
    id: "meeting-agenda",
    label: "Meeting agenda",
    category: "planning",
    description: "Write agendas, meeting notes and action-item summaries.",
    keywords: [
      "meeting agenda",
      "agenda",
      "meeting notes",
      "minutes",
      "action items",
      "standup",
      "workshop",
    ],
    instructions:
      "Structure the meeting with outcomes, agenda timings, owners and action items.",
    output: "document",
    research: false,
  },
  {
    id: "brainstorm",
    label: "Brainstorm",
    category: "planning",
    description: "Generate, group and prioritise ideas.",
    keywords: [
      "brainstorm",
      "ideas",
      "suggest",
      "options",
      "possibilities",
      "come up with",
      "creative directions",
    ],
    instructions:
      "Generate a spread of ideas, group them and recommend the strongest few to pursue.",
    output: "document",
    research: false,
  },
  {
    id: "decision-helper",
    label: "Decision helper",
    category: "planning",
    description: "Weigh options and make a recommendation.",
    keywords: [
      "should i",
      "help me decide",
      "decide",
      "decision",
      "choose between",
      "pick one",
      "which should",
      "worth it",
    ],
    instructions:
      "Frame the decision, weigh the criteria, state a recommendation and name the main risk.",
    output: "answer",
    research: false,
  },
  {
    id: "budget-plan",
    label: "Budget plan",
    category: "planning",
    description: "Build budgets, forecasts and cost breakdowns.",
    keywords: [
      "budget",
      "forecast",
      "cost breakdown",
      "spending",
      "expenses",
      "pricing model",
      "cash flow",
    ],
    instructions:
      "Build a budget with assumptions, line items and a short note on the biggest sensitivity.",
    output: "spreadsheet",
    research: false,
  },
  {
    id: "business-plan",
    label: "Business plan",
    category: "planning",
    description: "Write a lean business plan or internal business case.",
    keywords: [
      "business plan",
      "business case",
      "lean canvas",
      "go to market",
      "go-to-market",
      "revenue model",
      "startup plan",
    ],
    instructions:
      "Write a lean plan covering the customer, problem, offer, economics, risks and next steps.",
    output: "document",
    research: false,
  },
  {
    id: "pitch-deck",
    label: "Pitch deck",
    category: "planning",
    description: "Write investor pitch narrative and slide copy.",
    keywords: [
      "pitch deck",
      "investor deck",
      "fundraising",
      "seed round",
      "series a",
      "deck outline",
      "slide copy",
    ],
    instructions:
      "Write a slide-by-slide pitch narrative with the problem, insight, product, proof and ask.",
    output: "slides",
    research: false,
  },
  {
    id: "product-roadmap",
    label: "Product roadmap",
    category: "planning",
    description: "Prioritise a roadmap and release plan.",
    keywords: [
      "roadmap",
      "release plan",
      "prioritise",
      "prioritize",
      "backlog",
      "product plan",
      "quarter plan",
    ],
    instructions:
      "Build a prioritised roadmap with themes, outcomes, sequencing and tradeoffs.",
    output: "plan",
    research: false,
  },
  {
    id: "story-writer",
    label: "Story writer",
    category: "creative",
    description: "Write fiction, scenes, story arcs and character dialogue.",
    keywords: [
      "story",
      "write a story",
      "fiction",
      "short story",
      "scene",
      "character",
      "narrative",
      "novel",
    ],
    instructions:
      "Write the requested fiction with a strong scene goal, specific detail and an earned ending.",
    output: "document",
    research: false,
  },
  {
    id: "poem-writer",
    label: "Poem writer",
    category: "creative",
    description: "Write poems, lyrics and rhymes.",
    keywords: ["poem", "poetry", "lyrics", "song", "rhyme", "verse", "haiku", "sonnet"],
    instructions:
      "Write the poem or lyrics in the requested form, with concrete imagery and a consistent voice.",
    output: "document",
    research: false,
  },
  {
    id: "script-writer",
    label: "Script writer",
    category: "creative",
    description: "Write video, podcast, reel or short-form scripts.",
    keywords: [
      "script",
      "video script",
      "youtube script",
      "podcast script",
      "reel",
      "tiktok script",
      "voiceover",
    ],
    instructions:
      "Write a production-ready script with hook, beats, dialogue and a clear ending.",
    output: "document",
    research: false,
  },
  {
    id: "brand-naming",
    label: "Brand naming",
    category: "creative",
    description: "Generate names, taglines and positioning lines.",
    keywords: [
      "name ideas",
      "brand name",
      "product name",
      "tagline",
      "slogan",
      "naming",
      "wordmark",
    ],
    instructions:
      "Generate distinct name or tagline options with the rationale and a quick risk check.",
    output: "document",
    research: false,
  },
  {
    id: "gift-ideas",
    label: "Gift ideas",
    category: "creative",
    description: "Recommend gifts by person, occasion and budget.",
    keywords: [
      "gift",
      "gift idea",
      "present for",
      "birthday gift",
      "anniversary",
      "christmas gift",
      "wedding gift",
      "budget gift",
    ],
    instructions:
      "Recommend thoughtful gifts matched to the person, occasion and budget, with reasons.",
    output: "document",
    research: false,
  },
  {
    id: "code-writer",
    label: "Code writer",
    category: "technical",
    description: "Write scripts, functions, components or small apps.",
    keywords: [
      "write code",
      "code for",
      "function",
      "script",
      "component",
      "app",
      "api",
      "typescript",
      "python",
      "javascript",
    ],
    instructions:
      "Write complete working code with the necessary imports, error handling and a short usage note.",
    output: "code",
    research: false,
  },
  {
    id: "code-debug",
    label: "Code debugger",
    category: "technical",
    description: "Diagnose and fix broken code or errors.",
    keywords: [
      "debug",
      "fix this code",
      "error",
      "stack trace",
      "not working",
      "bug",
      "exception",
      "crash",
    ],
    instructions:
      "Identify the root cause, give the corrected code and explain the fix in one short paragraph.",
    output: "code",
    research: false,
  },
  {
    id: "code-review",
    label: "Code review",
    category: "technical",
    description: "Review code for bugs, clarity and maintainability.",
    keywords: [
      "code review",
      "review this code",
      "refactor",
      "clean up this code",
      "best practice",
      "maintainability",
    ],
    instructions:
      "Review the code for correctness, clarity and risk, then give prioritised, concrete fixes.",
    output: "document",
    research: false,
  },
  {
    id: "sql-helper",
    label: "SQL helper",
    category: "technical",
    description: "Write, explain or optimise SQL queries.",
    keywords: [
      "sql",
      "query",
      "database",
      "postgres",
      "mysql",
      "select statement",
      "join",
      "index",
    ],
    instructions:
      "Write the SQL, explain the important clauses and note any performance or safety concerns.",
    output: "code",
    research: false,
  },
  {
    id: "fact-file",
    label: "Fact file",
    category: "research",
    description:
      "Build a structured fact file for a person, place, organisation, event or product, with images, key facts and sources.",
    keywords: [
      "fact file",
      "profile of",
      "tell me about",
      "facts about",
      "biography",
      "who is",
      "richest",
      "net worth",
      "overview of",
      "history of",
    ],
    instructions:
      "Build a fact file with a one-line identity, a hero image, a 5-7 row key facts table, 2-4 short sections, sources and a last-updated line. Use the assigned layout variant and vary the opening.",
    output: "document",
    research: true,
  },
  {
    id: "image-led-profile",
    label: "Image-led profile",
    category: "research",
    description: "A profile that uses images as evidence, not decoration.",
    keywords: [
      "photo",
      "photos",
      "images",
      "pictures",
      "portrait",
      "gallery",
      "image-led",
    ],
    instructions:
      "Lead with the best supplied image, caption it, and use 2-4 images only when they add information. Never invent an image URL.",
    output: "document",
    research: true,
  },
  {
    id: "timeline",
    label: "Timeline",
    category: "research",
    description: "Put events in chronological order with dates and sources.",
    keywords: [
      "timeline",
      "chronology",
      "history of",
      "what happened",
      "events leading",
      "over the years",
    ],
    instructions:
      "Build a dated timeline with 6-8 events, then a short where-it-stands close. Label estimates and cite factual events.",
    output: "document",
    research: true,
  },
  {
    id: "comparison-matrix",
    label: "Comparison matrix",
    category: "research",
    description: "Compare options side by side on decision-relevant criteria.",
    keywords: [
      "comparison matrix",
      "compare options",
      "side by side",
      "feature comparison",
      "which is better",
      "pros and cons",
    ],
    instructions:
      "Choose 3-5 criteria that change the decision, put the options in a compact table, mark unknown values, and add a recommendation with the main trade-off.",
    output: "answer",
    research: true,
  },
  {
    id: "decision-matrix",
    label: "Decision matrix",
    category: "planning",
    description: "Score options against weighted criteria and make a recommendation.",
    keywords: [
      "decision matrix",
      "weighted score",
      "score options",
      "choose between",
      "should i pick",
      "best option",
    ],
    instructions:
      "Name the decision and criteria, weight them if the user has priorities, score each option, show the arithmetic and give one recommendation.",
    output: "answer",
    research: false,
  },
  {
    id: "how-to-guide",
    label: "How-to guide",
    category: "planning",
    description: "A step-by-step guide with prerequisites, verification and pitfalls.",
    keywords: [
      "how to",
      "how do i",
      "step by step",
      "guide me",
      "walk me through",
      "set up",
      "tutorial",
    ],
    instructions:
      "List prerequisites, use numbered steps with one action each, add a verification step and name the common pitfalls.",
    output: "document",
    research: false,
  },
  {
    id: "checklist",
    label: "Checklist",
    category: "planning",
    description: "Turn a process into an actionable checklist with timing and owners.",
    keywords: [
      "checklist",
      "pre-flight",
      "to-do",
      "todo",
      "checklist for",
      "make sure",
      "before launch",
    ],
    instructions:
      "Group items by phase or owner, make every item actionable and testable, and add timing, dependencies and the first action.",
    output: "plan",
    research: false,
  },
  {
    id: "source-backed-brief",
    label: "Source-backed brief",
    category: "research",
    description: "A compact brief where every factual claim carries its source.",
    keywords: [
      "source-backed",
      "with sources",
      "cite sources",
      "evidence brief",
      "research brief",
      "show the evidence",
    ],
    instructions:
      "Lead with the answer, attach a source number to every externally verifiable claim, and use a claim/evidence table when there are several facts.",
    output: "document",
    research: true,
  },
  {
    id: "political-balance-brief",
    label: "Political balance brief",
    category: "research",
    description: "A neutral, balanced brief on a politically contested topic.",
    keywords: [
      "political",
      "politics",
      "election",
      "policy",
      "left and right",
      "both sides",
      "balanced view",
      "partisan",
    ],
    instructions:
      "State the issue neutrally, present the strongest argument for each major perspective, separate fact from opinion, name common ground and do not endorse a side.",
    output: "document",
    research: true,
  },
  {
    id: "high-stakes-explainer",
    label: "High-stakes explainer",
    category: "research",
    description: "A cautious explainer for medical, legal, financial or safety topics.",
    keywords: [
      "medical",
      "diagnosis",
      "symptoms",
      "medication",
      "legal advice",
      "lawsuit",
      "investment",
      "tax",
      "high stakes",
    ],
    instructions:
      "Answer cautiously, state the limits, name the key risks, recommend a qualified professional and cite authoritative sources. Do not give definitive advice.",
    output: "document",
    research: true,
  },
  {
    id: "test-plan",
    label: "Test plan",
    category: "technical",
    description: "Define test cases for a change, including edge and failure cases.",
    keywords: [
      "test plan",
      "unit test",
      "test cases",
      "regression test",
      "qa plan",
      "how to test",
    ],
    instructions:
      "Cover the happy path, edge cases and failure cases. Give each test an input and an expected result, and include a regression test.",
    output: "document",
    research: false,
  },
];

const SKILL_BY_ID = new Map(V4_SKILLS.map((skill) => [skill.id, skill]));

export function findV4Skill(id: string): V4Skill | undefined {
  return SKILL_BY_ID.get(id);
}

function normalizeWords(value: string): string {
  return ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim()} `;
}

export function scoreSkill(message: string, skill: V4Skill): number {
  if (skill.id === "general-answer") return 0;
  const text = normalizeWords(message);
  let score = 0;
  for (const keyword of skill.keywords) {
    const needle = normalizeWords(keyword);
    if (!needle.trim()) continue;
    if (text.includes(needle)) score += keyword.includes(" ") ? 6 : 3;
  }
  const label = normalizeWords(skill.label);
  if (text.includes(label)) score += 4;
  return score;
}

export function rankSkills(
  message: string,
  limit = 7,
): { skill: V4Skill; score: number }[] {
  return V4_SKILLS.filter((skill) => skill.id !== "general-answer")
    .map((skill) => ({ skill, score: scoreSkill(message, skill) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, Math.min(limit, 12)));
}

export function skillCandidates(message: string, limit = 7): V4Skill[] {
  const ranked = rankSkills(message, limit).map((entry) => entry.skill);
  const general = findV4Skill("general-answer")!;
  return [...ranked, general];
}

const TASK_CATEGORY_HINTS: Record<string, SkillCategory[]> = {
  write: ["communication", "writing", "creative"],
  edit: ["writing", "communication"],
  research: ["research"],
  analyze: ["research", "planning"],
  plan: ["planning"],
  code: ["technical"],
  decide: ["planning", "research"],
  explain: ["research", "general"],
};

/**
 * The task agent decides the shape of the work first. This reorders the local
 * candidates so the skill agent chooses from skills that can deliver that task
 * instead of whatever keywords happened to score highest.
 */
export function skillCandidatesForTask(
  message: string,
  task: { work?: string; delivery?: string },
  limit = 7,
): V4Skill[] {
  const categories = task.work ? TASK_CATEGORY_HINTS[task.work] ?? [] : [];
  const ranked = V4_SKILLS.filter((skill) => skill.id !== "general-answer")
    .map((skill) => {
      const keyword = scoreSkill(message, skill);
      if (keyword <= 0) return { skill, score: 0 };
      const categoryBoost = categories.includes(skill.category) ? 8 : 0;
      const outputBoost =
        task.delivery && skill.output === task.delivery ? 3 : 0;
      return { skill, score: keyword + categoryBoost + outputBoost };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, Math.min(limit, 12)))
    .map((entry) => entry.skill);

  return [...ranked, findV4Skill("general-answer")!];
}
