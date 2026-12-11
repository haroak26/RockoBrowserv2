import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Link2, Loader2 } from "lucide-react";
import { waitlistConfirmationCopy, type WaitlistConfirmResult } from "@shared/waitlist";
import { rewardProgressLabel, rewardUnlocked } from "@shared/rewards";
import {
  workspaceSiteCommunityUrl,
  workspaceSiteWaitlistConfirmedUrl,
} from "@shared/public-urls";
import { isLocalhost } from "@shared/host";
import { isAppHost } from "@/lib/custom-domains-api";

async function confirmWaitlist(
  workspaceSlug: string,
  slug: string,
  token: string,
): Promise<WaitlistConfirmResult> {
  const res = await fetch(
    `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/waitlists/${encodeURIComponent(slug)}/confirm`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    },
  );
  const json = (await res.json().catch(() => null)) as
    | (WaitlistConfirmResult & { message?: string })
    | null;
  if (!res.ok || !json) {
    throw new Error(json?.message ?? "This confirmation link is not valid.");
  }
  return json;
}

/**
 * Confirmation landing page, the target of the "Confirm my spot" email link.
 * Confirms the token, then shows the saved position, referral link and the
 * community outcome (instant access or under review).
 */
export default function WaitlistConfirmedPage({
  workspaceSlug: workspaceSlugProp,
}: {
  workspaceSlug?: string;
} = {}) {
  const params = useParams<{ workspaceSlug?: string; slug: string }>();
  const slug = params.slug ?? "";
  const workspaceSlug = workspaceSlugProp ?? params.workspaceSlug ?? "";
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const onAppHost =
    typeof window !== "undefined" &&
    isAppHost(window.location.hostname) &&
    !isLocalhost(window.location.hostname);
  const redirectingToSite = Boolean(workspaceSlug && slug && onAppHost);

  const { data, error, isLoading } = useQuery({
    queryKey: ["waitlist-confirm", workspaceSlug, slug, token],
    queryFn: () => confirmWaitlist(workspaceSlug, slug, token),
    enabled: Boolean(workspaceSlug && slug && token) && !redirectingToSite,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });

  // The workspace site is canonical for public confirmation links.
  useEffect(() => {
    if (!redirectingToSite) return;
    window.location.replace(
      `${workspaceSiteWaitlistConfirmedUrl(workspaceSlug, slug)}${window.location.search}`,
    );
  }, [redirectingToSite, workspaceSlug, slug]);

  useEffect(() => {
    document.title = data
      ? `Rocko | ${waitlistConfirmationCopy(data).title}`
      : "Rocko | You're on the list";
    return () => {
      document.title = "Rocko | Waitlists that grow";
    };
  }, [data]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[460px]">
        {!token ? (
          <InvalidLink message="This confirmation link is missing its token." />
        ) : isLoading ? (
          <div className="flex justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-fg-muted" />
          </div>
        ) : error || !data ? (
          <InvalidLink message={error instanceof Error ? error.message : "This link is not valid."} />
        ) : (
          <ConfirmedView result={data} />
        )}
      </div>
    </div>
  );
}

function InvalidLink({ message }: { message: string }) {
  return (
    <div className="text-center">
      <h1 className="text-[20px] font-medium tracking-[-0.01em] text-foreground">
        This link is not valid
      </h1>
      <p className="mt-2 text-[13.5px] leading-relaxed text-fg-muted">{message}</p>
      <p className="mt-4 text-[12.5px] leading-relaxed text-fg-faint">
        Confirmation links and codes expire. You can sign up again from the waitlist page to
        get a fresh one.
      </p>
    </div>
  );
}

