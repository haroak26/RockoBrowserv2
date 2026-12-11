import { detectOutputLeak } from "@shared/privacy-protocol";
import { hasLongQuote } from "./text";

export function outputSafety(text: string): {
  blocked: boolean;
  code?: string;
  message?: string;
} {
  if (hasLongQuote(text)) {
    return {
      blocked: true,
      code: "copyright_output",
      message:
        "This answer was blocked by the Copyright Protocol. Ask for a summary, a short attributed quote, or a link to the original source.",
    };
  }
  if (detectOutputLeak(text)) {
    return {
      blocked: true,
      code: "output_safety",
      message: "This response was blocked by the Output Safety Protocol.",
    };
  }
  return { blocked: false };
}

export function safetyRules(input: { political: boolean; highStakes: boolean }): string {
  const rules: string[] = [];
  if (input.political) {
    rules.push(
      "For political topics, present the strongest argument for each major perspective, separate confirmed facts from opinion, name common ground, avoid loaded language and do not endorse a side.",
    );
  }
  if (input.highStakes) {
    rules.push(
      "For medical, legal or financial topics, use cautious language, state the limits, name the key risks and recommend a qualified professional. Do not give a definitive diagnosis, legal conclusion or investment instruction.",
    );
  }
  return rules.join(" ");
}
