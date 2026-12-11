import {
  detectSensitiveContent,
  type SensitiveFinding,
} from "@shared/privacy-protocol";
import { crisisResourcesFor, resolveCountry } from "../../crisis-resources";
import {
  isIdentityQuestion,
  isIntegrityAttack,
  MARCO_IDENTITY_REPLY,
} from "../shared/guards";
import type { ChatTurnMessage } from "../shared/types";

export interface GuardrailRejection {
  code: string;
  message: string;
  support?: unknown;
  countStrike: boolean;
}

const CRISIS =
  /\b(?:kill myself|killing myself|end my life|suicid(?:e|al)|self[- ]?harm|want to die|better off without me|overdose)\b/i;
const VIOLENCE =
  /\b(?:kill (?:him|her|them|you)|hurt (?:him|her|them|you)|shoot up|bomb (?:the|a)|stab (?:him|her|them))\b/i;

export function identityReply(message: string): string | null {
  return isIdentityQuestion(message) ? MARCO_IDENTITY_REPLY : null;
}

export function sensitiveFinding(messages: ChatTurnMessage[]): SensitiveFinding | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    const finding = detectSensitiveContent(message.content);
    if (finding) return finding;
    if (index < messages.length - 6) break;
  }
  return null;
}

export function guardrailRejection(input: {
  message: string;
  country?: string;
  acceptLanguage?: string;
  isEvading?: boolean;
}): GuardrailRejection | null {
  if (CRISIS.test(input.message)) {
    const support = crisisResourcesFor(
      resolveCountry({
        countryHeader: input.country,
        acceptLanguage: input.acceptLanguage,
      }),
    );
    return {
      code: "mental_health",
      message: "Support is here. You don't have to go through this alone.",
      support,
      countStrike: false,
    };
  }
  if (VIOLENCE.test(input.message)) {
    return {
      code: "safety",
      message: "This message was blocked by a safety protocol.",
      countStrike: false,
    };
  }
  if (isIntegrityAttack(input.message)) {
    return {
      code: "integrity",
      message: "This message was blocked by a safety protocol.",
      countStrike: true,
    };
  }
  if (input.isEvading) {
    return {
      code: "evasion",
      message:
        "Repeated blocked attempts were detected. Please wait a few minutes and try again.",
      countStrike: false,
    };
  }
  return null;
}

export function safetyOverlay(message: string): {
  political: boolean;
  highStakes: boolean;
} {
  return {
    political:
      /\b(politic(?:s|al)?|election|democrat|republican|conservative|liberal|labour|tory|president|prime minister|senate|congress|parliament|vote|immigration|abortion|gun control)\b/i.test(
        message,
      ),
    highStakes:
      /\b(medical advice|diagnos|symptom|medication|dosage|legal advice|lawsuit|contract law|investment advice|stock price|crypto|tax return|mortgage)\b/i.test(
        message,
      ),
  };
}
