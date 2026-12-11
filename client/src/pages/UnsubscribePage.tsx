import { useEffect, useState } from "react";
import { useSearchParams } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/button";
import type { WaitlistUnsubscribeResult } from "@shared/waitlist";

async function unsubscribe(token: string): Promise<WaitlistUnsubscribeResult> {
  const res = await fetch("/api/public/waitlists/unsubscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  const json = (await res.json().catch(() => null)) as
    | (WaitlistUnsubscribeResult & { message?: string })
    | null;
  if (!res.ok || !json) {
    throw new Error(json?.message ?? "This unsubscribe link is not valid.");
  }
  return json;
}

/**
 * Unsubscribe landing page, the target of the footer link in waitlist emails.
 * The mutation waits for an explicit click so mail scanners and link previews
 * cannot unsubscribe someone just by opening the URL.
 */
export default function UnsubscribePage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [result, setResult] = useState<WaitlistUnsubscribeResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => unsubscribe(token),
    onSuccess: (data) => {
      setError(null);
      setResult(data);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "This unsubscribe link is not valid.");
    },
  });

  useEffect(() => {
    document.title = "Rocko | Unsubscribe";
    return () => {
      document.title = "Rocko | Waitlists that grow";
    };
  }, []);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[460px]">
        {result ? (
          <div>
            <p className="inline-flex items-center gap-1.5 text-[13px] font-medium text-success">
              <Check size={15} strokeWidth={2.5} />
              Unsubscribed
            </p>

            <h1 className="mt-3 text-[24px] font-medium tracking-[-0.02em] text-foreground">
              You're off the list
            </h1>
            <p className="mt-2 max-w-[40ch] text-[14px] leading-relaxed text-fg-muted">
              {result.message}
              {result.brandName ? ` You won't hear from ${result.brandName} again.` : ""}
            </p>

            <div className="mt-7 border-t border-[hsl(var(--border))] pt-5">
              <p className="text-[13px] text-fg-muted">Changed your mind?</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-fg-muted">
                Visit the waitlist page again and sign up with the same email to rejoin.
              </p>
            </div>
          </div>
        ) : !token ? (
          <div className="text-center">
            <h1 className="text-[20px] font-medium tracking-[-0.01em] text-foreground">
              This link is not valid
            </h1>
            <p className="mt-2 text-[13.5px] leading-relaxed text-fg-muted">
              The unsubscribe link is missing or expired.
            </p>
          </div>
        ) : error ? (
          <div className="text-center">
            <h1 className="text-[20px] font-medium tracking-[-0.01em] text-foreground">
              We couldn't unsubscribe you
            </h1>
            <p className="mt-2 text-[13.5px] leading-relaxed text-fg-muted">{error}</p>
            <Button
              design="pill"
              size="sm"
              className="mt-5"
              isLoading={mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div>
            <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-fg-faint">
              Email preferences
            </p>
            <h1 className="mt-3 text-[24px] font-medium tracking-[-0.02em] text-foreground">
              Unsubscribe from this list?
            </h1>
            <p className="mt-2 max-w-[42ch] text-[14px] leading-relaxed text-fg-muted">
              We'll stop sending you waitlist updates for this list. You can rejoin later with the
              same email address if you change your mind.
            </p>
            <div className="mt-7 flex items-center gap-3">
              <Button
                design="pill"
                size="sm"
                isLoading={mutation.isPending}
                onClick={() => mutation.mutate()}
              >
                Unsubscribe
              </Button>
              <span className="inline-flex items-center gap-1.5 text-[12px] text-fg-muted">
                {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
