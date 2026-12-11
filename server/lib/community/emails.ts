/**
 * Community mail renders through the React email kit in `server/emails`, so
 * waitlist and community mail share the same quiet system chrome.
 */
export {
  buildCommunityAnnouncementEmail,
  buildCommunityRejectedEmail,
  buildCommunityWelcomeEmail,
} from "../../emails/community";
