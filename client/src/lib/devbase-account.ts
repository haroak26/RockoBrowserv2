import {
  WAITIMO_REQUIRED_CODE,
  normalizeAccountKind,
  type AccountKind,
} from "@shared/accounts";

export type UpgradeToRockoResult = {
  accountKind: AccountKind;
  upgraded: boolean;
};

export class AccountKindError extends Error {
  status: number;
  code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = "AccountKindError";
    this.status = status;
    this.code = code;
  }
}

/** One-way WaitBase → Rocko upgrade. Never writes the reverse value. */
export async function upgradeToRocko(): Promise<UpgradeToRockoResult> {
  const res = await fetch("/api/account/upgrade-to-waitimo", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ confirm: true }),
  });
  const payload = (await res.json().catch(() => null)) as
    | (Partial<UpgradeToRockoResult> & { message?: string; code?: string })
    | null;
  if (!res.ok) {
    throw new AccountKindError(
      res.status,
      payload?.message || "Failed to upgrade the account",
      payload?.code ?? null,
    );
  }
  return {
    accountKind: normalizeAccountKind(payload?.accountKind),
    upgraded: payload?.upgraded === true,
  };
}

export function isRockoRequired(error: unknown): boolean {
  return (
    error instanceof AccountKindError &&
    (error.code === WAITIMO_REQUIRED_CODE || error.status === 403)
  );
}
