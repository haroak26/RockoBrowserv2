import { cn } from "@/lib/utils";
import {
  RockoLogoCSS,
  RockoLogoCSSMark,
  RockoLogoCSSDark,
  RockoLogoCSSMarkDark,
} from "@/components/RockoLogoCSS";

export { RockoLogoCSS, RockoLogoCSSMark, RockoLogoCSSDark, RockoLogoCSSMarkDark };

interface RockoLogoProps {
  size?: number;
  className?: string;
}

export function RockoLogo({ size = 20, className }: RockoLogoProps) {
  return <RockoLogoCSS size={size} className={className} />;
}

interface RockoLogoMarkProps {
  className?: string;
  variant?: "default" | "white" | "inverted";
  size?: number;
}

export function RockoLogoMark({ className, variant = "default", size }: RockoLogoMarkProps) {
  return <RockoLogoCSSMark className={className} variant={variant} size={size} />;
}

export function RockoLogoDark({ size = 20, className }: { size?: number; className?: string }) {
  return <RockoLogoCSS size={size} className={className} />;
}

export function RockoLogoMarkDark({ className, size }: { className?: string; size?: number }) {
  return <RockoLogoCSSMarkDark className={className} size={size} />;
}
