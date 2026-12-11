import { cn } from "@/lib/utils";
import { RockoWordmark } from "@/components/RockoWordmark";

type LogoVariant = "default" | "white" | "inverted";

/** Full lockup (mark + wordmark). `size` sets the rendered height. */
export function RockoLogoCSS({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
  variant?: LogoVariant;
}) {
  return (
    <span className={cn("inline-flex", className)} style={{ fontSize: size }}>
      <RockoWordmark />
    </span>
  );
}

/** The app mark on its own. `size` sets its rendered height. */
export function RockoLogoCSSMark({
  className,
  size,
}: {
  className?: string;
  variant?: LogoVariant;
  size?: number;
}) {
  const h = size ?? 20;
  return (
    <span className={cn("inline-flex items-center", className)}>
      <img src="/RockoSymbol.png?v=15" alt="Rocko" className="w-auto shrink-0" style={{ height: h }} />
    </span>
  );
}

export function RockoLogoCSSDark({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return <RockoLogoCSS size={size} className={className} />;
}

export function RockoLogoCSSMarkDark({
  className,
  size,
}: {
  className?: string;
  size?: number;
}) {
  return <RockoLogoCSSMark className={className} size={size} />;
}
