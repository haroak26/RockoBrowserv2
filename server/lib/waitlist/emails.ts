/**
 * Waitlist mail renders through the React email kit in `server/emails`, the
 * same kit every system and community email uses.
 */
export {
  buildWaitlistConfirmationEmail,
  buildWaitlistConfirmedEmail,
  buildWaitlistUnsubscribedEmail,
  type WaitlistEmail,
} from "../../emails/waitlist";
