import { useQuery } from "@tanstack/react-query";

type PublicConfig = {
  publicUrl?: string;
  trackerBaseUrl?: string;
  /** Global auth switch controlled by the server's ALLOW_AUTH env var. */
  authEnabled?: boolean;
  /** Optional public note (AUTH_ACCESS_REASON) shown on /auth/unavailable. */
  authAccessReason?: string | null;
  /** True when GOOGLE_CLIENT_ID/SECRET are configured on the server. */
  googleEnabled?: boolean;
};

async function fetchPublicConfig(): Promise<PublicConfig> {
  const res = await fetch("/api/config");
  if (!res.ok) throw new Error("Failed to fetch config");
  return (await res.json()) as PublicConfig;
}

/**
 * Reads the server's public config. Defaults to enabled while loading (or if
 * the config endpoint is unreachable) so normal auth flows never flash the
 * unavailable screen.
 */
export function usePublicAuthConfig(): {
  authEnabled: boolean;
  authAccessReason: string | null;
  googleEnabled: boolean;
} {
  const { data } = useQuery<PublicConfig>({
    queryKey: ["/api/config"],
    queryFn: fetchPublicConfig,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  return {
    authEnabled: data?.authEnabled ?? true,
    authAccessReason: data?.authAccessReason ?? null,
    // Defaults to hidden: never render a button that cannot work.
    googleEnabled: data?.googleEnabled ?? false,
  };
}

/** Sign-in/sign-up CTAs always point at the app's own auth pages. */
export function useAuthLinks(): { loginHref: string; signupHref: string } {
  return { loginHref: "/auth/login", signupHref: "/auth/signup" };
}

export function useAuthEnabled(): boolean {
  return usePublicAuthConfig().authEnabled;
}
