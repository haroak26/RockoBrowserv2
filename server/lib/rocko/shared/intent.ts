import type { MarcoHistoryMessage } from "./events";

export type InteractionMode =
  | "quick"
  | "research"
  | "analysis"
  | "writing"
  | "email"
  | "coding"
  | "planning";

const EMAIL_PATTERN =
  /\b(e-?mail|cover letter|letter of (?:recommendation|complaint|resignation)|reply to|respond to|inbox|dm|message to (?:my|the|our) (?:boss|team|client|customer|manager)|write to (?:my|the|our))\b/i;
const CODING_PATTERN =
  /\b(code|coding|program|script|function|class|bug|debug|stack trace|exception|typescript|javascript|python|react|node\.?js|sql|api|regex|refactor|npm|git|deploy|compile|unit test)\b/i;
const MARKET_PATTERN =
  /\b(?:stocks?|share price|shares of|ticker|market cap|earnings|quarterly results|ipo|crypto(?:currency)?|bitcoin|ethereum|nasdaq|nyse|s&p(?: 500)?|dow jones|interest rates?|inflation|fed rate|tariffs?)\b/i;

const VERIFY_PATTERN =
  /\b(?:fact[- ]?check|is it true|i heard|according to|reportedly|rumou?r|verify (?:this|that|whether)|did .* (?:really|actually)|(?:new|recent|latest) (?:report|study|data|filing|announcement)|(?:report|study|data|filing) (?:says|shows|found|claims))\b/i;

const RESEARCH_PATTERN =
  /\b(research|look up|find out|latest|news|current|right now|today'?s?|tonight|yesterday|this (?:week|month|year)|recent(?:ly)?|breaking|headlines?|developments?|up[ -]to[ -]date|what'?s (?:happening|going on|new)|what (?:is )?(?:happening|going on)|source[s]?|statistics|market share|competitors?|who is|price of|how much does|compare (?:hotels|flights|products|prices|plans|options|models)|(?:19|20)\d{2}\b)\b/i;

const CURRENT_EVENTS_PATTERN =
  /\b(?:current events?|what'?s (?:happening|going on|new)|what (?:is |are )?(?:happening|going on)|what happened (?:to|with|at)|latest news|breaking news|headlines?|news|update on|latest on|right now|this (?:week|month|year)|recent(?:ly)?|today|tonight|yesterday|up[ -]to[ -]date|developments?)\b/i;

const FACT_LOOKUP_PATTERN =
  /\b(?:what (?:school|team|country|city|town|university|college|club|company|nationality|age|height|net worth|year)|what (?:is|was) the (?:population|capital|price|cost|height|length|net worth|release date|founding date)|which (?:school|team|country|city|university|college|club|company)|where (?:does|did|do|is|was|are|were)\b[^?]{0,60}\b(?:live|lives|go|goes|went|study|studies|work|works|play|plays|come from|based|located)|when (?:is|was|did|does)\b[^?]{0,60}\b(?:born|die|died|marry|married|launch|launched|start|started|end|ended|release|released|publish|published)|how (?:old|tall|rich|big|long|far) (?:is|was|are|were)|who (?:is|was|owns|runs|leads|founded|invented|discovered|won|plays|played|directed|wrote|sang|created|built|designed))\b/i;

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"']+/i;

const PLANNING_PATTERN =
  /\b(plan|roadmap|itinerary|schedule|timeline|launch|steps to|agenda|milestones|organize|prepare for|checklist)\b/i;
const ANALYSIS_PATTERN =
  /\b(analy[sz]e|analysis|pros and cons|trade-?offs?|evaluate|assess|breakdown|insights?|why|should i|which is better|decide|choose|pick|recommend|dashboard|metrics?|kpi|chart|data)\b/i;
const WRITING_PATTERN =
  /\b(write|draft|rewrite|edit|blog|article|post|caption|headline|essay|story|script|copy|summari[sz]e|paraphrase|pitch)\b/i;

function contextSource(message: string, history: MarcoHistoryMessage[] = []): string {
  const text = message.trim();
  const words = text.split(/\s+/).filter(Boolean);
  const priorUser = [...history].reverse().find((entry) => entry.role === "user")?.content ?? "";
  return words.length <= 6 && priorUser ? `${priorUser} ${text}` : text;
}

export function isCurrentEventsRequest(
  message: string,
  history: MarcoHistoryMessage[] = [],
): boolean {
  const text = message.trim();
  if (!text) return false;
  const source = contextSource(text, history);
  return (
    CURRENT_EVENTS_PATTERN.test(source) ||
    MARKET_PATTERN.test(source) ||
    VERIFY_PATTERN.test(source)
  );
}

export function isFactualLookupRequest(
  message: string,
  history: MarcoHistoryMessage[] = [],
): boolean {
  const text = message.trim();
  if (!text) return false;
  return FACT_LOOKUP_PATTERN.test(contextSource(text, history));
}

export function needsPremiseCheck(
  message: string,
  history: MarcoHistoryMessage[] = [],
): boolean {
  const text = message.trim();
  if (!text) return false;
  const source = contextSource(text, history);
  return MARKET_PATTERN.test(source) || VERIFY_PATTERN.test(source);
}

export function hasExplicitUrl(message: string): boolean {
  return URL_PATTERN.test(message);
}

export function extractExplicitUrl(message: string): string | null {
  return message.match(URL_PATTERN)?.[0] ?? null;
}

export function isImageRequest(message: string, history: MarcoHistoryMessage[] = []): boolean {
  return /\b(?:image|images|photo|photos|picture|pictures|illustration|illustrations|visual|visuals|wallpaper|wallpapers)\b/i.test(
    contextSource(message, history),
  );
}

export function isExplicitVisualRequest(
  message: string,
  history: MarcoHistoryMessage[] = [],
): boolean {
  return /\b(?:dashboard|charts?|graphs?|kpis?|scorecard|visuali[sz]e|data viz(?:ualization)?|at a glance)\b/i.test(
    contextSource(message, history),
  );
}

export function classifyMode(
  message: string,
  history: MarcoHistoryMessage[] = [],
): InteractionMode {
  const text = message.trim();
  if (!text) return "quick";
  const source = contextSource(text, history);

  if (EMAIL_PATTERN.test(source)) return "email";
  if (CODING_PATTERN.test(source)) return "coding";
  if (MARKET_PATTERN.test(source) || RESEARCH_PATTERN.test(source)) return "research";
  if (PLANNING_PATTERN.test(source)) return "planning";
  if (ANALYSIS_PATTERN.test(source)) return "analysis";
  if (WRITING_PATTERN.test(source)) return "writing";
  return "quick";
}
