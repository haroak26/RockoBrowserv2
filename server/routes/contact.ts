import type { Express, Request, Response } from "express";
import { z } from "zod";
import { publicStrictRateLimiter } from "./helpers";
import { sendContactConfirmationEmail, sendContactTeamEmail } from "../email";

/*
 * Public contact form (/contact).
 *
 * Two emails per submission: a confirmation to the sender, and a
 * [BETASUPPORT] notification to the team inbox (reply-to set to the sender).
 * The route is CSRF-exempt by design (see server/index.ts) and rate limited.
 */

const contactSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(5000),
});

const SEND_FAILED_MESSAGE =
  "We couldn't send your message right now. Please email hello@askrocko.com instead.";

export function registerContactRoutes(app: Express): void {
  app.post("/api/contact", publicStrictRateLimiter, async (req: Request, res: Response) => {
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Please complete every field with a valid email address." });
    }

    const { name, email, subject, message } = parsed.data;

    try {
      const [notified, confirmed] = await Promise.all([
        sendContactTeamEmail(name, email, subject, message),
        sendContactConfirmationEmail(email, name, subject, message),
      ]);

      if (!notified) {
        return res.status(502).json({ message: SEND_FAILED_MESSAGE });
      }
      if (!confirmed) {
        console.warn("[contact] team notified but confirmation email failed for:", email);
      }

      return res.json({ ok: true });
    } catch (err) {
      console.error("[contact] send failed:", err);
      return res.status(502).json({ message: SEND_FAILED_MESSAGE });
    }
  });
}
