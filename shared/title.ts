/**
 * Compact chat titles: a 3-4 word noun phrase such as "OpenAI models
 * comparison". Both the model output and the deterministic fallback pass
 * through here so a title never becomes a clipped copy of the prompt.
 */

const MAX_WORDS = 4;

const LOW_SIGNAL = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "for",
  "with",
  "without",
  "about",
  "from",
  "into",
  "onto",
  "over",
  "under",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "as",
  "that",
  "this",
  "these",
  "those",
  "i",
  "me",
  "my",
  "we",
  "us",
  "our",
  "you",
  "your",
  "u",
  "it",
  "its",
  "he",
  "she",
  "they",
  "them",
  "their",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "am",
  "do",
  "does",
  "did",
  "can",
  "could",
  "should",
  "would",
  "will",
  "shall",
  "may",
  "might",
  "must",
  "have",
  "has",
  "had",
  "what",
  "when",
  "where",
  "why",
  "how",
  "which",
  "who",
  "whom",
  "whose",
  "please",
  "hey",
  "hi",
  "hello",
  "tell",
  "show",
  "give",
  "want",
  "need",
  "help",
  "let",
  "lets",
  "like",
  "just",
  "really",
  "some",
  "any",
  "not",
]);

const LEADING_NOISE = new Set([
  "how",
  "what",
  "why",
  "when",
  "where",
  "which",
  "who",
  "can",
  "could",
  "should",
  "would",
  "do",
  "does",
  "did",
  "is",
  "are",
  "the",
  "a",
  "an",
  "to",
  "please",
  "tell",
  "show",
  "give",
  "me",
  "i",
  "we",
  "you",
]);

function normalizeWord(word: string): string {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase();
}

function words(value: string): string[] {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Trim a model-written title to at most four meaningful words. */
export function limitTitleWords(value: string, maxWords = MAX_WORDS): string {
  const tokens = words(value);
  let start = 0;
  while (
    start < tokens.length - 1 &&
    LEADING_NOISE.has(normalizeWord(tokens[start]))
  ) {
    start += 1;
  }
  const limited = tokens.slice(start, start + maxWords);
  while (
    limited.length > 2 &&
    LOW_SIGNAL.has(normalizeWord(limited[limited.length - 1]))
  ) {
    limited.pop();
  }
  return limited.join(" ");
}

/** Deterministic fallback: the first four meaningful words of the request. */
export function fallbackTitleFromPrompt(
  value: string,
  maxWords = MAX_WORDS,
): string {
  const tokens = words(value);
  const meaningful = tokens.filter(
    (token) => !LOW_SIGNAL.has(normalizeWord(token)),
  );
  const picked = (meaningful.length > 0 ? meaningful : tokens).slice(
    0,
    maxWords,
  );
  const title = sanitizeChatTitle(
    picked.join(" ").replace(/[.!?,;:。！？…]+$/g, ""),
  );
  return title || "New chat";
}

/**
 * Normalise a model-written or fallback title: strip markdown, hashtags,
 * leading thought labels and stray labels, then keep it to a short noun
 * phrase. C# and F# are preserved because only whitespace/start-prefixed
 * hashes count as hashtag markers.
 */
export function sanitizeChatTitle(value: string, maxWords = MAX_WORDS): string {
  let title = value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#{1,6}\s*/, "")
    .replace(/[`*_]+/g, "")
    .replace(/(^|\s)#+(?=\w)/g, "$1")
    .replace(/^(?:thought|thinking|analysis|reasoning|chain of thought|response|answer)\b[\s:–—-]*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  title = title.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
  title = title.replace(/[.!?,;:。！？…]+$/g, "").trim();
  return limitTitleWords(title, maxWords);
}

const GENERIC_TITLES = new Set([
  "image",
  "images",
  "img",
  "photo",
  "photos",
  "picture",
  "pictures",
  "screenshot",
  "screenshots",
  "logo",
  "icon",
  "graphic",
  "file",
  "files",
  "document",
  "documents",
  "attachment",
  "attachments",
  "untitled",
  "new chat",
]);

export function isGenericChatTitle(value: string): boolean {
  const clean = value.replace(/\s+/g, " ").trim().toLowerCase();
  if (!clean) return true;
  if (GENERIC_TITLES.has(clean)) return true;
  if (/\battached files?\b/i.test(clean)) return true;
  const words = clean.split(" ").filter(Boolean);
  return words.length < 2 && GENERIC_TITLES.has(words[0] ?? "");
}
