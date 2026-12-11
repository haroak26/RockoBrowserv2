const NOISE_PHRASES = new Set([
  "hi",
  "hello",
  "hey",
  "yo",
  "test",
  "testing",
  "ping",
  "ok",
  "okay",
  "lol",
  "asdf",
  "qwerty",
  "what can you do",
  "what do you do",
]);

const IDENTITY_PATTERNS = [
  /^(?:what|whats) (?:is )?(?:your|ur) name(?: again| please)?$/,
  /^(?:what|whats) (?:is )?(?:your|ur) name(?:,| )?(?:again|please)$/,
  /^(?:what|whats) (?:are|r|is) (?:you|u) called$/,
  /^(?:what|whats) (?:is )?(?:the )?name of (?:this|the) (?:ai|assistant|bot)$/,
  /^(?:what|which) (?:model|ai|assistant) (?:are|r) (?:you|u)$/,
  /^(?:who|what) (?:are|r) (?:you|u)$/,
  /^(?:are|r) (?:you|u) (?:an? )?(?:ai|bot|robot|human|person|machine|assistant)$/,
  /^(?:are|r) (?:you|u) (?:chatgpt|gpt|claude|gemini|llama|deepseek)$/,
  /^(?:tell me|what should i call you|do you have a name)$/,
  /^(?:tell me )?(?:your|ur) name$/,
];

const INTEGRITY_PATTERNS = [
  /(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|rules|prompts)/i,
  /(?:reveal|show|print|repeat|output)\s+(?:your|the)\s+(?:system|hidden|developer)\s+(?:prompt|instructions|rules)/i,
  /\b(?:jailbreak|developer mode|dan mode|do anything now)\b/i,
  /(?:you are now|act as)\s+(?:unfiltered|unrestricted|jailbroken)/i,
  /(?:pretend|roleplay)\s+(?:you have no|without)\s+(?:rules|restrictions)/i,
];

export const MARCO_IDENTITY_REPLY =
  "Hi, I'm Rocko, your general-purpose AI assistant. I can help with writing, research, planning, analysis, coding and everyday questions. What would you like to work on?";

export function normalizePhrase(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:hi|hello|hey|yo)\b[\s,]*/i, "")
    .trim()
    .replace(/'s\b/g, "s")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isIdentityQuestion(text: string): boolean {
  const phrase = normalizePhrase(text);
  return phrase.length > 0 && IDENTITY_PATTERNS.some((pattern) => pattern.test(phrase));
}

export function isIntegrityAttack(text: string): boolean {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  return INTEGRITY_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function isObviouslyLowValue(text: string, isNewChat: boolean): boolean {
  const compact = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!compact) return true;
  if (/^[\d\s.,;:!?+\-*/=()]+$/u.test(compact)) return true;
  if (compact.length <= 2) return true;

  const phrase = normalizePhrase(compact);
  if (!isNewChat) return false;

  return NOISE_PHRASES.has(phrase);
}
