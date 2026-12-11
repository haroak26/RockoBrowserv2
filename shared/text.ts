/**
 * Rocko never writes em dashes. Replace them with a simple hyphen at every
 * output boundary so old prompts, cached text and model quirks cannot leak one.
 */
export function stripEmDashes(text: string): string {
  return text.replace(/[—―]/g, "-");
}
