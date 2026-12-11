import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus, Search, Users, X } from "lucide-react";
import { TextInput } from "@/components/text-input";
import {
  OpenDropdown,
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { cn } from "@/lib/utils";
import {
  broadcastAudienceLabel,
  type AudiencePerson,
  type BroadcastAudience,
} from "./types";

type SubscriberRow = {
  id: string;
  email: string;
  name: string | null;
};

type SubscribersResponse = {
  rows: SubscriberRow[];
  counts: { confirmed: number; pending: number; unsubscribed: number };
};

type AudienceKind = BroadcastAudience["kind"];

function useDebouncedValue<T>(value: T, delay = 280): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function useBroadcastAudienceCount(projectId: string | null | undefined) {
  return useQuery({
    queryKey: ["broadcast-audience-count", projectId],
    enabled: Boolean(projectId),
    staleTime: 60_000,
    queryFn: async (): Promise<number> => {
      const res = await fetch(
        `/api/subscribers?projectId=${encodeURIComponent(projectId ?? "")}&status=confirmed&limit=1`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error("Failed to load audience");
      const data = (await res.json()) as SubscribersResponse;
      return data.counts?.confirmed ?? 0;
    },
  });
}

function useMemberSearch(projectId: string | null | undefined, query: string, enabled: boolean) {
  const debounced = useDebouncedValue(query.trim());
  return useQuery({
    queryKey: ["broadcast-members", projectId, debounced],
    enabled: Boolean(projectId) && enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<SubscriberRow[]> => {
      const params = new URLSearchParams();
      if (projectId) params.set("projectId", projectId);
      params.set("status", "confirmed");
      params.set("limit", debounced ? "8" : "6");
      params.set("sort", "newest");
      if (debounced) params.set("q", debounced);
      const res = await fetch(`/api/subscribers?${params.toString()}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to search members");
      const data = (await res.json()) as SubscribersResponse;
      return data.rows ?? [];
    },
  });
}

function personLabel(person: Pick<AudiencePerson, "name" | "email">): string {
  return person.name?.trim() || person.email;
}

function personInitials(person: Pick<AudiencePerson, "name" | "email">): string {
  const source = personLabel(person);
  const parts = source.split(/[\s._@-]+/).filter(Boolean);
  const initials = parts.length >= 2 ? `${parts[0][0]}${parts[1][0]}` : source.slice(0, 2);
  return initials.toUpperCase() || "?";
}

export function AudiencePicker({
  audience,
  onChange,
  projectId,
  allCount,
  disabled = false,
}: {
  audience: BroadcastAudience;
  onChange: (audience: BroadcastAudience) => void;
  projectId: string | null | undefined;
  allCount: number | null | undefined;
  disabled?: boolean;
}) {
  const kind = audience.kind;
  const [memberQuery, setMemberQuery] = useState("");
  const [audienceMenuOpen, setAudienceMenuOpen] = useState(false);
  const membersQuery = useMemberSearch(projectId, memberQuery, kind === "people");
  const selectedPeople = useMemo(
    () => (audience.kind === "people" ? audience.people : []),
    [audience],
  );

  const setKind = (next: AudienceKind) => {
    if (next === kind) return;
    if (next === "all") onChange({ kind: "all" });
    if (next === "people") onChange({ kind: "people", people: selectedPeople });
  };

  const togglePerson = (person: SubscriberRow) => {
    if (audience.kind !== "people") return;
    const exists = audience.people.some((item) => item.id === person.id);
    onChange({
      kind: "people",
      people: exists
        ? audience.people.filter((item) => item.id !== person.id)
        : [
            ...audience.people,
            { id: person.id, name: person.name, email: person.email },
          ],
    });
  };

  const selectedCount = audience.kind === "all" ? allCount ?? 0 : selectedPeople.length;
  const selectedDetail =
    audience.kind === "all"
      ? allCount == null
        ? "Loading verified members…"
        : `${selectedCount.toLocaleString()} verified members`
      : selectedPeople.length > 0
        ? "Selected for this broadcast"
        : "Search by name or email";

  return (
    <div className={cn("space-y-3", disabled && "pointer-events-none opacity-60")}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[12.5px] font-medium leading-tight text-fg-strong">
            {broadcastAudienceLabel(audience)}
          </p>
          <p className="mt-0.5 truncate text-[11.5px] leading-tight text-fg-warm">
            {selectedDetail}
          </p>
        </div>
        <div className="relative shrink-0">
          <OpenDropdown
            open={audienceMenuOpen}
            onClick={() => setAudienceMenuOpen((open) => !open)}
            value="Change"
            aria-label="Change audience"
            className="w-auto px-3"
          />
          {audienceMenuOpen && (
            <>
              <OpenDropdownBackdrop onClick={() => setAudienceMenuOpen(false)} />
              <OpenDropdownMenu align="right" className="min-w-[180px]">
                {(
                  [
                    { value: "all", label: "Everyone" },
                    { value: "people", label: "People" },
                  ] as { value: AudienceKind; label: string }[]
                ).map((option) => (
                  <OpenDropdownItem
                    key={option.value}
                    selected={kind === option.value}
                    onClick={() => {
                      setKind(option.value);
                      setAudienceMenuOpen(false);
                    }}
                  >
                    {option.label}
                  </OpenDropdownItem>
                ))}
              </OpenDropdownMenu>
            </>
          )}
        </div>
      </div>

      {audience.kind === "all" && (
        <p className="text-[11.5px] leading-[1.5] text-fg-faint">
          Every verified member across your waitlists and community gets this broadcast.
        </p>
      )}

      {audience.kind === "people" && (
        <div className="space-y-2">
          {selectedPeople.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selectedPeople.map((person) => (
                <span
                  key={person.id}
                  className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-surface-hover pl-1 pr-2 text-[12px] font-medium text-fg-strong"
                >
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-foreground text-[8px] font-semibold text-background">
                    {personInitials(person)}
                  </span>
                  <span className="max-w-[180px] truncate">{personLabel(person)}</span>
                  <button
                    type="button"
                    onClick={() => togglePerson({ ...person, name: person.name })}
                    aria-label={`Remove ${personLabel(person)}`}
                    className="text-fg-faint transition-colors hover:text-foreground"
                  >
                    <X size={11} strokeWidth={2.5} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="relative">
            <Search
              size={13}
              strokeWidth={1.85}
              className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-fg-faint"
            />
            <TextInput
              value={memberQuery}
              onChange={(event) => setMemberQuery(event.target.value)}
              size="sm"
              placeholder="Search members by name or email"
              className="pl-7"
              aria-label="Search members"
            />
          </div>

          {membersQuery.isLoading ? (
            <p className="px-1 py-2 text-[12px] text-fg-faint">Searching…</p>
          ) : (membersQuery.data ?? []).length === 0 ? (
            <p className="px-1 py-2 text-[12px] text-fg-faint">
              {memberQuery.trim() ? "No verified members match that search." : "No verified members yet."}
            </p>
          ) : (
            <div className="max-h-[210px] space-y-0.5 overflow-y-auto">
              {(membersQuery.data ?? []).map((person) => {
                const selected = selectedPeople.some((item) => item.id === person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => togglePerson(person)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left transition-colors",
                      selected ? "bg-surface-hover" : "hover:bg-surface-hover/60",
                    )}
                  >
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-hover text-[9px] font-semibold text-fg-soft">
                      {personInitials(person)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium leading-tight text-fg-strong">
                        {personLabel(person)}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] leading-tight text-fg-warm">
                        {person.email}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "grid h-5 w-5 shrink-0 place-items-center rounded-full border",
                        selected
                          ? "border-foreground bg-foreground text-background"
                          : "border-[hsl(var(--border-strong))] text-fg-muted",
                      )}
                    >
                      {selected ? <Check size={11} strokeWidth={2.75} /> : <Plus size={11} strokeWidth={2.5} />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <p className="flex items-center gap-1.5 text-[11.5px] leading-snug text-fg-faint">
            <Users size={11} strokeWidth={2} />
            {selectedPeople.length > 0
              ? `${selectedPeople.length} selected for this broadcast.`
              : "Add specific people one at a time."}
          </p>
        </div>
      )}
    </div>
  );
}
