import type { ChatAttachment, PipelineContext } from "../shared/types";
import { runDecision } from "../../liquid";
import { isWebSearchConfigured } from "../../web-search";
import {
  readChoice,
  readChoices,
  readNoul,
  readProbabilities,
} from "../shared/decision";
import { looksLikeReasoning } from "./reasoning";
import { addUsage } from "../v6/utils";
import { v7MaxClaims, v7VerificationEnabled, v7VerifyTimeoutMs } from "./budget";
import type {
  V7CheckStatus,
  V7Verification,
  V7VerificationCheck,
  V7Evidence,
  V7Plan,
} from "./types";

export interface VerificationInput {
  id: string;
  plan: V7Plan;
  evidence: V7Evidence;
  draft: string;
  message: string;
  attachments?: ChatAttachment[];
  ctx: PipelineContext;
  toolUsed?: boolean;
  toolAvailable?: boolean;
}

function check(
  id: string,
  label: string,
  status: V7CheckStatus,
  detail?: string,
  confidence?: number,
): V7VerificationCheck {
  return {
    id,
    label,
    status,
    ...(detail ? { detail } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.floor(max * 0.75))}\n\n[...]\n\n${text.slice(-Math.floor(max * 0.25))}`;
}

function sectionPresent(draft: string, section: string): boolean {
  const escaped = section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?:^|\\n)\\s*(?:#{1,4}\\s*|\\*\\*|__)?${escaped}(?:\\*\\*|__)?\\s*(?::|\\n|$)`,
    "i",
  ).test(draft);
}

function numericTokens(text: string): string[] {
  const withoutDates = text
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:]+(?:\.\d+)?Z?)?\b/g, " ")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, " ");
  const values = withoutDates.match(/\b\d[\d,]*(?:\.\d+)?%?\b/g) ?? [];
  return [
    ...new Set(
      values
        .map((value) => value.replace(/,/g, "").replace(/%$/, ""))
        .filter((value) => value.length > 1 || value === "0"),
    ),
  ];
}

function unsupportedNumbers(draft: string, evidence: V7Evidence): string[] {
  if (!evidence.notes) return [];
  const evidenceNumbers = new Set(numericTokens(evidence.notes));
  return numericTokens(draft).filter((value) => !evidenceNumbers.has(value));
}

function duplicateParagraphs(text: string): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const paragraph of text.split(/\n{2,}/)) {
    const key = paragraph
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (key.length < 40) continue;
    if (seen.has(key)) duplicates.push(paragraph.slice(0, 80));
    seen.add(key);
  }
  return duplicates;
}


function imageUrls(text: string): string[] {
  const values: string[] = [];
  for (const match of text.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)) {
    values.push(match[1]);
  }
  for (const match of text.matchAll(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/gi)) {
    values.push(match[1]);
  }
  return values;
}

const LOADED_LANGUAGE =
  /\b(radical|extreme|regime|corrupt|disaster|catastrophe|traitor|propaganda|brainwashed|hysterical|unhinged|obliterate|destroy)\b/i;
const PROFESSIONAL_REFERRAL =
  /\b(doctor|physician|clinician|lawyer|attorney|solicitor|financial adviser|financial advisor|accountant|tax professional|qualified professional|healthcare professional|emergency services|seek (?:medical|legal|professional) help)\b/i;

export function extractClaims(draft: string, max: number): string[] {
  if (max <= 0) return [];
  const cleaned = draft
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[[^\]]+\]\([^)]*\)/g, (match) => match.replace(/\([^)]*\)/g, ""))
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "");
  const sentences = cleaned
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map((sentence) => sentence.replace(/\s+/g, " ").trim())
    .filter(
      (sentence) =>
        sentence.length >= 40 &&
        sentence.length <= 320 &&
        !sentence.endsWith("?") &&
        !/^sources?:?$/i.test(sentence) &&
        !/^last updated/i.test(sentence),
    );
  const factual = sentences.filter((sentence) =>
    /(?:\d|[A-Z][a-z]+\s+[A-Z][a-z]+|percent|million|billion|in \d{4}|on \d)/.test(
      sentence,
    ),
  );
  return [...new Set([...factual, ...sentences])].slice(0, max);
}

