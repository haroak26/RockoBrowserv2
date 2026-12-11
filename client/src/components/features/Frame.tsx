import { useLayoutEffect, useRef, useState } from "react";

/**
 * Marketing feature preview frames.
 *
 * `FittedScreen` renders a fixed "design width" of real product UI and scales
 * it down to fill the available width, preserving a 16:10 screen ratio. This
 * lets marketing pages show the actual app components instead of redrawn
 * approximations.
 */

export const SCREEN_ASPECT = 16 / 10;

export function FittedScreen({
  designWidth,
  children,
}: {
  designWidth: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / designWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [designWidth]);

  return (
    <div
      ref={ref}
      className="relative w-full overflow-hidden"
      style={{ aspectRatio: "16 / 10" }}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          width: designWidth,
          height: designWidth / SCREEN_ASPECT,
          transform: `scale(${scale})`,
        }}
      >
        {children}
      </div>
    </div>
  );
}
