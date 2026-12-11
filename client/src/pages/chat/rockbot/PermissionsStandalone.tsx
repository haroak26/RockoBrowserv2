import type { PermissionDecision } from "@shared/rockbot/events";
import type { RockbotPermissionView } from "./turnMachine";
import { PermissionCard } from "./PermissionCard";

export function PermissionsStandalone({
  permission,
  onDecide,
}: {
  permission: RockbotPermissionView;
  onDecide: (decision: PermissionDecision) => Promise<void>;
}) {
  return <PermissionCard permission={permission} onDecide={onDecide} />;
}
