import { useMemo } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CommunityPage } from "@/components/community/CommunityPage";
import { MOCK_COMMUNITY_SLUG, mockCommunityConfig } from "@/lib/community-mock";
import { FittedScreen } from "../Frame";

/**
 * The real community page, seeded with the same demo data its own template
 * preview uses. A local query client answers the member-session query so the
 * marketing page never hits the network.
 */
export default function CommunityPreview() {
  const client = useMemo(() => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: Infinity,
          gcTime: Infinity,
          retry: false,
          refetchOnMount: false,
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
        },
      },
    });
    queryClient.setQueryData(["community-member", MOCK_COMMUNITY_SLUG], null);
    queryClient.setQueryData(["community-access", MOCK_COMMUNITY_SLUG], {
      signedIn: false,
      member: false,
      canView: false,
      canWrite: false,
      role: null,
      communityId: MOCK_COMMUNITY_SLUG,
    });
    return queryClient;
  }, []);

  return (
    <FittedScreen designWidth={1120}>
      <div className="h-full w-full overflow-hidden bg-background">
        <QueryClientProvider client={client}>
          <CommunityPage
            config={mockCommunityConfig()}
            slug={MOCK_COMMUNITY_SLUG}
            demo
            preview
          />
        </QueryClientProvider>
      </div>
    </FittedScreen>
  );
}
