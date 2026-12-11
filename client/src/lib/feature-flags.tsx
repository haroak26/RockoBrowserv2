import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useFeatureFlagEnabled, usePostHog } from "@posthog/react";
import { posthogEnabled } from "@/lib/posthog";

export const FEATURE_FLAGS = {
  createWaitlist: "create_waitlist",
  renameWaitlist: "rename_waitlist",
  publishWaitlist: "publish_waitlist",
  deleteWaitlist: "delete_waitlist",
  createBoard: "create_board",
  renameBoard: "rename_board",
  publishBoard: "publish_board",
  deleteBoard: "delete_board",
  createStack: "create_stack",
  editStack: "edit_stack",
  deleteStack: "delete_stack",
  createWorkspace: "create_workspace",
  editWorkspace: "edit_workspace",
  deleteWorkspace: "delete_workspace",
  setCustomColourWaitlist: "set_custom_colour_waitlist",
} as const;

export type FeatureFlagKey = (typeof FEATURE_FLAGS)[keyof typeof FEATURE_FLAGS];

type FeatureFlagValues = Partial<Record<FeatureFlagKey, boolean>>;

type FeatureFlagContextValue = {
  values: FeatureFlagValues;
  captureUse: (flag: FeatureFlagKey, properties?: Record<string, unknown>) => void;
};

const FeatureFlagContext = createContext<FeatureFlagContextValue>({
  values: {},
  captureUse: () => {},
});

function PostHogFeatureFlags({ children }: { children: ReactNode }) {
  const posthog = usePostHog();
  const values: FeatureFlagValues = {};
  for (const key of Object.values(FEATURE_FLAGS)) {
    values[key] = useFeatureFlagEnabled(key);
  }

  const value = useMemo<FeatureFlagContextValue>(
    () => ({
      values,
      captureUse: (flag, properties) => {
        posthog.capture("feature_used", { feature_name: flag, ...properties });
      },
    }),
    [posthog, values],
  );

  return (
    <FeatureFlagContext.Provider value={value}>{children}</FeatureFlagContext.Provider>
  );
}

export function FeatureFlagsProvider({ children }: { children: ReactNode }) {
  if (!posthogEnabled) return <>{children}</>;
  return <PostHogFeatureFlags>{children}</PostHogFeatureFlags>;
}

export function useFeatureFlag(flag: FeatureFlagKey, fallback = true): boolean {
  const { values } = useContext(FeatureFlagContext);
  return values[flag] ?? fallback;
}

export function useFeatureUsed() {
  return useContext(FeatureFlagContext).captureUse;
}
