export const PRIVACY_PROTOCOL_NAME = "Privacy Protocol";
export const UTILITY_PROTOCOL_NAME = "Utility Protocol";

/**
 * Human-readable Utility Protocol reply. This is shown as a normal assistant
 * answer (no blocked card, no model call) while saying the same thing as the
 * old Utility Protocol box.
 */
export const UTILITY_PROTOCOL_REPLY = [
  "I’m here and ready.",
  "Tell me what you’d like to work on: ask a question, or ask me to research, write, plan or code something.",
  "For example: “Compare the latest AI models”, “Plan a three-day trip” or “Fix this code.”",
].join("\n\n");
