import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { establishSession } from "../auth";
import { redeemAccessCode } from "../lib/access-codes";

const redeemSchema = z.object({ code: z.string().trim().min(4).max(64) });

export function registerAccessRoutes(app: Express): void {
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 12,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many attempts. Try again in a minute." },
  });

  // Public front door: a one-time invitation code is exchanged for a session.
  app.post("/api/access/redeem", limiter, async (req, res) => {
    const parsed = redeemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Enter the code from your invitation." });
    }
    try {
      const { user, name } = await redeemAccessCode(parsed.data.code);
      await establishSession(req, user);
      return res.json({
        name,
        user: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          email: user.email,
          avatarUrl: user.avatarUrl,
        },
      });
    } catch (error) {
      return res.status(400).json({
        message:
          error instanceof Error ? error.message : "That code could not be redeemed.",
      });
    }
  });
}
