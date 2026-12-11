/**
 * Account kinds shared by the app, the auth surface and the WaitBase board.
 *
 * A `devbase` account is the lightweight community account: it can upvote,
 * comment and follow launches. A `waitimo` account is the full product
 * account: it can own workspaces, submit launches and take part in events.
 *
 * Upgrading WaitBase → Rocko is one-way. There is no reverse operation.
 */

export const ACCOUNT_KINDS = ["devbase", "waitimo"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const DEVBASE_ACCOUNT: AccountKind = "devbase";
export const WAITIMO_ACCOUNT: AccountKind = "waitimo";
export const DEFAULT_ACCOUNT_KIND: AccountKind = WAITIMO_ACCOUNT;

/** API error code used when a WaitBase account hits a Rocko-only action. */
export const WAITIMO_REQUIRED_CODE = "waitimo-required";

type AccountKindCarrier = { accountKind?: string | null } | null | undefined;

export function isAccountKind(value: unknown): value is AccountKind {
  return typeof value === "string" && (ACCOUNT_KINDS as readonly string[]).includes(value);
}

/**
 * Maps a signup intent (`?intent=devbase`) to the starting account kind.
 * Anything else, including a missing/legacy intent, stays a full account.
 */
export function accountKindFromSignupIntent(intent: unknown): AccountKind {
  return typeof intent === "string" && intent.trim().toLowerCase() === DEVBASE_ACCOUNT
    ? DEVBASE_ACCOUNT
    : WAITIMO_ACCOUNT;
}

/** Reads a stored kind, falling back to the legacy full account for old rows. */
export function normalizeAccountKind(value: unknown): AccountKind {
  return isAccountKind(value) ? value : DEFAULT_ACCOUNT_KIND;
}

export function isDevbaseAccount(user: AccountKindCarrier): boolean {
  return normalizeAccountKind(user?.accountKind) === DEVBASE_ACCOUNT;
}

export function isRockoAccount(user: AccountKindCarrier): boolean {
  return normalizeAccountKind(user?.accountKind) === WAITIMO_ACCOUNT;
}