function ConfirmedView({ result }: { result: WaitlistConfirmResult }) {
  const community = result.community;
  const pendingAtLaunch = community?.status === "pending" && community.approval === "on_launch";
  const copy = waitlistConfirmationCopy(result);
  // Cached confirm payloads can predate the rewards fields; default defensively.
  const referrals = result.rewards?.referralCount ?? 0;

  return (
    <div>
      <p className="inline-flex items-center gap-2 text-[12.5px] font-medium text-fg-muted">
        <span className="grid h-5 w-5 place-items-center rounded-full bg-surface-hover">
          <Check size={12} strokeWidth={2.5} />
        </span>
        Email verified
      </p>

      <h1 className="mt-4 text-[26px] font-medium leading-[1.2] tracking-[-0.02em] text-foreground">
        {copy.title}
      </h1>
      <p className="mt-2.5 max-w-[42ch] text-[14px] leading-[1.65] text-fg-muted">
        {copy.body}
      </p>

      {community ? (
        <div className="mt-7 rounded-[12px] border border-border bg-surface-subtle/50 px-4 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-foreground">
                {community.status === "approved"
                  ? "Your membership"
                  : pendingAtLaunch
                    ? "Your spot"
                    : "Your application"}
              </p>
              <p className="mt-1 text-[12.5px] leading-[1.6] text-fg-muted">
                {community.status === "approved"
                  ? `You can open ${community.name} now. Your sign-in details and referral link are in your welcome email.`
                  : pendingAtLaunch
                    ? `${community.name} opens access at launch. Your spot is saved, and we'll email your sign-in details when the doors open.`
                    : `${community.name} reviews each request by hand. We'll email you as soon as there's a decision.`}
              </p>
            </div>
            <span
              className={
                community.status === "approved"
                  ? "shrink-0 rounded-full bg-success/10 px-2 py-1 text-[11px] font-medium leading-none text-success"
                  : "shrink-0 rounded-full bg-warning/12 px-2 py-1 text-[11px] font-medium leading-none text-warning"
              }
            >
              {community.status === "approved"
                ? "Approved"
                : pendingAtLaunch
                  ? "Waiting for launch"
                  : "Under review"}
            </span>
          </div>
          <a
            href={workspaceSiteCommunityUrl(community.workspaceSlug, community.slug)}
            className={
              community.status === "approved"
                ? "mt-3.5 inline-flex h-8 items-center rounded-full bg-primary px-3.5 text-[12.5px] font-medium text-primary-foreground no-underline transition-colors hover:bg-primary/90"
                : "mt-3.5 inline-flex h-8 items-center rounded-full border border-[hsl(var(--border))] px-3.5 text-[12.5px] font-medium text-foreground no-underline transition-colors hover:bg-surface-hover"
            }
          >
            {community.status === "approved" ? "Open community" : "Browse community"}
          </a>
        </div>
      ) : null}

      {result.referralUrl && (
        <section className="mt-6 border-t border-[hsl(var(--border))] pt-5">
          <p className="text-[13px] text-fg-muted">Your referral link</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-fg-muted">
            Every friend who confirms moves you five spots up.
          </p>
          <ReferralCopy url={result.referralUrl} />
        </section>
      )}

      {result.rewards && result.rewards.rewards.length > 0 && (
        <section className="mt-6 border-t border-[hsl(var(--border))] pt-5">
          <p className="text-[13px] text-fg-muted">Referral rewards</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-fg-muted">
            You&apos;ve brought {referrals} confirmed referral
            {referrals === 1 ? "" : "s"} so far.
          </p>
          <ul className="mt-3 space-y-2.5">
            {result.rewards.rewards.map((reward) => {
              const unlocked = rewardUnlocked(reward, referrals);
              return (
                <li key={reward.id} className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p
                      className={
                        unlocked
                          ? "text-[13px] font-medium text-foreground"
                          : "text-[13px] text-fg-muted"
                      }
                    >
                      {reward.title}
                    </p>
                    {reward.description && (
                      <p className="mt-0.5 text-[12px] leading-snug text-fg-faint">
                        {reward.description}
                      </p>
                    )}
                    {reward.type === "position-boost" && reward.boost > 0 && (
                      <p className="mt-0.5 text-[12px] leading-snug text-fg-faint">
                        Moves you up {reward.boost} place{reward.boost === 1 ? "" : "s"} on the
                        waitlist.
                      </p>
                    )}
                    {unlocked && reward.code && <CodeChip code={reward.code} />}
                    {unlocked && reward.url && (
                      <a
                        href={reward.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1.5 inline-block text-[12px] font-medium text-foreground underline underline-offset-2"
                      >
                        Redeem reward
                      </a>
                    )}
                  </div>
                  <span
                    className={
                      unlocked
                        ? "shrink-0 whitespace-nowrap text-[11.5px] font-semibold text-success"
                        : "shrink-0 whitespace-nowrap text-[11.5px] text-fg-faint"
                    }
                  >
                    {unlocked ? "Unlocked" : rewardProgressLabel(referrals, reward.referrals)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function CodeChip({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <span className="mt-2 inline-flex items-stretch overflow-hidden rounded-[8px] border border-[hsl(var(--border))]">
      <span className="px-2.5 py-1 font-mono text-[12px] tracking-[0.02em] text-foreground">
        {code}
      </span>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy reward code"}
        className="inline-flex items-center gap-1 border-l border-[hsl(var(--border))] px-2 text-[11.5px] font-medium text-fg-muted transition-colors hover:bg-surface-hover"
      >
        {copied ? <Check size={12} strokeWidth={2.6} /> : <Copy size={12} strokeWidth={2} />}
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

function ReferralCopy({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="mt-2.5 flex items-stretch overflow-hidden rounded-[10px] border border-[hsl(var(--border))] bg-background">
      <span className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2">
        <Link2 size={14} strokeWidth={2} className="shrink-0 text-fg-faint" />
        <span className="min-w-0 truncate font-mono text-[12px] text-fg-muted">{url}</span>
      </span>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy referral link"}
        className="inline-flex shrink-0 items-center gap-1.5 border-l border-[hsl(var(--border))] px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-surface-hover"
      >
        {copied ? <Check size={13} strokeWidth={2.6} /> : <Copy size={13} strokeWidth={2} />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
