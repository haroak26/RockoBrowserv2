import { useEffect, useState, type CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PartyPopper } from "lucide-react";
import { useLocation } from "wouter";
import { ModalCard } from "@/components/ds";
import { Button } from "@/components/button";
import { useProject } from "@/contexts/project-context";
import { useUser, type AppUser } from "@/hooks/use-user";

const CONFETTI_COLORS = [
  "#FF3B30",
  "#FF9500",
  "#FFCC00",
  "#34C759",
  "#00C7BE",
  "#30B0C7",
  "#007AFF",
  "#5856D6",
  "#AF52DE",
  "#FF2D55",
] as const;

const CONFETTI_PIECES = Array.from({ length: 84 }, (_, index) => {
  const right = index % 2 === 1;
  const spread = 16 + ((index * 29) % 78);
  const lift = 48 + ((index * 37) % 52);
  return {
    id: index,
    side: right ? "right" : "left",
    dx: `${right ? -spread : spread}vw`,
    dy: `-${lift}vh`,
    delay: (index % 12) * 0.035,
    duration: 2.2 + (index % 8) * 0.14,
    spin: (index % 2 === 0 ? 1 : -1) * (300 + (index % 6) * 120),
    color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
    width: index % 5 === 0 ? 6 : 4,
    height: index % 3 === 0 ? 10 : 6,
    rounded: index % 4 === 0,
  };
});

function Confetti() {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[110] overflow-hidden"
    >
      {CONFETTI_PIECES.map((piece) => (
        <span
          key={piece.id}
          className={
            piece.side === "left"
              ? "absolute bottom-0 left-0"
              : "absolute bottom-0 right-0"
          }
          style={{
            width: piece.width,
            height: piece.height,
            borderRadius: piece.rounded ? "999px" : 1,
            backgroundColor: piece.color,
            opacity: 0,
            animationName: "first-member-cannon",
            animationDuration: `${piece.duration}s`,
            animationDelay: `${piece.delay}s`,
            animationTimingFunction: "cubic-bezier(0.18, 0.85, 0.3, 1)",
            animationFillMode: "forwards",
            willChange: "transform, opacity",
            "--first-member-dx": piece.dx,
            "--first-member-dy": piece.dy,
            "--first-member-spin": `${piece.spin}deg`,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}

/**
 * One-time congratulation for the workspace owner after their first member
 * confirms. The server stamps the milestone once; dismissing the dialog marks
 * it seen so the popup and confetti never repeat.
 */
export function FirstMemberCelebration() {
  const { data: user } = useUser();
  const { setActiveProjectId } = useProject();
  const [location, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  const celebration = user?.firstMemberCelebration ?? null;
  const isAppRoute = /^\/(?:workspaces|community|account|team)(?:\/|$)/.test(location);
  const open = Boolean(celebration) && isAppRoute && dismissedId !== celebration?.projectId;

  const dismiss = async (goToMembers = false) => {
    if (!celebration) return;
    const projectId = celebration.projectId;
    setDismissedId(projectId);
    queryClient.setQueryData<AppUser | null>(["/api/me"], (previous) =>
      previous ? { ...previous, firstMemberCelebration: null } : previous,
    );

    if (goToMembers) {
      setActiveProjectId(projectId);
      setLocation("/workspaces/members");
    }

    try {
      await fetch("/api/me/first-member-celebration/seen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ projectId }),
      });
    } catch {
      // The dialog is already dismissed; the next session can retry.
    }
  };

  if (!open || !celebration) return null;

  return (
    <>
      {!reducedMotion && <Confetti />}
      <ModalCard
        open={open}
        onClose={() => void dismiss()}
        size="sm"
        className="!rounded-br-[16px]"
        footer={
          <>
            <Button design="pill-ghost" size="sm" onClick={() => void dismiss()}>
              Later
            </Button>
            <Button
              design="pill"
              size="sm"
              data-autofocus
              onClick={() => void dismiss(true)}
            >
              See your members
            </Button>
          </>
        }
      >
        <div className="text-center">
          <div className="relative mx-auto grid h-16 w-16 place-items-center rounded-full bg-brand/10 text-brand">
            <span className="absolute inset-0 rounded-full border border-brand/20" />
            <PartyPopper size={28} strokeWidth={1.75} />
          </div>

          <h2 className="mt-4 text-[20px] font-semibold leading-tight tracking-[-0.02em] text-foreground">
            Your first member is in
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-fg-warm">
            <span className="font-medium text-foreground">{celebration.projectName}</span>{" "}
            just got its first confirmed member. The list is officially moving.
          </p>

          <div className="mt-5 flex items-center justify-center gap-3 text-[12.5px] text-fg-muted">
            <span>
              <strong className="font-semibold text-foreground">
                {celebration.memberCount}
              </strong>{" "}
              member{celebration.memberCount === 1 ? "" : "s"}
            </span>
            <span aria-hidden className="h-3.5 w-px bg-[hsl(var(--border))]" />
            <span className="max-w-[180px] truncate font-medium text-foreground">
              {celebration.projectName}
            </span>
          </div>

          <p className="mt-3 text-[11px] leading-relaxed text-fg-muted">
            This is a one-time celebration. Future joins show up in your dashboard.
          </p>
        </div>
      </ModalCard>
    </>
  );
}
