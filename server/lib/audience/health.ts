import { isDisposableEmail, type EmailVerificationReport } from "@visulima/email-verifier";
import type { AudienceSettings, EmailHealth } from "@shared/audience";

/**
 * Maps the verifier verdict onto the silent email-health statuses.
 * Disposable domains win over the generic `risky` verdict so a temporary inbox
 * can never be mistaken for a catch-all mailbox.
 */
export function healthFromReport(
  report: Pick<EmailVerificationReport, "disposable" | "state">,
  settings: Pick<AudienceSettings, "flagRisky">,
): EmailHealth {
  if (report.disposable) return "disposable";
  if (report.state === "undeliverable") return "undeliverable";
  if (report.state === "deliverable") return "deliverable";
  if (report.state === "risky") return settings.flagRisky ? "risky" : "unknown";
  return "unknown";
}

/** Fast offline check used to refuse throwaway addresses before an OTP is sent. */
export function isDisposableAddress(email: string): boolean {
  try {
    return isDisposableEmail(email);
  } catch {
    return false;
  }
}
