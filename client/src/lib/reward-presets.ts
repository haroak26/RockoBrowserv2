import { Ticket, TrendingUp, type LucideIcon } from "lucide-react";
import type { RewardType } from "@shared/rewards";

/** Icon shown for each reward preset in the list and the editor. */
export const REWARD_PRESET_ICONS: Record<RewardType, LucideIcon> = {
  "position-boost": TrendingUp,
  coupon: Ticket,
};
