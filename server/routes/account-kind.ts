import type { Express } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { users, type User } from "@shared/schema";
import { DEVBASE_ACCOUNT, WAITIMO_ACCOUNT } from "@shared/accounts";
import { apiRateLimiter, audit, requireSessionAuth } from "./helpers";
import { activateRockoNewsletter } from "../lib/newsletter/account";

/**
 * Account-kind routes.
 *
 * WaitBase accounts are deliberately one-way: a member can upgrade to a full
 * Rocko account, but there is no route that turns a Rocko account back
 * into a WaitBase account. Auth/signup decides the starting kind; this module
 * only handles the explicit upgrade.
 */
export function registerAccountKindRoutes(app: Express): void {
  app.post(
    "/api/account/upgrade-to-waitimo",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      const parsed = z.object({ confirm: z.literal(true) }).safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          code: "confirmation-required",
          message: "Confirm the upgrade to continue.",
        });
      }

      const user = req.user as User;
      if (!user.emailVerified) {
        return res.status(403).json({
          code: "email-verification-required",
          message: "Verify your email before upgrading to a Rocko account.",
        });
      }

      try {
        const [upgraded] = await db
          .update(users)
          .set({ accountKind: WAITIMO_ACCOUNT })
          .where(and(eq(users.id, user.id), eq(users.accountKind, DEVBASE_ACCOUNT)))
          .returning({ id: users.id, accountKind: users.accountKind });

        if (upgraded) {
          audit(req, "account_upgrade", "Upgraded WaitBase account to Rocko");
          // Rocko accounts receive the weekly WaitBase newsletter by default.
          await activateRockoNewsletter(user).catch((err) =>
            console.error("[account-kind] newsletter activation failed:", err),
          );
          return res.json({ accountKind: upgraded.accountKind, upgraded: true });
        }

        const [current] = await db
          .select({ accountKind: users.accountKind })
          .from(users)
          .where(eq(users.id, user.id))
          .limit(1);
        if (!current) {
          return res.status(404).json({ message: "Account not found" });
        }
        if (current.accountKind === WAITIMO_ACCOUNT) {
          return res.json({ accountKind: WAITIMO_ACCOUNT, upgraded: false });
        }
        return res.status(409).json({
          code: "account-kind-unchanged",
          message: "This account can't be upgraded.",
        });
      } catch (err) {
        console.error("[account-kind] upgrade failed:", err);
        return res.status(500).json({ message: "Failed to upgrade the account" });
      }
    },
  );
}
