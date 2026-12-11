import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Globe, KeyRound } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { ROCKO_EASE } from "@/components/rocko";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { resetSignedInCache } from "@/lib/queryClient";

type RedeemedUser = {
  id: string;
  username: string;
  displayName: string | null;
  email: string;
  avatarUrl: string | null;
};

/**
 * Code-first front door. Signed-out visitors enter their one-time invitation
 * code; a valid code mints a session and this same page becomes the welcome
 * screen that greets them by name.
 */
export default function Welcome() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [phase, setPhase] = useState<"idle" | "starting" | "welcome">("idle");

  useEffect(() => {
    if (phase === "idle") return;
    const timer = window.setTimeout(
      () => (phase === "starting" ? setPhase("welcome") : navigate("/browser")),
      phase === "starting" ? 2_400 : 2_000,
    );
    return () => window.clearTimeout(timer);
  }, [phase, navigate]);

  // Only a code redeemed in this visit unlocks the welcome screen. An existing
  // session must not skip the invitation gate.
  const welcomeName = name;

  const redeem = async (event: FormEvent) => {
    event.preventDefault();
    const value = code.trim();
    if (!value || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/access/redeem", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: value }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { name?: string; user?: RedeemedUser; message?: string }
        | null;
      if (!response.ok || !payload?.user) {
        throw new Error(payload?.message || "That code could not be redeemed.");
      }
      resetSignedInCache(payload.user);
      void queryClient.invalidateQueries({ queryKey: ["/api/me"] });
      setName(payload.name?.trim() || payload.user.displayName || payload.user.username);
    } catch (redeemError) {
      setError(
        redeemError instanceof Error
          ? redeemError.message
          : "That code could not be redeemed.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout centerOnMobile showBrandMark={false}>
      {welcomeName ? (
        <div className="relative space-y-6">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={phase}
              className="space-y-2"
              initial={{ opacity: 0, y: 14, filter: "blur(8px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{
                opacity: 0,
                y: -10,
                filter: "blur(8px)",
                transition: { duration: 0.35, ease: ROCKO_EASE },
              }}
              transition={{ duration: 0.5, ease: ROCKO_EASE }}
            >
              <h1 className="text-[32px] font-medium leading-tight tracking-[-0.6px] text-foreground">
                {phase === "starting" ? (
                  <>
                    Connecting to{" "}
                    <span className="rocko-rainbow-text">Haroak servers</span>
                  </>
                ) : phase === "welcome" ? (
                  <>
                    Welcome to <span className="rocko-rainbow-text">Frankfurt</span>
                  </>
                ) : (
                  <>
                    Welcome, <span className="rocko-rainbow-text">{welcomeName}</span>
                  </>
                )}
              </h1>
              <p className="text-[13px] leading-relaxed text-fg-muted">
                {phase === "starting"
                  ? "Spinning up a fresh, private cloud desktop."
                  : phase === "welcome"
                    ? "Connecting you to a fresh Chrome in Frankfurt."
                    : "You're all set. Open the browser whenever you're ready."}
              </p>
            </motion.div>
          </AnimatePresence>
          <AnimatePresence initial={false}>
            {phase === "idle" ? (
              <motion.div
                key="start-browser"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8, filter: "blur(6px)" }}
                transition={{ duration: 0.35, ease: ROCKO_EASE }}
              >
                <button
                  type="button"
                  onClick={() => setPhase("starting")}
                  className="group mx-auto flex w-fit items-center justify-between gap-2 rounded-full bg-brand py-1 pl-3.5 pr-1 text-left text-brand-foreground shadow-rocko-ambient transition-[background-color,transform] duration-200 ease-out hover:bg-[hsl(var(--brand-hover))] active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <span className="text-[12px] font-medium tracking-[-0.01em]">
                    Start Browser
                  </span>
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white/15">
                    <ArrowRight
                      size={12}
                      strokeWidth={2}
                      className="transition-transform duration-300 ease-spring group-hover:translate-x-0.5"
                    />
                  </span>
                </button>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="space-y-2">
            <h1 className="text-[26px] font-medium leading-tight tracking-[-0.5px] text-foreground">
              Welcome
            </h1>
            <p className="text-[13px] leading-relaxed text-fg-muted">
              Enter the code from your invitation to get started.
            </p>
          </div>

          <form onSubmit={redeem} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="access-code"
                className="text-[13px] font-medium text-foreground"
              >
                Invitation code
              </label>
              <div className="relative">
                <KeyRound
                  aria-hidden
                  className="pointer-events-none absolute left-3 top-1/2 z-10 size-3.5 -translate-y-1/2 text-fg-faint"
                  strokeWidth={1.8}
                />
                <TextInput
                  id="access-code"
                  autoFocus
                  value={code}
                  onChange={(event) =>
                    setCode(
                      event.target.value
                        .toUpperCase()
                        .replace(/[^A-Z0-9-]/g, "")
                        .slice(0, 9),
                    )
                  }
                  placeholder="XXXX-XXXX"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  className="pl-8 tracking-[0.18em]"
                  disabled={submitting}
                  error={Boolean(error)}
                />
              </div>
              {error && (
                <p className="text-[12px] font-medium text-danger">{error}</p>
              )}
            </div>

            <Button
              type="submit"
              size="md"
              className="w-full"
              isLoading={submitting}
              disabled={!code.trim() || submitting}
            >
              Enter code
            </Button>
          </form>

          <p className="text-center text-[12px] text-fg-faint">
            No code yet? Ask the person who invited you.
          </p>
        </div>
      )}
      <button
        type="button"
        onClick={() => navigate("/private/admin/access-codes")}
        aria-label="Open the admin area"
        title="Admin"
        className="fixed bottom-5 right-5 z-20 grid size-9 place-items-center rounded-full border border-border bg-background/80 text-fg-faint shadow-xs backdrop-blur transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <Globe size={16} strokeWidth={1.8} />
      </button>
    </AuthLayout>
  );
}
