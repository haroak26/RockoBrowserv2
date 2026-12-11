import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, WifiOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { AuthBrandPanel } from "@/components/auth/AuthBrandPanel";
import { appUrl } from "@/lib/auth-hosts";
import { RockoLogoMark } from "@/components/RockoLogo";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";

type Props = {
  currentStep: number;
  stepTitles: string[];
  stepSubtitles: string[];
  error?: string;
  children: React.ReactNode;
};

const stepVariants = {
  enter: { opacity: 0, y: 10 },
  center: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
};

const stepTransition = { duration: 0.2, ease: [0.22, 1, 0.36, 1] };

/**
 * Onboarding uses the same split layout as the sign-in screens: a brand panel
 * beside the form column, so the move from auth to project setup feels like
 * one continuous, trusted flow.
 */
export function AuthOnboardingShell({
  currentStep,
  stepTitles,
  stepSubtitles,
  error,
  children,
}: Props) {
  const { isOnline } = useNetworkStatus();
  const [dismissedError, setDismissedError] = useState(false);

  const displayError = error && !dismissedError ? error : null;

  useEffect(() => {
    if (error) setDismissedError(false);
  }, [error]);

  return (
    <div className="min-h-[100dvh] flex flex-col lg:flex-row bg-background lds-auth-page">
      <AuthBrandPanel className="hidden lg:flex lg:order-2" showLogo={false} />

      {/* Form column */}
      <main className="flex-1 flex flex-col items-center justify-center px-6 py-12 lg:order-1">
        <div className="w-full max-w-[360px] flex flex-col">
          <a href={appUrl("/")} className="inline-flex w-fit items-center" aria-label="Rocko home">
            <RockoLogoMark size={36} />
          </a>
          <div className="mt-8 space-y-2 empty:hidden">
            {!isOnline && (
              <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-warning/10 border border-warning/20 text-[13px] font-medium text-warning">
                <WifiOff size={14} className="shrink-0" />
                You&apos;re offline. Some actions may not work until you reconnect.
              </div>
            )}
            <AnimatePresence>
              {displayError && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden"
                >
                  <div className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-danger/[0.07] border border-danger/15">
                    <AlertTriangle size={15} className="text-danger shrink-0 mt-0.5" />
                    <p className="text-[13px] font-medium text-danger flex-1 leading-snug">{displayError}</p>
                    <button
                      type="button"
                      onClick={() => setDismissedError(true)}
                      className="text-danger/50 hover:text-danger transition-colors shrink-0 mt-0.5"
                      aria-label="Dismiss error"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="space-y-1 mt-8">
            <h1 className="text-[22px] text-foreground font-medium tracking-[-0.4px] leading-tight">
              {stepTitles[currentStep]}
            </h1>
            {stepSubtitles[currentStep] && (
              <p className="text-[13px] text-fg-muted font-medium leading-snug">
                {stepSubtitles[currentStep]}
              </p>
            )}
          </div>

          <div className="mt-7">
            <AnimatePresence mode="wait">
              <motion.div
                key={currentStep}
                variants={stepVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={stepTransition}
              >
                {children}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </main>
    </div>
  );
}
