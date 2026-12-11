import { runDecision } from "./liquid";

const REVIEW_TIMEOUT_MS = 1_500;
const COPYRIGHT_THRESHOLD = 0.6;

export interface CopyrightSource {
  title: string;
  url: string;
}

export interface CopyrightReview {
  violation: boolean;
  probability: number | null;
}

function fallbackReview(answer: string): CopyrightReview {
  const longQuote = /["“]([^"”]{240,})["”]/.exec(answer);
  return { violation: Boolean(longQuote), probability: longQuote ? 1 : null };
}

export async function reviewCopyright(
  input: { answer: string; sources: CopyrightSource[] },
  signal?: AbortSignal,
): Promise<CopyrightReview> {
  const answer = input.answer.trim().slice(0, 8000);
  if (!answer) return { violation: false, probability: null };

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), REVIEW_TIMEOUT_MS);
  timer.unref?.();

  try {
    const result = await runDecision({
      state: {
        answer,
        sources: input.sources.slice(0, 10).map((source) => ({
          title: source.title,
          url: source.url,
        })),
      },
      questions: {
        copyright: {
          type: "noul",
          instructions: [
            "Does this answer reproduce a long verbatim passage from a copyrighted work, or quote lyrics, book text, a paid article, or another protected work without a clear source link?",
            "A short quote with a clear source link is acceptable. A summary or original writing is acceptable.",
          ].join(" "),
          criteria: {
            true: "A long verbatim reproduction, or a quote without clear attribution and a source link.",
            false: "Original writing, a summary, or a short quote clearly linked to its source.",
          },
        },
      },
      signal: controller.signal,
    });

    const raw = result?.answers.copyright;
    const probability =
      raw && typeof raw === "object"
        ? (raw as Record<string, unknown>).noul
        : raw;
    if (typeof probability !== "number" || !Number.isFinite(probability)) {
      return fallbackReview(answer);
    }

    return {
      violation: probability >= COPYRIGHT_THRESHOLD,
      probability,
    };
  } catch {
    return fallbackReview(answer);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
