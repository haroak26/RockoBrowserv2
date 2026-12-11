/**
 * Account deletion and signup-abuse rules shared by the API, auth surfaces and
 * the legal copy.
 *
 * Deleting an account leaves an email-only hold for 14 days. Creating a new
 * account from that email inside the hold window permanently blocks the email
 * from creating accounts again, to protect the free tier from repeated abuse.
 */

export const ACCOUNT_DELETION_HOLD_DAYS = 14;
export const ACCOUNT_DELETION_HOLD_MS = ACCOUNT_DELETION_HOLD_DAYS * 24 * 60 * 60 * 1000;

export const BLOCKED_SIGNUP_CODE = "email-blocked";

export const BLOCKED_SIGNUP_MESSAGE =
  "This email has already been used for a Rocko account. Due to this, the email has been blocked from creating a new account, to prevent abuse to our generous free tier.";

export function deletionHoldExpiry(now = new Date()): Date {
  return new Date(now.getTime() + ACCOUNT_DELETION_HOLD_MS);
}
