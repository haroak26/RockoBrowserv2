import type { Express } from "express";
import { z } from "zod";
import {
  addToStackNewsletterAudience,
  isStackNewsletterAudienceConfigured,
} from "../resend";
import { publicRateLimiter } from "./helpers";
import { recordPublicNewsletterSignup } from "../lib/newsletter/account";

const newsletterSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100),
  email: z.string().trim().email("Enter a valid email address").max(320),
  frequency: z.enum(["daily", "weekly"]),
});

export function registerNewsletterRoutes(app: Express): void {
  app.post("/api/newsletter", publicRateLimiter, async (req, res) => {
    const parsed = newsletterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ message: parsed.error.errors[0]?.message ?? "Invalid email address" });
    }

    const email = parsed.data.email.toLowerCase();

    // Persist the signup first so an account created later with this email can
    // be linked even when the mail provider is temporarily unavailable.
    let frequency = parsed.data.frequency;
    try {
      const stored = await recordPublicNewsletterSignup({
        email,
        name: parsed.data.name,
        frequency: parsed.data.frequency,
      });
      frequency = stored.frequency;
    } catch (err) {
      console.error("[newsletter] failed to store signup:", err);
      if (process.env.NODE_ENV === "production") {
        return res.status(500).json({ message: "Could not record this newsletter signup" });
      }
    }

    if (!isStackNewsletterAudienceConfigured(frequency)) {
      if (process.env.NODE_ENV !== "production") {
        console.info(
          "[newsletter] dev signup (Resend segment not configured):",
          frequency,
          email,
        );
        return res.status(201).json({ subscribed: true });
      }
      return res.status(503).json({ message: "Newsletter signups are not configured" });
    }

    const subscribed = await addToStackNewsletterAudience(email, {
      firstName: parsed.data.name,
      frequency,
    });
    if (!subscribed) {
      return res.status(502).json({ message: "Could not subscribe this email" });
    }

    return res.status(201).json({ subscribed: true });
  });
}
