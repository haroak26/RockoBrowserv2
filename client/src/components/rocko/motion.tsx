import React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

/**
 * Motion presets, extracted from the loved routines card list. One spring
 * curve everywhere — the same cubic-bezier(0.22, 1, 0.36, 1) as the CSS
 * `ease-spring` token — at 250ms with a 0.98 scale-out exit.
 */
export const ROCKO_EASE = [0.22, 1, 0.36, 1] as const;

export const ROCKO_TRANSITION = {
  duration: 0.25,
  ease: ROCKO_EASE,
} as const;

/**
 * A layout-animated list item. Wrap collections in
 * `<AnimatePresence initial={false}>` and render one MotionItem per entry,
 * keyed, so additions/removals settle with the spring.
 */
export function MotionItem({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={ROCKO_TRANSITION}
      className={cn("list-none", className)}
    >
      {children}
    </motion.li>
  );
}
