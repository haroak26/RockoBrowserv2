import { ChevronDown, Search } from "lucide-react";
import { FittedScreen } from "../Frame";

type Status = "approved" | "verified" | "not_verified" | "unsubscribed";

type Row = {
  name: string;
  email: string;
  initials: string;
  status: Status;
  referrals: number;
  joined: string;
  tint: string;
};

const ROWS: Row[] = [
  {
    name: "Maya Chen",
    email: "maya@example.com",
    initials: "MC",
    status: "approved",
    referrals: 12,
    joined: "Sep 24, 2026",
    tint: "bg-surface-hover text-fg-soft",
  },
  {
    name: "Sam Okafor",
    email: "sam@example.com",
    initials: "SO",
    status: "approved",
    referrals: 21,
    joined: "Sep 20, 2026",
    tint: "bg-success/10 text-success",
  },
  {
    name: "Priya Nair",
    email: "priya@example.com",
    initials: "PN",
    status: "verified",
    referrals: 5,
    joined: "Sep 26, 2026",
    tint: "bg-info/10 text-info",
  },
  {
    name: "Elena Rossi",
    email: "elena@example.com",
    initials: "ER",
    status: "not_verified",
    referrals: 0,
    joined: "Sep 28, 2026",
    tint: "bg-surface-hover text-fg-soft",
  },
  {
    name: "Theo Marsh",
    email: "theo@example.com",
    initials: "TM",
    status: "unsubscribed",
    referrals: 2,
    joined: "Sep 18, 2026",
    tint: "bg-info/10 text-info",
  },
];

function StatusPill({ status }: { status: Status }) {
  const meta: Record<Status, { label: string; chip: string; dot: string }> = {
    approved: { label: "Approved", chip: "bg-success/10 text-success", dot: "bg-success" },
    verified: { label: "Verified", chip: "bg-warning/12 text-warning", dot: "bg-warning" },
    not_verified: { label: "Not verified", chip: "bg-danger/10 text-danger", dot: "bg-danger" },
    unsubscribed: { label: "Unsubscribed", chip: "bg-surface-hover text-fg-muted", dot: "bg-fg-faint" },
  };
  const { label, chip, dot } = meta[status];

  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium leading-none ${chip}`}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

/** The real filter trigger: a grey pill with the value and a chevron. */
function DropdownTrigger({ value }: { value: string }) {
  return (
    <span className="inline-flex w-[190px] items-center justify-between gap-2 rounded-full bg-surface-hover px-2.5 py-1.5">
      <span className="min-w-0 truncate text-[12.5px] font-medium text-fg-soft">{value}</span>
      <ChevronDown size={13} className="shrink-0 text-fg-muted" />
    </span>
  );
}

/** A static, non-interactive view of the real members page. */
export default function SubscribersPreview() {
  return (
    <FittedScreen designWidth={1000}>
      <div className="h-full w-full overflow-hidden bg-page px-10 py-8">
        <div className="mx-auto max-w-[920px]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[15px] font-medium leading-tight text-foreground">Members</p>
              <p className="mt-0.5 text-[12px] font-[450] leading-snug text-fg-warm">
                Your member list, exportable whenever you like, with referral activity per
                person.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="inline-flex h-7 items-center rounded-full bg-surface-hover px-2.5 text-[12px] font-medium text-foreground">
                Import
              </span>
              <span className="inline-flex h-7 items-center rounded-full bg-surface-hover px-2.5 text-[12px] font-medium text-foreground">
                Export CSV
              </span>
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:w-[220px]">
              <Search
                size={13}
                strokeWidth={1.75}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-faint"
              />
              <span className="flex h-8 items-center rounded-[10px] border border-[hsl(var(--surface-hover))] bg-[hsl(var(--surface-hover))] px-2.5 py-1.5 pl-7 text-[13px] text-fg-faint">
                Search members
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <DropdownTrigger value="All" />
              <DropdownTrigger value="All waitlists" />
            </div>
          </div>

          <div className="mt-3.5 overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-[hsl(var(--card-divider))] bg-surface-hover/50">
                  <th className="px-3 py-2 text-left align-middle text-[11.5px] font-medium text-fg-muted">
                    Member
                  </th>
                  <th className="w-[90px] px-3 py-2 text-center align-middle text-[11.5px] font-medium text-fg-muted">
                    Referrals
                  </th>
                  <th className="w-[170px] px-3 py-2 text-left align-middle text-[11.5px] font-medium text-fg-muted">
                    Status
                  </th>
                  <th className="w-[110px] px-3 py-2 text-left align-middle text-[11.5px] font-medium text-fg-muted">
                    Joined
                  </th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr
                    key={row.email}
                    className="border-b border-[hsl(var(--card-divider))] last:border-b-0"
                  >
                    <td className="px-3 py-2 align-middle">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold ${row.tint}`}
                        >
                          {row.initials}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium leading-tight text-fg-strong">
                            {row.name}
                          </p>
                          <p className="mt-0.5 truncate text-[11.5px] leading-tight text-fg-warm">
                            {row.email} | Joined {row.joined}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-center align-middle">
                      <span
                        className={`text-[12px] tabular-nums ${
                          row.referrals > 0 ? "text-fg-strong" : "text-fg-faint"
                        }`}
                      >
                        {row.referrals > 0 ? row.referrals : "0"}
                      </span>
                    </td>
                    <td className="px-3 py-2 align-middle">
                      <StatusPill status={row.status} />
                    </td>
                    <td className="px-3 py-2 align-middle">
                      <span className="whitespace-nowrap text-[12px] tabular-nums text-fg-warm">
                        {row.joined}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="flex items-center justify-between border-t border-[hsl(var(--card-divider))] px-3 py-2">
              <span className="text-[11.5px] tabular-nums text-fg-muted">1–5 of 1,248</span>
              <span className="text-[11.5px] tabular-nums text-fg-muted">Page 1 of 208</span>
            </div>
          </div>
        </div>
      </div>
    </FittedScreen>
  );
}
