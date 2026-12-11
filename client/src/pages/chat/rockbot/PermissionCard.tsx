import { useState } from "react";
import {
  CalendarDays,
  CreditCard,
  FileText,
  Github,
  Globe,
  ListChecks,
  Mail,
  MapPin,
  MessageCircle,
  NotebookText,
  Search,
  ShieldAlert,
  Table2,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/button";
import type { PermissionDecision } from "@shared/rockbot/events";
import type { RockbotPermissionView } from "./turnMachine";
import { toolLabel } from "./labels";

const TOOLKIT_LOGOS: Record<string, string> = {
  gmail: "/connectors/gmail.svg",
  googlecalendar: "/connectors/googlecalendar.svg",
  googledrive: "/connectors/googledrive.svg",
  googleslides: "/connectors/googleslides.svg",
  googletasks: "/connectors/googletasks.svg",
  googlemaps: "/connectors/google-maps.svg",
  notion: "/connectors/notion.svg",
  slack: "/connectors/slack.svg",
  github: "/connectors/github.svg",
  figma: "/connectors/figma.svg",
  reddit: "/connectors/reddit.svg",
  hackernews: "/connectors/hackernews.svg",
  magicslides: "/connectors/magicslides.svg",
};

const TOOLKIT_NAMES: Record<string, string> = {
  gmail: "Gmail",
  googlecalendar: "Google Calendar",
  googledrive: "Google Drive",
  googleslides: "Google Slides",
  googletasks: "Google Tasks",
  googlemaps: "Google Maps",
  googledocs: "Google Docs",
  googlesheets: "Google Sheets",
  notion: "Notion",
  slack: "Slack",
  github: "GitHub",
  figma: "Figma",
  reddit: "Reddit",
  hackernews: "Hacker News",
  magicslides: "MagicSlides",
  airtable: "Airtable",
  asana: "Asana",
  jira: "Jira",
  trello: "Trello",
  linear: "Linear",
  stripe: "Stripe",
  hubspot: "HubSpot",
  salesforce: "Salesforce",
  discord: "Discord",
  dropbox: "Dropbox",
  linkedin: "LinkedIn",
};

function titleCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(" ");
}

function iconFor(text: string): LucideIcon {
  if (/calendar|event|meeting|schedul/.test(text)) return CalendarDays;
  if (/mail|email|inbox|gmail/.test(text)) return Mail;
  if (/sheet|spreadsheet|table|airtable/.test(text)) return Table2;
  if (/drive|doc|file|folder|slide|deck/.test(text)) return FileText;
  if (/task|todo|checklist|reminder/.test(text)) return ListChecks;
  if (/slack|discord|message|chat|dm\b/.test(text)) return MessageCircle;
  if (/github|git|repo|pull|issue|commit/.test(text)) return Github;
  if (/map|place|location|direction|route/.test(text)) return MapPin;
  if (/payment|invoice|charge|stripe|card/.test(text)) return CreditCard;
  if (/notion|page|note/.test(text)) return NotebookText;
  if (/search|find|query/.test(text)) return Search;
  if (/web|browse|fetch|http/.test(text)) return Globe;
  if (/bash|shell|terminal|exec|command|run/.test(text)) return Terminal;
  return ShieldAlert;
}

function permissionVisual(tool: string): {
  label: string;
  logo?: string;
  Icon: LucideIcon;
} {
  const flat = tool.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const [namespace, ...rest] = tool.split("__");
  if (rest.length > 0) {
    const key = namespace.toLowerCase().replace(/[^a-z0-9]/g, "");
    const name =
      TOOLKIT_NAMES[key] ?? titleCase(namespace.replace(/[_-]+/g, " "));
    const action = rest
      .join(" ")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    return {
      label: action ? `Allow ${name} to ${action}?` : `Allow ${name}?`,
      logo: TOOLKIT_LOGOS[key],
      Icon: iconFor(`${flat} ${key}`),
    };
  }
  return {
    label: `Allow ${toolLabel(tool)}?`,
    Icon: iconFor(flat),
  };
}

export function PermissionCard({
  permission,
  onDecide,
}: {
  permission: RockbotPermissionView;
  onDecide: (decision: PermissionDecision) => Promise<void>;
}) {
  const [busy, setBusy] = useState<PermissionDecision | null>(null);
  const visual = permissionVisual(permission.tool);
  const decide = (decision: PermissionDecision) => {
    if (busy) return;
    setBusy(decision);
    void onDecide(decision).finally(() => setBusy(null));
  };
  return (
    <div
      role="group"
      aria-label="Approval needed"
      className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] bg-[var(--rocko-sidebar-deep)] p-2.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-[var(--rocko-sidebar)]">
          {visual.logo ? (
            <img
              src={visual.logo}
              alt=""
              aria-hidden
              className="size-[18px]"
            />
          ) : (
            <visual.Icon
              className="size-4 text-[var(--rocko-mid)]"
              strokeWidth={1.8}
            />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] leading-[1.4] text-[var(--rocko-muted)]">
            Rocko requested your approval
          </p>
          <p className="mt-0.5 break-words text-[12.5px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)] [overflow-wrap:anywhere]">
            {visual.label}
          </p>
        </div>
      </div>
      <div className="flex w-full shrink-0 items-center justify-end gap-1.5 sm:w-auto">
        <Button
          design="outline"
          size="xs"
          className="border-[var(--rocko-border)] bg-[var(--rocko-surface)] text-[var(--rocko-ink-soft)] hover:bg-[var(--rocko-hover-fill)] active:bg-[var(--rocko-hover)]"
          isLoading={busy === "deny"}
          disabled={busy !== null}
          onClick={() => decide("deny")}
        >
          Deny
        </Button>
        <Button
          design="primary"
          size="xs"
          className="bg-[var(--rocko-fg)] text-[var(--rocko-bg)] hover:bg-[var(--rocko-fg)] active:bg-[var(--rocko-fg)]"
          isLoading={busy === "allow_once"}
          disabled={busy !== null}
          onClick={() => decide("allow_once")}
        >
          Allow
        </Button>
      </div>
    </div>
  );
}
