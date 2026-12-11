import { AuthLayout } from "./AuthLayout";

/**
 * Community member sign-in uses the same form chrome as the main Rocko auth
 * screens, without the split brand panel. The community owns the page context;
 * Rocko's wordmark stays above the form for consistency.
 */
export function MemberAuthShell({
  community,
  children,
}: {
  community?: {
    name: string;
    slug: string;
    logoUrl: string | null;
    accent: string;
  } | null;
  children: React.ReactNode;
}) {
  void community;
  return <AuthLayout showBrandPanel={false}>{children}</AuthLayout>;
}
