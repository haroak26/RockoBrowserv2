import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { AnimatePresence } from "framer-motion";
import { AppWindow, Plus, Search } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import {
  CardGrid,
  CountPill,
  EmptyState,
  MotionItem,
  PageShell,
  PageTitle,
  SectionHeading,
} from "@/components/rocko";
import {
  deleteConnectedApp,
  loadConnectedApps,
  type ConnectedApp,
} from "./apps-data";
import { ConnectedAppCard } from "./WorkspaceAppCard";

export function WorkspaceAppsPage() {
  const [, navigate] = useLocation();
  const [connected, setConnected] = useState<ConnectedApp[]>(loadConnectedApps);
  const [query, setQuery] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setConnected(loadConnectedApps());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const needle = query.trim().toLowerCase();
  const connectedFiltered = useMemo(
    () =>
      connected
        .filter(
          (app) =>
            !needle ||
            app.name.toLowerCase().includes(needle) ||
            app.url.toLowerCase().includes(needle),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [connected, needle],
  );

  const removeConnected = (id: string) => {
    if (confirm !== id) {
      setConfirm(id);
      return;
    }
    deleteConnectedApp(id);
    setConnected(loadConnectedApps());
    setConfirm(null);
  };

  const total = connected.length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="wide" className="pb-20">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <PageTitle
              title={
                <span className="flex items-center gap-2">
                  Apps
                  {total > 0 && <CountPill>{total}</CountPill>}
                </span>
              }
            />
            <p className="mt-1 max-w-[460px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Every app you build in the browser.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => navigate("/browser")}
            className="shrink-0"
          >
            <Plus className="size-3.5" strokeWidth={2} />
            Open browser
          </Button>
        </div>

        {total > 0 && (
          <div className="relative mt-5 max-w-[320px]">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 z-10 size-3.5 -translate-y-1/2 text-[var(--rocko-faint)]"
              strokeWidth={1.8}
            />
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search apps"
              aria-label="Search apps"
              size="xs"
              className="pl-8"
            />
          </div>
        )}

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
            className="mt-10"
          />
        ) : connectedFiltered.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No apps match"
            body={`Nothing matches “${query.trim()}”.`}
            className="mt-8"
          />
        ) : (
          <section className="mt-7">
            <SectionHeading
              title={
                <span className="flex items-center gap-2">
                  Apps
                  <CountPill>{connectedFiltered.length}</CountPill>
                </span>
              }
            />
            <CardGrid className="mt-4">
              <AnimatePresence initial={false}>
                {connectedFiltered.map((app) => (
                  <MotionItem key={app.id}>
                    <ConnectedAppCard
                      app={app}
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
