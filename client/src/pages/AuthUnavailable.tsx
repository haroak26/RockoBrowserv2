import { Link } from "wouter";
import { Lock } from "lucide-react";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/button";
import { usePublicAuthConfig } from "@/hooks/use-auth-enabled";

export default function AuthUnavailable() {
  const { authAccessReason } = usePublicAuthConfig();

  return (
    <Layout fullWidth contentWidth="max-w-6xl">
      <div className="landing-grid" />

      <section className="relative w-full overflow-hidden pt-20 md:pt-28 pb-32 md:pb-40">
        <div className="relative px-6 md:px-10">
          <div className="relative mx-auto max-w-4xl text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-hover">
              <Lock size={20} className="text-fg-muted" strokeWidth={1.5} />
            </span>
            <h1 className="mt-6 font-display text-[30px] sm:text-[38px] md:text-[44px] text-foreground font-normal leading-[1.18] tracking-[-0.01em]">
              Auth Unavailable
            </h1>
            <p className="mx-auto mt-5 max-w-[520px] text-[14.5px] md:text-[15.5px] text-foreground/80 font-normal leading-[1.7] text-pretty">
              Sign in, account creation, and password recovery are temporarily
              disabled. Everything else on the site is still open to explore.
            </p>
            {authAccessReason && (
              <p className="mx-auto mt-4 max-w-[480px] text-[13px] font-medium leading-[1.7] text-fg-muted text-pretty">
                {authAccessReason}
              </p>
            )}
            <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
              <Link href="/" className="inline-flex">
                <Button design="pill" size="sm">Back to Home</Button>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </Layout>
  );
}
