import { useMutation, useQueryClient } from "@tanstack/react-query";
import { upgradeToRocko } from "@/lib/devbase-account";

/**
 * Upgrades the signed-in WaitBase account to Rocko and patches `/api/me` so
 * the upgrade is reflected without a fetch. The operation is one-way.
 */
export function useUpgradeToRocko() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: upgradeToRocko,
    onSuccess: (result) => {
      queryClient.setQueryData(["/api/me"], (current: unknown) => {
        if (!current || typeof current !== "object") return current;
        return { ...(current as Record<string, unknown>), accountKind: result.accountKind };
      });
    },
  });
}
