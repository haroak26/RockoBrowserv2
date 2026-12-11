import {
  broadcastAudienceCount,
  broadcastAudienceLabel,
  broadcastClickRate,
  broadcastOpenRate,
  stripBroadcastHtml,
  type BroadcastStats,
  type BroadcastStatus,
} from "@shared/broadcast";

export type {
  Broadcast,
  BroadcastAudience,
  BroadcastAudiencePerson,
  BroadcastAudiencePerson as AudiencePerson,
  BroadcastStats,
  BroadcastStatus,
} from "@shared/broadcast";

export {
  broadcastAudienceCount,
  broadcastAudienceLabel,
  isBroadcastEditable,
} from "@shared/broadcast";

export const stripHtml = stripBroadcastHtml;

export const BROADCAST_STATUS_META: Record<
  BroadcastStatus,
  { label: string; chip: string; dot: string; icon: string }
> = {
  draft: {
    label: "Draft",
    chip: "bg-surface-hover text-fg-muted",
    dot: "bg-fg-faint",
    icon: "bg-surface-hover text-fg-muted",
  },
  scheduled: {
    label: "Scheduled",
    chip: "bg-warning/12 text-warning",
    dot: "bg-warning",
    icon: "bg-warning/12 text-warning",
  },
  sending: {
    label: "Sending",
    chip: "bg-info/10 text-info",
    dot: "bg-info",
    icon: "bg-info/10 text-info",
  },
  sent: {
    label: "Sent",
    chip: "bg-success/10 text-success",
    dot: "bg-success",
    icon: "bg-success/10 text-success",
  },
};

export function formatBroadcastDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

export function formatBroadcastDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${formatBroadcastDate(value)}, ${date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })}`;
}

export function openRate(stats: BroadcastStats | null): number | null {
  return broadcastOpenRate(stats);
}

export function clickRate(stats: BroadcastStats | null): number | null {
  return broadcastClickRate(stats);
}