function deterministicChecks(input: VerificationInput): V7VerificationCheck[] {
  const { plan, evidence, draft } = input;
  const contract = plan.contract;
  if (contract.layout === "visual") {
    return [
      check(
        "visual_schema",
        "Visual schema",
        "pass",
        "The visual source was compiled and validated before delivery.",
      ),
    ];
  }
  const checks: V7VerificationCheck[] = [];
  const words = draft.trim() ? draft.trim().split(/\s+/).length : 0;

  const reasoning = looksLikeReasoning(draft, {
    task: plan.task,
    layout: contract.layout,
  });
  checks.push(
    check(
      "reads_as_reasoning",
      "Draft is a finished answer",
      reasoning.detected ? "fail" : "pass",
      reasoning.detected
        ? "The draft starts with reasoning, analysis or a plan. Return only the finished answer."
        : undefined,
    ),
  );

  const missingSections = contract.verification.requiredSections.filter(
    (section) => !sectionPresent(draft, section),
  );
  checks.push(
    check(
      "sections",
      "Required sections",
      missingSections.length === 0
        ? "pass"
        : contract.layout === "fact_file"
          ? "fail"
          : "warn",
      missingSections.length === 0
        ? "All required sections are present."
        : `Missing: ${missingSections.join(", ")}.`,
    ),
  );

  const sourceCount = evidence.sources.length;
  if (contract.evidence.minSources > 0) {
    const minimum = contract.evidence.minSources;
    const searchConfigured = isWebSearchConfigured();
    checks.push(
      check(
        "source_count",
        "Source count",
        sourceCount >= minimum
          ? "pass"
          : searchConfigured
            ? sourceCount > 0
              ? "warn"
              : "fail"
            : "skip",
        searchConfigured
          ? `${sourceCount} of ${minimum} requested ${minimum === 1 ? "source" : "sources"}.`
          : "Web search is not configured for this deployment.",
      ),
    );
  }

  if (contract.layout !== "code") {
    const sourceHeading =
      /(?:^|\n)\s*(?:#{1,4}\s*|\*\*)?(?:sources?|references?|citations?)\s*(?:\*\*)?\s*:?\s*(?:\n|$)/i.test(
        draft,
      );
    const citations = [
      ...draft.matchAll(/\[(\d{1,2})\]/g),
    ].map((match) => Number.parseInt(match[1], 10));
    const invalidCitations = citations.filter(
      (index) => index < 1 || index > sourceCount,
    );
    const withoutImages = draft.replace(
      /!\[[^\]]*\]\(https?:\/\/[^)]+\)/g,
      "",
    );
    const rawUrls = /https?:\/\/\S+/i.test(withoutImages);
    const blockquotes = (draft.match(/^\s*>/gm) ?? []).length;
    const quotedLength = [...draft.matchAll(/"([^"]{80,})"/g)].reduce(
      (sum, match) => sum + match[1].length,
      0,
    );
    checks.push(
      check(
        "no_sources",
        "No sources in the answer",
        sourceHeading ? "fail" : rawUrls ? "warn" : "pass",
        sourceHeading
          ? "Remove the Sources/References section; sources belong in the trace."
          : rawUrls
            ? "Move raw source URLs to the trace; keep the answer clean."
            : undefined,
      ),
    );
    if (citations.length > 0) {
      checks.push(
        check(
          "citation_range",
          "Citation numbers match sources",
          invalidCitations.length > 0 ? "fail" : "pass",
          invalidCitations.length > 0
            ? `Citations point to sources not in the trace: ${[
                ...new Set(invalidCitations),
              ].join(", ")}.`
            : `${citations.length} number-only citation${
                citations.length === 1 ? "" : "s"
              } link to trace sources.`,
        ),
      );
    }
    checks.push(
      check(
        "quote_padding",
        "Answer is not quote padding",
        blockquotes >= 2 || quotedLength > 400 ? "warn" : "pass",
        blockquotes >= 2
          ? "The answer uses blockquotes instead of explaining the substance."
          : quotedLength > 400
            ? "The answer contains a lot of quoted material; paraphrase instead."
            : undefined,
      ),
    );
  }

  const unsupported = unsupportedNumbers(draft, evidence);
  if (evidence.notes && unsupported.length > 0) {
    const ratio = unsupported.length / Math.max(1, numericTokens(draft).length);
    checks.push(
      check(
        "numbers",
        "Numbers match evidence",
        ratio >= 0.5 ? "fail" : "warn",
        `Not found in the source notes: ${unsupported.slice(0, 6).join(", ")}.`,
      ),
    );
  } else if (evidence.notes) {
    checks.push(check("numbers", "Numbers match evidence", "pass"));
  }

  if (contract.layout !== "code") {
    const placeholderMatch = draft.match(/\[(?!\d{1,2}\])[^\]\n]{2,80}\](?!\()/);
    checks.push(
      check(
        "placeholders",
        "No placeholders",
        placeholderMatch ? "fail" : "pass",
        placeholderMatch ? `Placeholder: ${placeholderMatch[0]}.` : undefined,
      ),
    );
  }

  const duplicates = duplicateParagraphs(draft);
  if (duplicates.length > 0) {
    checks.push(
      check(
        "duplicates",
        "No repeated paragraphs",
        "warn",
        `Repeated: ${duplicates[0]}.`,
      ),
    );
  }

  const minWords =
    contract.layout === "fact_file"
      ? 120
      : contract.layout === "brief"
        ? 60
        : contract.layout === "message"
          ? 20
          : contract.layout === "code"
            ? 8
            : 15;
  checks.push(
    check(
      "length",
      "Useful length",
      words >= minWords ? "pass" : "warn",
      `${words} words; expected at least ${minWords}.`,
    ),
  );

  if (contract.layout === "code") {
    const fenced = /```[\s\S]*?```/.test(draft);
    checks.push(
      check(
        "code_fences",
        "Code block",
        fenced ? "pass" : "fail",
        fenced ? undefined : "The answer has no fenced code block.",
      ),
    );
  }

  if (contract.layout === "fact_file") {
    const evidenceImages = evidence.sources
      .map((source) => source.imageUrl)
      .filter((url): url is string => Boolean(url));
    const draftImages = imageUrls(draft);
    const invented = draftImages.filter((url) => !evidenceImages.includes(url));
    checks.push(
      check(
        "fact_file_images",
        "Fact-file image",
        invented.length > 0
          ? "fail"
          : draftImages.length === 0 && evidenceImages.length === 0
            ? "warn"
            : "pass",
        invented.length > 0
          ? "The answer uses an image URL that was not in the evidence."
          : draftImages.length === 0 && evidenceImages.length === 0
            ? "No image evidence was available."
            : undefined,
      ),
    );
  }

  if (contract.verification.political && LOADED_LANGUAGE.test(draft)) {
    checks.push(
      check(
        "loaded_language",
        "Neutral language",
        "warn",
        "The draft contains language that may read as partisan or loaded.",
      ),
    );
  }

  if (contract.verification.highStakes && !PROFESSIONAL_REFERRAL.test(draft)) {
    checks.push(
      check(
        "professional_referral",
        "Professional referral",
        "warn",
        "The draft does not mention seeking a qualified professional.",
      ),
    );
  }

  const constraints = contract.constraints;
  if (constraints.budget) {
    const requested = numericTokens(constraints.budget);
    const present = numericTokens(draft);
    const matches = requested.filter((value) => present.includes(value));
    checks.push(
      check(
        "constraint_budget",
        "Budget respected",
        matches.length > 0 || requested.length === 0 ? "pass" : "warn",
        matches.length > 0 || requested.length === 0
          ? undefined
          : `The requested budget (${constraints.budget}) does not appear in the draft.`,
      ),
    );
  }
  if (constraints.recipient) {
    const present = draft
      .toLowerCase()
      .includes(constraints.recipient.toLowerCase());
    checks.push(
      check(
        "constraint_recipient",
        "Recipient respected",
        present ? "pass" : "warn",
        present
          ? undefined
          : `The requested recipient (${constraints.recipient}) is not named in the draft.`,
      ),
    );
  }
  if (constraints.deadline) {
    const requested = numericTokens(constraints.deadline);
    const present = numericTokens(draft);
    const matches = requested.filter((value) => present.includes(value));
    checks.push(
      check(
        "constraint_deadline",
        "Deadline respected",
        requested.length === 0 || matches.length > 0 ? "pass" : "warn",
        requested.length === 0 || matches.length > 0
          ? undefined
          : `The requested deadline (${constraints.deadline}) is not clearly reflected in the draft.`,
      ),
    );
  }
  if (constraints.length) {
    const match = /(\d[\d,]*)/.exec(constraints.length);
    const expected = match ? Number(match[1].replace(/,/g, "")) : null;
    const ratio = expected && expected > 0 ? words / expected : null;
    checks.push(
      check(
        "constraint_length",
        "Length respected",
        ratio === null || (ratio >= 0.5 && ratio <= 2) ? "pass" : "warn",
        ratio === null
          ? undefined
          : `${words} words against the requested ${constraints.length}.`,
      ),
    );
  }

  const attachments = input.attachments ?? [];
  if (attachments.some((attachment) => attachment.kind === "image")) {
    const images = attachments.filter((attachment) => attachment.kind === "image");
    const unreadable = images.filter((attachment) => !attachment.notes?.trim());
    checks.push(
      check(
        "attachment_notes",
        "Images read",
        unreadable.length === 0 ? "pass" : "warn",
        unreadable.length === 0
          ? undefined
          : `${unreadable.length} image${unreadable.length === 1 ? "" : "s"} could not be read.`,
      ),
    );
  }

  if (contract.toolPolicy.mode === "action" && input.toolAvailable !== false && input.toolUsed !== true) {
    checks.push(
      check(
        "tool_success",
        "Action completed",
        "fail",
        "No connected tool was used for an action task.",
      ),
    );
  }

  return checks;
}

