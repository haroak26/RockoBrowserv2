import { useCallback, useRef, useState } from "react";

export type ProjectAutofillResult = {
  domain: string;
  name: string | null;
  tagline: string | null;
  description: string | null;
  brandColor: string;
  logoUrl: string | null;
};

export type AutofillStatus = "idle" | "loading" | "success" | "error";

/**
 * Mirrors the server's projectDomainSchema so an optional website field never
 * blocks project creation with an invalid value.
 */
export function normalizeDomainInput(value: string): string | null {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  return /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(normalized)
    ? normalized
    : null;
}

/**
 * Asks the server to read a product website and return the details Arc fills
 * into the workspace form. Only the latest request may update state, so
 * quickly re-fetching never applies an older response.
 */
export function useProjectAutofill() {
  const [status, setStatus] = useState<AutofillStatus>("idle");
  const [result, setResult] = useState<ProjectAutofillResult | null>(null);
  const [error, setError] = useState("");
  const requestRef = useRef(0);

  const inspect = useCallback(async (url: string): Promise<ProjectAutofillResult | null> => {
    const id = ++requestRef.current;
    setStatus("loading");
    setError("");

    const request = () =>
      fetch("/api/projects/autofill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ url }),
      });

    try {
      let res = await request();
      let json = await res.json().catch(() => ({}));

      // Remote sites occasionally fail the first read (cold DNS or a transient
      // upstream error) and succeed immediately on retry. Absorb that here so
      // the user never sees a false "couldn't fetch" state.
      if (!res.ok && (res.status === 422 || res.status >= 500)) {
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        if (id !== requestRef.current) return null;
        res = await request();
        json = await res.json().catch(() => ({}));
      }

      if (id !== requestRef.current) return null;
      if (!res.ok) throw new Error(json.message ?? "Arc Autofill couldn't read that website");
      const next = json as ProjectAutofillResult;
      setResult(next);
      setStatus("success");
      return next;
    } catch (err) {
      if (id !== requestRef.current) return null;
      setError(err instanceof Error ? err.message : "Arc Autofill couldn't read that website");
      setStatus("error");
      return null;
    }
  }, []);

  const reset = useCallback(() => {
    requestRef.current += 1;
    setStatus("idle");
    setResult(null);
    setError("");
  }, []);

  return { status, result, error, inspect, reset, isLoading: status === "loading" };
}
