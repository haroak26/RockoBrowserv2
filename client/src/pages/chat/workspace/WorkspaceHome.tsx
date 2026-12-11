import { useCallback, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { AnimatePresence } from "framer-motion";
import { AppWindow, Plus } from "lucide-react";
import { Button } from "@/components/button";
import {
  CardGrid,
  EmptyState,
  HeroHeading,
  MotionItem,
  PageShell,
  SectionHeading,
} from "@/components/rocko";
import {
  deleteConnectedApp,
  loadConnectedApps,
  type ConnectedApp,
} from "./apps-data";
import { ConnectedAppCard } from "./WorkspaceAppCard";

function Metric({ value, label }: { value: string | number; label: string }) {
  return (
    <div>
      <div className="text-[20px] font-medium leading-none tabular-nums tracking-[-0.01em] text-[var(--rocko-fg)]">
        {value}
      </div>
      <div className="mt-1.5 text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]">
        {label}
      </div>
    </div>
  );
}

export function WorkspaceHome() {
  const [, navigate] = useLocation();
  const [connected, setConnected] = useState<ConnectedApp[]>(loadConnectedApps);
  const [confirm, setConfirm] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setConnected(loadConnectedApps());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const total = connected.length;

  const removeConnected = (id: string) => {
    if (confirm !== id) {
      setConfirm(id);
      return;
    }
    deleteConnectedApp(id);
    setConnected(loadConnectedApps());
    setConfirm(null);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="wide" className="pb-20">
        <div className="flex flex-wrap items-start justify-between gap-6 pt-2">
          <div className="min-w-0 max-w-[430px]">
            <HeroHeading>
              {total === 0 ? "Build in the browser." : "Welcome back."}
            </HeroHeading>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--rocko-muted)]">
              Your apps and the browser, in one place.
            </p>
          </div>
          <div className="flex shrink-0 items-start gap-5">
            <Metric value={total} label="Apps" />
          </div>
        </div>

        {total === 0 ? (
          <EmptyState
            icon={AppWindow}
            title="No apps yet"
            body="Open the browser and build your first app with Rocko."
            action={
              <Button type="button" size="sm" onClick={() => navigate("/browser")}>
                <Plus className="size-3.5" strokeWidth={2} />
                Open the browser
              </Button>
            }
            className="mt-12"
          />
        ) : (
          <section className="mt-12">
            <SectionHeading
              title="Recent apps"
              action={
                <Button
                  type="button"
                  size="xs"
                  design="ghost"
                  onClick={() => navigate("/browser")}
                >
                  <Plus className="size-3.5" strokeWidth={2} />
                  New
                </Button>
              }
            />
            <CardGrid className="mt-4">
              <AnimatePresence initial={false}>
                {connected.slice(0, 6).map((app) => (
                  <MotionItem key={app.id}>
                    <ConnectedAppCard
                      app={app}
                      showPreview
                      confirming={confirm === app.id}
                      onOpen={() => navigate(`/build/apps/${app.id}`)}
                      onDelete={() => removeConnected(app.id)}
                    />
                  </MotionItem>
                ))}
              </AnimatePresence>
            </CardGrid>
          </section>
        )}
      </PageShell>
    </div>
  );
}