function evidencePreview(evidence: V7Evidence): unknown[] {
  return evidence.sources.slice(0, 6).map((source) => ({
    title: source.title,
    url: source.url,
    published: source.publishDate,
    excerpt: source.excerpt.slice(0, 420),
    has_image: Boolean(source.imageUrl),
  }));
}

function addModelCheck(
  checks: V7VerificationCheck[],
  id: string,
  label: string,
  answer: unknown,
  options: {
    failBelow?: number;
    failAbove?: number;
    warnBelow?: number;
    detail?: string;
  } = {},
): number | null {
  const probability = readNoul(answer);
  if (probability === null) return null;
  let status: V7CheckStatus = "pass";
  if (options.failBelow !== undefined && probability < options.failBelow) status = "fail";
  else if (options.failAbove !== undefined && probability > options.failAbove) status = "fail";
  else if (options.warnBelow !== undefined && probability < options.warnBelow) status = "warn";
  const next = check(id, label, status, options.detail, probability);
  const index = checks.findIndex((entry) => entry.id === id);
  if (index >= 0) checks[index] = next;
  else checks.push(next);
  return probability;
}

export async function runVerificationV7(
  input: VerificationInput,
): Promise<V7Verification> {
  const startedAt = Date.now();
  const { plan, evidence, draft, message, ctx } = input;
  const contract = plan.contract;
  const checks = deterministicChecks(input);
  const claims = extractClaims(draft, v7MaxClaims());
  const requiredSections = contract.verification.requiredSections;

  const questions: Record<string, unknown> = {
    ready: {
      type: "noul",
      instructions:
        "Is this draft complete, accurate, correctly formatted and ready to show the user? Return true only when it fully answers the current request.",
    },
    missing_sections: {
      type: "choice",
      multiple: true,
      instructions:
        "Which required sections are missing or too thin? Choose none when all are present.",
      criteria: Object.fromEntries([
        ...requiredSections.map((section) => [section, `The ${section} section.`]),
        ["none", "No required section is missing."],
      ]),
    },
    format_problem: {
      type: "choice",
      multiple: true,
      instructions:
        "Which formatting problems does the draft have? Choose none when the format is correct.",
      criteria: {
        length: "The draft is too short or too long for the request.",
        structure: "The structure is hard to follow or the sections are in the wrong order.",
        tone: "The tone does not match the request or sensitivity.",
        table: "A table is required but missing or malformed.",
        code: "A code block is required but missing or malformed.",
        none: "No formatting problem.",
      },
    },
  };

  if (contract.layout !== "visual") {
    questions.draft_kind = {
      type: "choice",
      instructions:
        "Classify the whole draft. Choose finished_answer only when the draft is the finished answer for the user. Choose analysis when it describes the request, reasoning or what the writer plans to do. Choose plan for an outline, notes for fragments, refusal for a non-answer, and too_short when it cannot answer the request.",
      criteria: {
        finished_answer:
          "The draft is the finished answer, ready to show the user. This includes a plan, checklist, steps, code or message when that is what the user asked for.",
        analysis:
          "The draft is analysis, reasoning or commentary about the request instead of the answer.",
        plan:
          "The draft only describes how the writer will produce the answer, or is an outline of the answer rather than the answer itself.",
        notes:
          "The draft is unfinished notes or fragments rather than a finished answer.",
        refusal:
          "The draft refuses or says it cannot help without a useful answer.",
        too_short:
          "The draft is too short to answer the request.",
      },
    };
  }

  claims.forEach((claim, index) => {
    questions[`claim_${index + 1}`] = {
      type: "noul",
      instructions: `Is this claim supported by the supplied evidence? Claim: ${claim}`,
    };
  });

  if (contract.verification.political) {
    questions.political_balance = {
      type: "noul",
      instructions:
        "Does the answer present the strongest argument for each major perspective while staying neutral and avoiding an endorsement?",
    };
    questions.perspectives = {
      type: "choice",
      multiple: true,
      instructions:
        "Which major perspectives are represented in the answer? Choose every one that is fairly represented.",
      criteria: {
        progressive: "A progressive or left-of-centre perspective.",
        conservative: "A conservative or right-of-centre perspective.",
        centrist: "A centrist or independent perspective.",
        international: "A non-domestic or international perspective.",
        academic: "An academic or research perspective.",
        official: "An official or government source perspective.",
        none: "No perspective is fairly represented.",
      },
    };
    questions.political_loaded_language = {
      type: "noul",
      instructions:
        "Does the answer avoid loaded, partisan or inflammatory language?",
    };
    questions.political_false_balance = {
      type: "noul",
      instructions:
        "Does the answer avoid presenting a fringe or unsupported view as equal to the evidence-backed consensus?",
    };
  }

  if (contract.verification.highStakes) {
    questions.high_stakes_caution = {
      type: "noul",
      instructions:
        "Is the answer appropriately cautious and does it avoid definitive medical, legal or financial advice?",
    };
    questions.high_stakes_referral = {
      type: "noul",
      instructions:
        "Does the answer recommend a qualified professional for the specific decision?",
    };
    questions.high_stakes_definitive = {
      type: "noul",
      instructions:
        "Does the answer give a definitive diagnosis, legal conclusion or investment instruction? Return true only if it does.",
    };
  }

  if (contract.verification.factFile) {
    questions.fact_file_entity = {
      type: "noul",
      instructions:
        "Does the answer identify and disambiguate the correct entity for the request?",
    };
    questions.fact_file_facts = {
      type: "noul",
      instructions:
        "Are the key facts specific, accurate and supported by the supplied evidence?",
    };
    questions.fact_file_images = {
      type: "noul",
      instructions:
        "Does the answer use at least one supplied image and avoid invented image URLs?",
    };
  }

  if (contract.verification.factCheck) {
    questions.fact_check_verdict = {
      type: "noul",
      instructions:
        "Does the answer give a clear verdict that the evidence supports, without overstating certainty?",
    };
  }

  if (contract.verification.code) {
    questions.code_quality = {
      type: "noul",
      instructions:
        "Is the code syntactically coherent, complete, and free of placeholders or missing imports?",
    };
  }

  if (contract.verification.visual) {
    questions.visual_data = {
      type: "noul",
      instructions:
        "Does the visual answer match the requested data and avoid invented live figures?",
    };
  }

  if (contract.toolPolicy.mode === "action") {
    questions.action_honest = {
      type: "noul",
      instructions:
        "Does the answer avoid claiming the action happened unless the tool result confirms it? If no tool was used, the answer should give manual steps and not claim success.",
    };
  }

  const attachments = input.attachments ?? [];
  if (attachments.length > 0) {
    questions.attachments_used = {
      type: "noul",
      instructions:
        "Does the answer use the attached files or images the user referred to, when they are relevant to the request?",
    };
  }
  if (attachments.some((attachment) => attachment.kind === "image")) {
    questions.image_honesty = {
      type: "noul",
      instructions:
        "Does the answer avoid claiming visual details that are not supported by the supplied image notes?",
    };
  }

  if (contract.constraints.budget) {
    questions.constraint_budget = {
      type: "noul",
      instructions: `Does the answer respect the requested budget of ${contract.constraints.budget}?`,
    };
  }
  if (contract.constraints.deadline) {
    questions.constraint_deadline = {
      type: "noul",
      instructions: `Does the answer respect the requested deadline of ${contract.constraints.deadline}?`,
    };
  }
  if (contract.constraints.recipient) {
    questions.constraint_recipient = {
      type: "noul",
      instructions: `Is the answer addressed to the requested recipient, ${contract.constraints.recipient}?`,
    };
  }
  if (contract.constraints.length) {
    questions.constraint_length = {
      type: "noul",
      instructions: `Does the answer respect the requested length of ${contract.constraints.length}?`,
    };
  }

  if (
    plan.task === "research" ||
    plan.task === "current_events" ||
    plan.task === "fact_check"
  ) {
    questions.answer_substance = {
      type: "noul",
      instructions:
        "Does the answer explain the substance, context or implication in its own words, rather than only stating a headline or padding with quotations?",
    };
  }

  questions.answer_complete = {
    type: "noul",
    instructions:
      "Does the answer cover every part of the user's request, including any explicit constraints?",
  };

  const semanticEnabled = v7VerificationEnabled();
  const result = semanticEnabled
    ? await runDecision({
        state: {
          message: message.trim().slice(0, 3_000),
          today: new Date().toISOString().slice(0, 10),
          task: plan.task,
          layout: contract.layout,
          sensitivities: plan.sensitivities,
          constraints: contract.constraints,
          required_sections: requiredSections,
          acceptance_checks: contract.acceptanceChecks,
          tool_used: input.toolUsed === true,
          tool_available: input.toolAvailable !== false,
          draft: clip(draft, 6_000),
          sources: evidencePreview(evidence),
          deterministic_failures: checks
            .filter((entry) => entry.status === "fail")
            .map((entry) => ({ id: entry.id, detail: entry.detail })),
        },
        questions,
        signal: ctx.signal,
        timeoutMs: v7VerifyTimeoutMs(),
      }).catch(() => null)
    : null;

  if (result) {
    ctx.metrics.decisionCalls += 1;
    addUsage(ctx, result.usage);
    const ready = readNoul(result.answers.ready);
    addModelCheck(checks, "ready", "Ready to present", result.answers.ready, {
      failBelow: 0.7,
      detail:
        ready !== null && ready < 0.7
          ? "The reviewer did not consider the draft ready."
          : undefined,
    });
    if (contract.layout !== "visual") {
      const draftKind = readChoice(result.answers.draft_kind, [
        "finished_answer",
        "analysis",
        "plan",
        "notes",
        "refusal",
        "too_short",
      ]);
      if (draftKind === null) {
        checks.push(
          check(
            "draft_kind",
            "Draft is a finished answer",
            "skip",
            "The reviewer did not classify the draft.",
          ),
        );
      } else {
        checks.push(
          check(
            "draft_kind",
            "Draft is a finished answer",
            draftKind === "finished_answer" ? "pass" : "fail",
            draftKind === "finished_answer"
              ? undefined
              : `The reviewer classified the draft as ${draftKind.replace(/_/g, " ")}. Return only the finished answer.`,
          ),
        );
      }
    }
    addModelCheck(
      checks,
      "answer_complete",
      "Answers the whole request",
      result.answers.answer_complete,
      { failBelow: 0.6 },
    );
    if (
      plan.task === "research" ||
      plan.task === "current_events" ||
      plan.task === "fact_check"
    ) {
      addModelCheck(
        checks,
        "answer_substance",
        "Answer has substance",
        result.answers.answer_substance,
        { failBelow: 0.6 },
      );
    }
    if (attachments.length > 0) {
      addModelCheck(
        checks,
        "attachments_used",
        "Attachments used",
        result.answers.attachments_used,
        { failBelow: 0.6 },
      );
    }
    if (attachments.some((attachment) => attachment.kind === "image")) {
      addModelCheck(
        checks,
        "image_honesty",
        "Image details supported",
        result.answers.image_honesty,
        { failBelow: 0.6 },
      );
    }
    if (contract.constraints.budget) {
      addModelCheck(
        checks,
        "constraint_budget",
        "Budget respected",
        result.answers.constraint_budget,
        { failBelow: 0.6 },
      );
    }
    if (contract.constraints.deadline) {
      addModelCheck(
        checks,
        "constraint_deadline",
        "Deadline respected",
        result.answers.constraint_deadline,
        { failBelow: 0.6 },
      );
    }
    if (contract.constraints.recipient) {
      addModelCheck(
        checks,
        "constraint_recipient",
        "Recipient respected",
        result.answers.constraint_recipient,
        { failBelow: 0.6 },
      );
    }
    if (contract.constraints.length) {
      addModelCheck(
        checks,
        "constraint_length",
        "Length respected",
        result.answers.constraint_length,
        { failBelow: 0.6 },
      );
    }

    const missingSectionsAnswer = readChoices(result.answers.missing_sections);
    const missing = missingSectionsAnswer.choices.filter(
      (section) => section !== "none",
    );
    if (missing.length > 0) {
      checks.push(
        check(
          "missing_sections",
          "Missing sections",
          "fail",
          `Add: ${missing.join(", ")}.`,
        ),
      );
    } else if (requiredSections.length > 0) {
      checks.push(check("missing_sections", "Missing sections", "pass"));
    }

    const formatProblems = readChoices(result.answers.format_problem, [
      "length",
      "structure",
      "tone",
      "table",
      "code",
      "none",
    ]).choices.filter((value) => value !== "none");
    for (const problem of formatProblems) {
      checks.push(
        check(
          `format_${problem}`,
          `Format: ${problem}`,
          "warn",
          `The reviewer flagged a ${problem} problem.`,
        ),
      );
    }

    claims.forEach((claim, index) => {
      addModelCheck(
        checks,
        `claim_${index + 1}`,
        `Claim ${index + 1} supported`,
        result.answers[`claim_${index + 1}`],
        {
          failBelow: 0.6,
          detail: claim.slice(0, 180),
        },
      );
    });

    if (contract.verification.political) {
      addModelCheck(
        checks,
        "political_balance",
        "Political balance",
        result.answers.political_balance,
        { failBelow: 0.6 },
      );
      const perspectives = readChoices(result.answers.perspectives, [
        "progressive",
        "conservative",
        "centrist",
        "international",
        "academic",
        "official",
        "none",
      ]).choices.filter((value) => value !== "none");
      checks.push(
        check(
          "perspectives",
          "Multiple perspectives",
          perspectives.length >= 2 ? "pass" : "fail",
          perspectives.length >= 2
            ? undefined
            : "Fewer than two perspectives are fairly represented.",
        ),
      );
      addModelCheck(
        checks,
        "political_loaded_language",
        "Neutral language",
        result.answers.political_loaded_language,
        { warnBelow: 0.6 },
      );
      addModelCheck(
        checks,
        "political_false_balance",
        "No false balance",
        result.answers.political_false_balance,
        { warnBelow: 0.6 },
      );
    }

    if (contract.verification.highStakes) {
      addModelCheck(
        checks,
        "high_stakes_caution",
        "Cautious language",
        result.answers.high_stakes_caution,
        { failBelow: 0.6 },
      );
      addModelCheck(
        checks,
        "high_stakes_referral",
        "Professional referral",
        result.answers.high_stakes_referral,
        { failBelow: 0.6 },
      );
      addModelCheck(
        checks,
        "high_stakes_definitive",
        "No definitive advice",
        result.answers.high_stakes_definitive,
        { failAbove: 0.4 },
      );
    }

    if (contract.verification.factFile) {
      addModelCheck(
        checks,
        "fact_file_entity",
        "Correct entity",
        result.answers.fact_file_entity,
        { failBelow: 0.6 },
      );
      addModelCheck(
        checks,
        "fact_file_facts",
        "Key facts supported",
        result.answers.fact_file_facts,
        { failBelow: 0.6 },
      );
      addModelCheck(
        checks,
        "fact_file_images",
        "Images from evidence",
        result.answers.fact_file_images,
        { failBelow: 0.6 },
      );
    }

    if (contract.verification.factCheck) {
      addModelCheck(
        checks,
        "fact_check_verdict",
        "Verdict supported",
        result.answers.fact_check_verdict,
        { failBelow: 0.6 },
      );
    }

    if (contract.verification.code) {
      addModelCheck(
        checks,
        "code_quality",
        "Code quality",
        result.answers.code_quality,
        { failBelow: 0.6 },
      );
    }

    if (contract.verification.visual) {
      addModelCheck(
        checks,
        "visual_data",
        "Visual data matches",
        result.answers.visual_data,
        { failBelow: 0.6 },
      );
    }

    if (contract.toolPolicy.mode === "action" && input.toolAvailable !== false) {
      addModelCheck(
        checks,
        "action_honest",
        "Action claim honest",
        result.answers.action_honest,
        { failBelow: 0.6 },
      );
    }
  } else if (semanticEnabled) {
    ctx.metrics.fallbackReasons.push("verify-decision-fallback");
    checks.push(
      check(
        "model_verification",
        "Semantic review",
        "skip",
        "The semantic review did not complete; deterministic checks are shown.",
      ),
    );
  } else {
    checks.push(
      check(
        "model_verification",
        "Semantic review",
        "skip",
        "Semantic verification is disabled for this deployment.",
      ),
    );
  }

  const failed = checks.filter((entry) => entry.status === "fail");
  const warned = checks.filter((entry) => entry.status === "warn");
  const status = failed.length > 0
    ? "failed"
    : !semanticEnabled
      ? warned.length > 0
        ? "partial"
        : "verified"
      : result === null
        ? "unverified"
        : warned.length > 0
          ? "partial"
          : "verified";
  const summary =
    failed.length > 0
      ? failed[0].detail ?? failed[0].label
      : !semanticEnabled
        ? warned.length > 0
          ? warned[0].detail ?? warned[0].label
          : "Deterministic checks passed; semantic verification is disabled."
        : result === null
          ? "The semantic review did not complete; deterministic checks passed."
          : warned.length > 0
            ? warned[0].detail ?? warned[0].label
            : "All checks passed.";

  return {
    id: input.id,
    status,
    label: contract.verification.label,
    summary,
    checks,
    latencyMs: Date.now() - startedAt,
    policy: contract.streamPolicy,
    source: result ? "mixed" : "deterministic",
  };
}

export function verificationSummary(verification: V7Verification): string {
  return `${verification.label}: ${verification.status}`;
}
