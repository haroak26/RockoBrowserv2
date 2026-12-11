export function secondsLabel(value?: number): string {
  if (!value || value < 1_000) return "";
  return `${Math.max(1, Math.round(value / 1_000))}s`;
}

export function bytesLabel(value: number): string {
  if (value < 1_024) return `${value} B`;
  if (value < 1_024 * 1_024) return `${Math.round(value / 1_024)} KB`;
  return `${(value / (1_024 * 1_024)).toFixed(1)} MB`;
}

export function toolLabel(tool: string): string {
  const clean = tool.replace(/__/g, " · ").replace(/_/g, " ");
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function workSummaryLabel(
  status: "done" | "cancelled" | "error",
  total: number,
  durationMs: number,
): string {
  const duration = secondsLabel(durationMs);
  if (status === "cancelled") {
    return total > 0 ? `Stopped after ${total} ${total === 1 ? "task" : "tasks"}` : "Stopped";
  }
  if (status === "error") return "The work stopped";
  if (duration && total > 0) return `Worked for ${duration} · ${total} ${total === 1 ? "task" : "tasks"}`;
  if (duration) return `Worked for ${duration}`;
  return "Worked through it";
}
