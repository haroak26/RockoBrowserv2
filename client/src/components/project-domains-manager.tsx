import { useQuery } from "@tanstack/react-query";
import { workspaceSiteOrigin } from "@shared/public-urls";
import { useProject } from "@/contexts/project-context";
import { CustomDomainManager, DomainsUpgradeNotice } from "@/components/custom-domain-manager";
import { ListSkeleton } from "@/components/ds";
import { fetchDomains, type DomainsResponse } from "@/lib/custom-domains-api";
import {
  useMyCommunity,
  useProjectWaitlists,
} from "@/components/project/project-settings-sections";

function SiteAddressCard({ siteUrl }: { siteUrl: string | null }) {
  if (!siteUrl) return null;
  return (
    <section>
      <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
        Rocko Address
      </h2>
      <div className="mt-1.5 border-y border-[hsl(var(--card-divider))] py-4">
        <a
          href={siteUrl}
          target="_blank"
          rel="noreferrer"
          className="block break-all font-mono text-[12px] text-fg-muted no-underline transition-colors hover:text-foreground"
        >
          {siteUrl.replace(/^https?:\/\//, "")}
        </a>
        <p className="mt-1.5 text-[11.5px] leading-relaxed text-fg-warm">
          Included on every plan. Your community and waitlists are served here automatically.
        </p>
      </div>
    </section>
  );
}

/**
 * Project-level domain management: every waitlist domain, the community
 * domain, and a workspace domain reserved before a page exists, all in one
 * place, so owners don't have to open each editor to connect one.
 */
export function ProjectDomainsManager({ projectId }: { projectId: string }) {
  const { activeProject } = useProject();
  const siteUrl = activeProject?.slug ? workspaceSiteOrigin(activeProject.slug) : null;
  const waitlistsQuery = useProjectWaitlists(projectId);
  const communityQuery = useMyCommunity(projectId);
  /* Same query key as the managers below, so this read is served from cache. */
  const domainsQuery = useQuery({
    queryKey: ["custom-domains", projectId],
    queryFn: () => fetchDomains(projectId),
    enabled: !!projectId,
    retry: 1,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnMount: "always",
  });

  const waitlists = waitlistsQuery.data ?? [];
  const hasCommunity = !!communityQuery.data;
  const collectStage = activeProject?.stage === "collect";
  const showCommunityDomain = hasCommunity || collectStage;
  /* Collect leans on the waitlist, but the page (and its domain) can be
     reserved before the first waitlist exists. The community is created with
     every workspace, so without this the reservation section never appeared. */
  const reserveWaitlistDomain = collectStage && waitlists.length === 0;
  const domainsData = domainsQuery.data;
  const projectDomains =
    domainsData?.domains.filter((domain) => domain.targetType === "project") ?? [];

  if (waitlistsQuery.isLoading || communityQuery.isLoading) {
    return (
      <div className="space-y-8">
        <SiteAddressCard siteUrl={siteUrl} />
        <ListSkeleton rows={3} />
      </div>
    );
  }

  const targets: {
    type: "waitlist" | "community";
    targetId?: string;
    name?: string;
  }[] = [
    ...waitlists.map((waitlist) => ({
      type: "waitlist" as const,
      targetId: waitlist.id,
      name: waitlist.name,
    })),
    ...(showCommunityDomain ? [{ type: "community" as const }] : []),
  ];

  /* One upgrade notice covers both the waitlist and community allowances.
     Existing domains stay visible if a workspace downgrades. */
  const noDomainAllowance =
    domainsData !== undefined &&
    domainsData.limits.waitlist !== "unlimited" &&
    domainsData.limits.community !== "unlimited" &&
    domainsData.limits.waitlist <= 0 &&
    domainsData.limits.community <= 0;
  const showUpgrade = noDomainAllowance && targets.length > 0;
  const showManagers = !showUpgrade || (domainsData?.domains.length ?? 0) > 0;

  return (
    <div className="space-y-8">
      <SiteAddressCard siteUrl={siteUrl} />
      {showUpgrade && <DomainsUpgradeNotice />}
      {showManagers && (
        <>
          {waitlists.map((waitlist) => (
            <CustomDomainManager
              key={waitlist.id}
              projectId={projectId}
              targetType="waitlist"
              targetId={waitlist.id}
              title={waitlists.length > 1 ? `Waitlist domain · ${waitlist.name}` : "Waitlist domain"}
              suppressUpgrade={showUpgrade}
            />
          ))}
          {showCommunityDomain && (
            <CustomDomainManager
              projectId={projectId}
              targetType="community"
              title="Community domain"
              suppressUpgrade={showUpgrade}
            />
          )}
          {(targets.length === 0 || projectDomains.length > 0 || reserveWaitlistDomain) && (
            <CustomDomainManager
              projectId={projectId}
              targetType="project"
              title={
                reserveWaitlistDomain
                  ? "Waitlist domain"
                  : targets.length === 0
                    ? "Domain"
                    : "Unlinked domain"
              }
              hostnamePreset={reserveWaitlistDomain ? "waitlist" : undefined}
              suppressUpgrade={showUpgrade}
            />
          )}
        </>
      )}
    </div>
  );
}
