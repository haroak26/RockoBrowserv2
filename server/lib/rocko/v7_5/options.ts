function cleanOption(value: string): string {
  return value
    .replace(/^(?:the|a|an)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function compareOptions(message: string): string[] {
  let cleaned = message.replace(/\s+/g, " ").trim();
  cleaned = cleaned.replace(
    /^(?:please\s+)?(?:compare|contrast|which is better|should i choose|help me choose)\s+/i,
    "",
  );
  cleaned = cleaned.replace(/[?.!]+$/, "");
  const versus =
    /^(.+?)\s+(?:vs\.?|versus|or)\s+(.+?)(?:\s+for\s+.+)?$/i.exec(cleaned);
  const and =
    /^(.+?)\s+and\s+(.+?)(?:\s+for\s+.+)?$/i.exec(cleaned);
  const match = versus ?? and;
  if (!match) return [];
  const left = cleanOption(match[1]);
  const right = cleanOption(match[2]);
  return [left, right].filter(
    (value) => value.length > 1 && value.length < 80,
  );
}
