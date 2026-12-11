import { eq } from "drizzle-orm";
import { emailDeliveries } from "@shared/schema";
import { db } from "../db";
import { sendSystemEmail } from "../email";
import { enqueueJob, registerJobHandler } from "./jobs";

export type SystemEmailJobPayload = {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  workspaceId: string;
  memberId?: string | null;
  type: string;
  deliveryId?: string;
};

/**
 * Queues a system email and creates its delivery row up front. The provider
 * call happens in the durable worker, so a deploy or crash cannot drop it.
 */
export async function enqueueSystemEmail(
  input: Omit<SystemEmailJobPayload, "deliveryId">,
): Promise<string> {
  const [delivery] = await db
    .insert(emailDeliveries)
    .values({
      workspaceId: input.workspaceId,
      memberId: input.memberId ?? null,
      type: input.type,
      provider: "resend",
      status: "queued",
    })
    .returning({ id: emailDeliveries.id });
  await enqueueJob("email.send", {
    ...input,
    deliveryId: delivery.id,
  } satisfies SystemEmailJobPayload);
  return delivery.id;
}

export function registerEmailJobHandlers(): void {
  registerJobHandler("email.send", async (payload) => {
    const job = payload as unknown as SystemEmailJobPayload;
    if (!job.to || !job.subject) throw new Error("Email job is missing recipient or subject");
    const sent = await sendSystemEmail(job.to, job.subject, job.text, job.html, job.replyTo);
    if (job.deliveryId) {
      await db
        .update(emailDeliveries)
        .set({
          status: sent ? "sent" : "failed",
          error: sent ? null : "Provider rejected or not configured",
          sentAt: sent ? new Date() : null,
        })
        .where(eq(emailDeliveries.id, job.deliveryId));
    }
    if (!sent) throw new Error("Email provider rejected or is not configured");
  });
}
