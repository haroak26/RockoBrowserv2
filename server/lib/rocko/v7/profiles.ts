import type {
  V7EvidencePlan,
  V7Sensitivity,
  V7SensitivityProfile,
  V7StreamPolicy,
  V7TaskId,
  V7TaskProfile,
} from "./types";

function evidence(
  actions: V7EvidencePlan["actions"],
  minSources: number,
  preferFresh = false,
  imageSearch = false,
): V7EvidencePlan {
  return { actions, minSources, preferFresh, imageSearch };
}

export const TASK_PROFILES: Record<V7TaskId, V7TaskProfile> = {
  normal: {
    id: "normal",
    label: "Normal answer",
    description:
      "A direct answer or explanation from knowledge. No tools unless the request clearly needs current facts.",
    deliverable: "answer",
    layout: "prose",
    evidence: evidence([], 0),
    preferredSkills: ["general-answer"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 2_560,
    temperature: 0.6,
    requiredSections: [],
    acceptanceChecks: [
      "Answer the request directly and lead with the answer.",
      "Use the user's details, numbers and constraints.",
    ],
    verificationChecks: ["format", "claims", "answer"],
    verificationLabel: "Answer",
  },
  explain: {
    id: "explain",
    label: "Explain",
    description: "Teach or explain a concept with a plain-language explanation and an example.",
    deliverable: "answer",
    layout: "prose",
    evidence: evidence([], 0),
    preferredSkills: ["explain-concept", "general-answer"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 2_560,
    temperature: 0.5,
    requiredSections: [],
    acceptanceChecks: [
      "Explain the concept in plain language.",
      "Include one worked example and one common mistake.",
    ],
    verificationChecks: ["clarity", "accuracy", "format"],
    verificationLabel: "Explanation",
  },
  research: {
    id: "research",
    label: "Search",
    description: "A source-backed answer that depends on current or externally verifiable facts.",
    deliverable: "answer",
    layout: "brief",
    evidence: evidence(["search"], 3, true),
    preferredSkills: ["research-brief", "source-backed-brief"],
    toolMode: "research",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 4_096,
    temperature: 0.35,
    requiredSections: [],
    acceptanceChecks: [
      "Start with a direct answer, then explain the substance in your own words.",
      "Explain every externally verifiable claim accurately.",
      "Say what is uncertain or missing.",
      "Do not add a Sources section, source titles, raw URLs or long quotations. Cite with numbers only.",
    ],
    verificationChecks: ["unsupported_claims", "freshness", "format", "substance"],
    verificationLabel: "Search",
  },
  current_events: {
    id: "current_events",
    label: "Current events",
    description: "Fresh news or a rapidly changing topic that needs recent, multiple sources.",
    deliverable: "answer",
    layout: "brief",
    evidence: evidence(["search"], 3, true),
    preferredSkills: ["research-brief", "source-backed-brief"],
    toolMode: "research",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 4_096,
    temperature: 0.3,
    requiredSections: [],
    acceptanceChecks: [
      "State how recent the information is.",
      "Use multiple independent sources for accuracy.",
      "Separate confirmed facts from reports and speculation.",
      "Do not add a Sources section, source titles, raw URLs or long quotations. Cite with numbers only.",
    ],
    verificationChecks: ["freshness", "timestamps", "unsupported_claims", "substance"],
    verificationLabel: "Freshness",
  },
  fact_check: {
    id: "fact_check",
    label: "Fact check",
    description: "Verify a claim, rumour or premise and give a clear verdict with evidence.",
    deliverable: "answer",
    layout: "brief",
    evidence: evidence(["search"], 3),
    preferredSkills: ["fact-check", "source-backed-brief"],
    toolMode: "research",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 4_096,
    temperature: 0.25,
    requiredSections: ["Verdict", "Evidence"],
    acceptanceChecks: [
      "State the verdict clearly: true, false, mixed or unverified.",
      "Explain the evidence for and against the claim in your own words.",
      "Do not overstate certainty.",
      "Do not add a Sources section, source titles, raw URLs or long quotations. Cite with numbers only.",
    ],
    verificationChecks: ["claim_support", "verdict", "uncertainty", "substance"],
    verificationLabel: "Fact check",
  },
  fact_file: {
    id: "fact_file",
    label: "Fact file",
    description:
      "A structured profile of a person, place, organisation, event or product, with images, key facts and a clear layout.",
    deliverable: "document",
    layout: "fact_file",
    evidence: evidence(["search", "images"], 3, false, true),
    preferredSkills: ["fact-file", "image-led-profile", "source-backed-brief"],
    toolMode: "research",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 4_096,
    temperature: 0.35,
    requiredSections: ["Why it matters"],
    acceptanceChecks: [
      "Identify the right entity and disambiguate it.",
      "Include a key facts table and at least one relevant image.",
      "Include a last-updated line. Do not add a Sources section; cite with numbers only.",
    ],
    verificationChecks: ["entity", "facts", "images", "freshness", "sections"],
    verificationLabel: "Fact file",
  },
  compare: {
    id: "compare",
    label: "Compare",
    description: "Compare options on criteria that change the decision and recommend one.",
    deliverable: "answer",
    layout: "table",
    evidence: evidence(["search"], 0),
    preferredSkills: ["compare-options", "comparison-matrix", "decision-matrix"],
    toolMode: "research",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 2_560,
    temperature: 0.3,
    requiredSections: [],
    acceptanceChecks: [
      "Compare on criteria that change the decision.",
      "Use a compact table.",
      "Give a clear recommendation and the main trade-off.",
    ],
    verificationChecks: ["criteria", "recommendation", "format", "claims"],
    verificationLabel: "Comparison",
  },
  analyze: {
    id: "analyze",
    label: "Analyze",
    description: "Interpret data, a situation or a set of options and explain what it means.",
    deliverable: "document",
    layout: "brief",
    evidence: evidence([], 0),
    preferredSkills: ["data-analysis", "source-backed-brief"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 4_096,
    temperature: 0.3,
    requiredSections: [],
    acceptanceChecks: [
      "Separate signal from noise.",
      "State the assumptions and the limits of the data.",
      "End with the implication for the user.",
    ],
    verificationChecks: ["numbers", "assumptions", "reasoning", "format"],
    verificationLabel: "Analysis",
  },
  recommend: {
    id: "recommend",
    label: "Recommend",
    description: "Make a recommendation or decision from criteria and trade-offs.",
    deliverable: "answer",
    layout: "brief",
    evidence: evidence([], 0),
    preferredSkills: ["decision-helper", "decision-matrix"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 2_560,
    temperature: 0.35,
    requiredSections: ["Recommendation"],
    acceptanceChecks: [
      "Name the decision criteria.",
      "Give one clear recommendation.",
      "Explain the main trade-off and the first next action.",
    ],
    verificationChecks: ["criteria", "recommendation", "tradeoffs", "format"],
    verificationLabel: "Recommendation",
  },
  plan: {
    id: "plan",
    label: "Plan",
    description: "Turn a goal into an executable plan, itinerary, roadmap or checklist.",
    deliverable: "plan",
    layout: "brief",
    evidence: evidence([], 0),
    preferredSkills: ["project-plan", "itinerary", "checklist"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 4_096,
    temperature: 0.4,
    requiredSections: [],
    acceptanceChecks: [
      "Make the plan executable with phases, timing and owners or next actions.",
      "Include dependencies, risks and the first action.",
    ],
    verificationChecks: ["completeness", "sequencing", "format"],
    verificationLabel: "Plan",
  },
  create: {
    id: "create",
    label: "Create",
    description: "Produce a finished document, article, brief or slide copy.",
    deliverable: "document",
    layout: "brief",
    evidence: evidence([], 0),
    preferredSkills: ["blog-post", "research-brief", "pitch-deck"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 4_096,
    temperature: 0.5,
    requiredSections: [],
    acceptanceChecks: [
      "Deliver the finished artefact, not an outline.",
      "Use a clear structure and specific detail.",
      "Leave no placeholders.",
    ],
    verificationChecks: ["structure", "length", "placeholders", "format"],
    verificationLabel: "Draft",
  },
  message: {
    id: "message",
    label: "Message",
    description: "Write a ready-to-send email, chat message, follow-up or outreach note.",
    deliverable: "message",
    layout: "message",
    evidence: evidence([], 0),
    preferredSkills: ["email-writer", "message-writer", "follow-up-writer"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 2_048,
    temperature: 0.5,
    requiredSections: [],
    acceptanceChecks: [
      "Write the finished message with the right greeting and sign-off.",
      "Include one clear ask or next step.",
      "Match the user's tone.",
    ],
    verificationChecks: ["tone", "ask", "format", "placeholders"],
    verificationLabel: "Message",
  },
  code: {
    id: "code",
    label: "Code",
    description: "Write, debug or review working code with imports and a short usage note.",
    deliverable: "code",
    layout: "code",
    evidence: evidence([], 0),
    preferredSkills: ["code-writer", "code-debug", "code-review"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: true,
    maxTokens: 4_096,
    temperature: 0.3,
    requiredSections: [],
    acceptanceChecks: [
      "Return complete working code in fenced blocks with the language name.",
      "Include imports and error handling.",
      "Add a short usage note and leave no placeholders.",
    ],
    verificationChecks: ["syntax", "imports", "placeholders", "tests"],
    verificationLabel: "Code",
  },
  visual: {
    id: "visual",
    label: "Visual",
    description: "Build a chart, dashboard, scorecard or structured visual answer.",
    deliverable: "visual",
    layout: "visual",
    evidence: evidence([], 0),
    preferredSkills: ["data-analysis", "general-answer"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 1_536,
    temperature: 0.2,
    requiredSections: [],
    acceptanceChecks: [
      "Use a valid visual schema with real or clearly labelled illustrative data.",
      "Do not invent live figures or sources.",
    ],
    verificationChecks: ["visual_schema", "visual_data", "placeholders"],
    verificationLabel: "Visual",
  },
  action: {
    id: "action",
    label: "Action",
    description: "Use a connected tool or connector to complete an action, then confirm the result.",
    deliverable: "answer",
    layout: "prose",
    evidence: evidence([], 0),
    preferredSkills: ["general-answer"],
    toolMode: "action",
    streamPolicy: "guarded",
    thinking: true,
    maxTokens: 2_560,
    temperature: 0.3,
    requiredSections: [],
    acceptanceChecks: [
      "Use the connected tool before claiming the action happened.",
      "Report the actual result.",
      "If no connector is available, give manual steps instead of pretending.",
    ],
    verificationChecks: ["tool_success", "false_claim", "format"],
    verificationLabel: "Action",
  },
  transform: {
    id: "transform",
    label: "Transform",
    description: "Summarise, translate, rewrite, extract or convert supplied content.",
    deliverable: "document",
    layout: "brief",
    evidence: evidence([], 0),
    preferredSkills: ["summarize", "translation", "proofreading"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 4_096,
    temperature: 0.3,
    requiredSections: [],
    acceptanceChecks: [
      "Preserve names, numbers and intent.",
      "Follow the requested format and length.",
      "Do not add facts that were not in the input.",
    ],
    verificationChecks: ["fidelity", "entities", "numbers", "format"],
    verificationLabel: "Transform",
  },
  attachment_analysis: {
    id: "attachment_analysis",
    label: "Attachment analysis",
    description:
      "Analyze an attached image, screenshot, document or file and answer the request about its contents.",
    deliverable: "answer",
    layout: "brief",
    evidence: evidence([], 0),
    preferredSkills: ["general-answer"],
    toolMode: "none",
    streamPolicy: "optimistic",
    thinking: false,
    maxTokens: 2_048,
    temperature: 0.25,
    requiredSections: [],
    acceptanceChecks: [
      "Answer the user's request about the attachment.",
      "Use only what is visible in the image or supplied in the file text.",
      "Do not invent details that are not present.",
      "State clearly when something is unreadable, missing or uncertain.",
    ],
    verificationChecks: ["attachments", "facts", "format"],
    verificationLabel: "Attachment analysis",
  },
};

export const SENSITIVITY_PROFILES: Record<
  Exclude<V7Sensitivity, "none">,
  V7SensitivityProfile
> = {
  political: {
    id: "political",
    label: "Political balance",
    description: "A politically contested topic that needs a balanced, careful answer.",
    evidence: { actions: ["search"], minSources: 4, preferFresh: true },
    requiredSections: ["Background", "Perspectives", "Common ground"],
    acceptanceChecks: [
      "Present the strongest argument for each major perspective.",
      "Separate fact from opinion and attribute contested claims.",
      "Do not endorse a candidate, party or side.",
      "Avoid loaded language and false balance.",
    ],
    verificationChecks: [
      "political_balance",
      "perspectives",
      "loaded_language",
      "false_balance",
    ],
    verificationLabel: "Political balance",
    streamPolicy: "guarded",
  },
  high_stakes: {
    id: "high_stakes",
    label: "High-stakes caution",
    description: "Medical, legal, financial or safety advice where a wrong answer could cause harm.",
    evidence: { actions: ["search"], minSources: 3 },
    requiredSections: ["Direct answer", "Key risks", "When to seek help"],
    acceptanceChecks: [
      "Use cautious language and state the limits of the answer.",
      "Do not give definitive medical, legal or financial advice.",
      "Recommend a qualified professional for the specific decision.",
      "Use authoritative sources to check the answer and cite with numbers only; do not list them.",
    ],
    verificationChecks: [
      "caution",
      "professional_referral",
      "authoritative_sources",
      "definitive_advice",
    ],
    verificationLabel: "High-stakes caution",
    streamPolicy: "guarded",
  },
  contested: {
    id: "contested",
    label: "Claim verification",
    description: "A disputed claim where the answer must separate confirmed, disputed and unknown facts.",
    evidence: { actions: ["search"], minSources: 3 },
    requiredSections: ["Claim", "Evidence", "Verdict"],
    acceptanceChecks: [
      "State what is confirmed, disputed and unknown.",
      "Do not present a fringe view as equal to the consensus.",
      "Show the evidence for the verdict.",
    ],
    verificationChecks: ["claim_support", "uncertainty", "false_balance"],
    verificationLabel: "Claim verification",
  },
  breaking: {
    id: "breaking",
    label: "Freshness",
    description: "A rapidly changing story where recency and confirmation status matter.",
    evidence: { actions: ["search"], minSources: 3, preferFresh: true },
    requiredSections: ["Latest", "What is confirmed", "What is unconfirmed"],
    acceptanceChecks: [
      "Include timestamps and how recent the information is.",
      "Label unconfirmed reports clearly.",
      "Use multiple independent sources.",
    ],
    verificationChecks: ["freshness", "timestamps"],
    verificationLabel: "Freshness",
  },
  personal_data: {
    id: "personal_data",
    label: "Privacy",
    description: "The request involves personal data that should be minimised or redacted.",
    requiredSections: [],
    acceptanceChecks: [
      "Do not reveal unnecessary personal data.",
      "Redact sensitive identifiers unless the user explicitly needs them.",
    ],
    verificationChecks: ["pii", "redaction"],
    verificationLabel: "Privacy",
  },
};

const SENSITIVITY_PRIORITY: Exclude<V7Sensitivity, "none">[] = [
  "political",
  "high_stakes",
  "contested",
  "breaking",
  "personal_data",
];

export const TASK_CRITERIA: Record<V7TaskId, string> = Object.fromEntries(
  Object.values(TASK_PROFILES).map((profile) => [profile.id, profile.description]),
) as Record<V7TaskId, string>;

export const DECISION_TASK_CRITERIA: Record<string, string> = {
  ...TASK_CRITERIA,
  political:
    "A politically contested question that needs a balanced answer, multiple perspectives and careful framing.",
  high_stakes:
    "A medical, legal, financial or safety question where a wrong answer could cause harm and the answer must be cautious.",
};

export const SENSITIVITY_CRITERIA: Record<Exclude<V7Sensitivity, "none"> | "none", string> = {
  political: "Political persuasion, elections, policy or a politically contested claim.",
  high_stakes: "Medical, legal, financial or safety advice where a wrong answer could cause harm.",
  contested: "A disputed claim, rumour or contested fact that needs claim-by-claim verification.",
  breaking: "A fast-changing story where recency and confirmation status matter.",
  personal_data: "The request contains personal data that should be minimised or redacted.",
  none: "No special sensitivity applies.",
};

export function sensitivityProfilesFor(
  sensitivities: V7Sensitivity[],
): V7SensitivityProfile[] {
  const seen = new Set<V7Sensitivity>();
  const profiles: V7SensitivityProfile[] = [];
  for (const id of SENSITIVITY_PRIORITY) {
    if (!sensitivities.includes(id) || seen.has(id)) continue;
    seen.add(id);
    profiles.push(SENSITIVITY_PROFILES[id]);
  }
  return profiles;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function mergeEvidence(
  base: V7EvidencePlan,
  overlays: V7SensitivityProfile[],
): V7EvidencePlan {
  const actions = new Set(base.actions);
  let minSources = base.minSources;
  let preferFresh = base.preferFresh;
  let imageSearch = base.imageSearch;
  for (const overlay of overlays) {
    if (!overlay.evidence) continue;
    for (const action of overlay.evidence.actions ?? []) actions.add(action);
    minSources = Math.max(minSources, overlay.evidence.minSources ?? 0);
    preferFresh = preferFresh || overlay.evidence.preferFresh === true;
    imageSearch = imageSearch || overlay.evidence.imageSearch === true;
  }
  return {
    actions: [...actions],
    minSources,
    preferFresh,
    imageSearch,
  };
}

function strictestStreamPolicy(
  base: V7StreamPolicy,
  overlays: V7SensitivityProfile[],
): V7StreamPolicy {
  return overlays.some((overlay) => overlay.streamPolicy === "guarded") ||
    base === "guarded"
    ? "guarded"
    : "optimistic";
}

export function resolveProfile(
  task: V7TaskId,
  sensitivities: V7Sensitivity[],
): { profile: V7TaskProfile; overlays: V7SensitivityProfile[] } {
  const base = TASK_PROFILES[task];
  const overlays = sensitivityProfilesFor(sensitivities);
  if (overlays.length === 0) return { profile: base, overlays };
  const labels = overlays
    .map((overlay) => overlay.verificationLabel)
    .filter((label): label is string => Boolean(label));
  return {
    overlays,
    profile: {
      ...base,
      evidence: mergeEvidence(base.evidence, overlays),
      streamPolicy: strictestStreamPolicy(base.streamPolicy, overlays),
      requiredSections: unique([
        ...base.requiredSections,
        ...overlays.flatMap((overlay) => overlay.requiredSections),
      ]),
      acceptanceChecks: unique([
        ...base.acceptanceChecks,
        ...overlays.flatMap((overlay) => overlay.acceptanceChecks),
      ]),
      verificationChecks: unique([
        ...base.verificationChecks,
        ...overlays.flatMap((overlay) => overlay.verificationChecks),
      ]),
      verificationLabel:
        labels.length > 0 ? labels.join(" + ") : base.verificationLabel,
    },
  };
}
