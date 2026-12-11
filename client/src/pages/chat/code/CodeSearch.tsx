import { useEffect, useMemo, useRef, useState } from "react";
import { FileCode2, LoaderCircle, Search, SearchX, X } from "lucide-react";
import type { CodeSearchHit } from "@shared/rocko-code/types";
import { TextInput } from "@/components/text-input";
import { MICRO_LABEL } from "@/components/rocko";
import { cn } from "@/lib/utils";
import { CodeFileModal } from "./CodeDiff";
import { loadCodeFile, searchCodeWorkspace } from "./code-api";

const EMPTY_HITS: CodeSearchHit[] = [];
const SUGGESTIONS = ["routes", "schema", "fetch(", "TODO"];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlight({ text, query }: { text: string; query: string }) {
  const clean = query.trim();
  if (!clean) return <>{text}</>;
  const parts = text.split(new RegExp(`(${escapeRegExp(clean)})`, "ig"));
  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === clean.toLowerCase() ? (
          <mark
            key={`${index}-${part}`}
            className="rounded-[3px] bg-[var(--rocko-warning-tint)] px-0.5 text-[var(--rocko-fg)]"
          >
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function CodeSearch({ workspaceId }: { workspaceId: string }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CodeSearchHit[]>(EMPTY_HITS);
  const [searched, setSearched] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ path: string; content: string; loading: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);

  useEffect(() => {
    const value = query.trim();
    if (value.length < 2) {
      sequence.current += 1;
      setResults(EMPTY_HITS);
      setSearched("");
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    const request = sequence.current + 1;
    sequence.current = request;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const payload = await searchCodeWorkspace(workspaceId, value);
          if (cancelled || sequence.current !== request) return;
          setResults(payload.results);
          setSearched(value);
          setError(null);
        } catch (searchError) {
          if (cancelled || sequence.current !== request) return;
          setResults(EMPTY_HITS);
          setSearched(value);
          setError(searchError instanceof Error ? searchError.message : "Search failed.");
        } finally {
          if (!cancelled && sequence.current === request) setLoading(false);
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [workspaceId, query]);

  const groups = useMemo(() => {
    const map = new Map<string, CodeSearchHit[]>();
    for (const hit of results) {
      const list = map.get(hit.path) ?? [];
      list.push(hit);
      map.set(hit.path, list);
    }
    return [...map.entries()];
  }, [results]);

  const openHit = async (hit: CodeSearchHit) => {
    setPreview({ path: hit.path, content: "", loading: true });
    try {
      const payload = await loadCodeFile(workspaceId, hit.path);
      setPreview({ path: hit.path, content: payload.content, loading: false });
    } catch {
      setPreview({ path: hit.path, content: "Could not read this file.", loading: false });
    }
  };

  const hasQuery = query.trim().length >= 2;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-[var(--rocko-hairline)] px-3 py-2.5 sm:px-4">
        <div className="relative">
          <TextInput
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
            }}
            placeholder="Search the repository"
            aria-label="Search the repository"
            autoFocus
            className="h-11 w-full rounded-[10px] [&_input]:pl-8 [&_input]:pr-8 [&_input]:text-[13.5px]"
          />
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[var(--rocko-faint)]"
            strokeWidth={1.8}
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-[6px] text-[var(--rocko-faint)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_6%,transparent)] hover:text-[var(--rocko-fg)]"
            >
              <X className="size-3.5" strokeWidth={2} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {error ? (
          <div className="p-3 sm:p-4">
            <p className="rounded-[10px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
              {error}
            </p>
          </div>
        ) : !hasQuery ? (
          <div className="flex min-h-full flex-col items-center justify-center px-6 py-10 text-center">
            <span className="grid size-12 place-items-center rounded-[14px] bg-[var(--rocko-fill)] text-[var(--rocko-mid)]">
              <Search className="size-5" strokeWidth={1.8} />
            </span>
            <h3 className="mt-4 text-[14px] font-medium leading-tight text-[var(--rocko-fg)]">
              Search the workspace
            </h3>
            <p className="mt-1.5 max-w-[330px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Find a component, route, schema field or any string across the
              repository.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-1.5">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => {
                    setQuery(suggestion);
                    inputRef.current?.focus();
                  }}
                  className="rounded-full border border-[var(--rocko-line-strong)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--rocko-mid)] transition-colors hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)]"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : loading && results.length === 0 ? (
          <div className="px-4 py-4">
            <p className="flex items-center gap-2 text-[12px] text-[var(--rocko-muted)]">
              <LoaderCircle className="size-3.5 animate-spin" strokeWidth={2} />
              Searching the workspace…
            </p>
            <div className="mt-3 space-y-2.5">
              <span className="block h-3 w-2/3 animate-pulse rounded-full bg-[var(--rocko-fill)]" />
              <span className="block h-3 w-1/2 animate-pulse rounded-full bg-[var(--rocko-fill)]" />
              <span className="block h-3 w-3/5 animate-pulse rounded-full bg-[var(--rocko-fill)]" />
            </div>
          </div>
        ) : searched && results.length === 0 ? (
          <div className="flex min-h-full flex-col items-center justify-center px-6 py-10 text-center">
            <span className="grid size-12 place-items-center rounded-[14px] bg-[var(--rocko-fill)] text-[var(--rocko-mid)]">
              <SearchX className="size-5" strokeWidth={1.8} />
            </span>
            <h3 className="mt-4 text-[14px] font-medium leading-tight text-[var(--rocko-fg)]">
              No matches for “{searched}”
            </h3>
            <p className="mt-1.5 max-w-[300px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Try a shorter term or search for a different symbol.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="mt-4 text-[11.5px] font-medium text-[var(--rocko-mid)] transition-colors hover:text-[var(--rocko-fg)]"
            >
              Clear search
            </button>
          </div>
        ) : (
          <div className="px-3 py-3 sm:px-4">
            <div className="flex items-center justify-between gap-2 px-1 pb-2">
              <span className={MICRO_LABEL}>
                {loading ? "Searching" : `${results.length} ${results.length === 1 ? "match" : "matches"}`}
              </span>
              <span className="text-[10.5px] leading-none text-[var(--rocko-faint)]">
                {groups.length} {groups.length === 1 ? "file" : "files"}
              </span>
            </div>
            <div className="divide-y divide-[var(--rocko-hairline)]">
              {groups.map(([path, hits]) => {
                const parts = path.split("/");
                const filename = parts.pop() ?? path;
                const dir = parts.join("/");
                return (
                  <section key={path} className="min-w-0 py-2 first:pt-0 last:pb-0">
                    <div className="flex min-w-0 items-center gap-1.5 px-1.5 pb-1">
                      <FileCode2
                        aria-hidden
                        className="size-3.5 shrink-0 text-[var(--rocko-faint)]"
                        strokeWidth={1.8}
                      />
                      <span className="min-w-0 flex-1 truncate text-[11.5px] leading-[1.5]">
                        <span className="font-medium text-[var(--rocko-ink-soft)]">
                          {filename}
                        </span>
                        {dir ? (
                          <span className="text-[10.5px] text-[var(--rocko-faint)]">
                            {" "}· {dir}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-[10px] tabular-nums leading-none text-[var(--rocko-faint)]">
                        {hits.length}
                      </span>
                    </div>
                    <div>
                      {hits.map((hit) => (
                        <button
                          key={`${hit.path}:${hit.line}:${hit.text.slice(0, 12)}`}
                          type="button"
                          onClick={() => void openHit(hit)}
                          className="group flex w-full min-w-0 items-start gap-2 rounded-[7px] px-1.5 py-1 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
                        >
                          <span className="mt-[1px] w-9 shrink-0 text-right font-mono text-[12px] tabular-nums leading-[1.6] text-[var(--rocko-mid-soft)]">
                            {hit.line}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-mono text-[12px] leading-[1.6] text-[var(--rocko-mid)] group-hover:text-[var(--rocko-fg)]">
                            <Highlight text={hit.text} query={searched} />
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <CodeFileModal
        open={Boolean(preview)}
        title={preview?.path ?? ""}
        content={preview?.content ?? ""}
        loading={Boolean(preview?.loading)}
        onClose={() => setPreview(null)}
      />
    </div>
  );
}
