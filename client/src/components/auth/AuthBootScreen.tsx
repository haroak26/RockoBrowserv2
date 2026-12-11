import { AuthBrandPanel } from "@/components/auth/AuthBrandPanel";
import { LoginLoadingIndicator } from "@/components/LoginLoadingScreen";

/**
 * Full-screen loading state for the split auth flow (sign-in/verification →
 * onboarding). It uses the same shell as the onboarding form, so when the
 * data resolves only the form column changes. The static boot splash in
 * client/index.html paints this exact layout before the bundle boots.
 */
export function AuthBootScreen() {
  return (
    <div className="min-h-[100dvh] flex flex-col lg:flex-row bg-background lds-auth-page">
      <AuthBrandPanel className="hidden lg:flex lg:order-2" />

      <main className="flex-1 flex flex-col items-center justify-center px-6 py-12 lg:order-1">
        <LoginLoadingIndicator />
      </main>
    </div>
  );
}
