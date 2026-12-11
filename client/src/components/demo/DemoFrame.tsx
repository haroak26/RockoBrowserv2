import { Suspense, useEffect, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { lazyWithRetry } from '@/lib/lazy-with-retry';

const DemoApp = lazyWithRetry(() => import('./DemoApp'));

/** Approximate shell shown while the demo chunk loads, mirrors the real geometry. */
function DemoShellSkeleton() {
  return (
    <div className="flex h-full w-full bg-background" aria-busy="true" aria-label="Loading interactive demo">
      <aside className="hidden w-[240px] shrink-0 flex-col border-r border-[hsl(var(--surface-hover))] px-2 pt-2 md:flex">
        <div className="flex items-center gap-2.5 px-2.5 py-2">
          <Skeleton className="h-8 w-8 rounded-[8px]" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-2.5 w-16" />
          </div>
        </div>
        <div className="mt-3 h-px bg-[hsl(var(--surface-hover))]" />
        <div className="mt-3 space-y-1 px-0.5">
          <Skeleton className="h-[32px] w-full rounded-[10px]" />
          <Skeleton className="h-[32px] w-[92%] rounded-[10px]" />
          <Skeleton className="h-[32px] w-[86%] rounded-[10px]" />
        </div>
        <div className="mt-4 space-y-1 px-0.5">
          <Skeleton className="h-[32px] w-[90%] rounded-[10px]" />
          <Skeleton className="h-[32px] w-[84%] rounded-[10px]" />
        </div>
        <div className="mt-auto mb-2 flex items-center gap-2.5 px-2.5 py-2">
          <Skeleton className="h-8 w-8 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-2.5 w-24" />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col bg-page">
        <div className="flex-1 px-4 pt-10 sm:px-6 sm:pt-14 md:px-8">
          <div className="mx-auto w-full max-w-5xl">
            <div className="mb-8 space-y-2">
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-3 w-64" />
            </div>
            <div className="mb-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-[148px] w-full rounded-[14px]" />
              ))}
            </div>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <Skeleton className="h-[260px] w-full rounded-[14px]" />
              <Skeleton className="h-[260px] w-full rounded-[14px]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Fixed-height frame on the landing page that mounts the real app shell with
 * mock data. The demo chunk is warmed during idle time (and immediately when
 * the frame scrolls near the viewport) so it is ready before it is seen.
 */
export function DemoFrame() {
  const frameRef = useRef<HTMLDivElement>(null);
  const [mountDemo, setMountDemo] = useState(false);

  /**
   * Keep the frame from trapping the wheel: inner scroll areas scroll
   * normally, but once one hits its edge the gesture continues to the page.
   */
  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;

    const onWheel = (event: WheelEvent) => {
      let el = event.target instanceof Element ? event.target : null;
      while (el && el !== node) {
        const overflowY = window.getComputedStyle(el).overflowY;
        const scrollable = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
        if (scrollable && el.scrollHeight > el.clientHeight) {
          const atTop = el.scrollTop <= 0;
          const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
          if ((event.deltaY < 0 && !atTop) || (event.deltaY > 0 && !atBottom)) return;
          event.preventDefault();
          window.scrollBy({ top: event.deltaY });
          return;
        }
        el = el.parentElement;
      }
    };

    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (mountDemo) return;
    const node = frameRef.current;
    let done = false;

    const activate = () => {
      if (done) return;
      done = true;
      setMountDemo(true);
    };

    let observer: IntersectionObserver | undefined;
    if (node && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) activate();
        },
        { rootMargin: '600px 0px' },
      );
      observer.observe(node);
    } else {
      activate();
    }

    // Warm the demo as soon as the page is idle so scrolling to it is instant.
    let idleId: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(activate, { timeout: 2500 });
    } else {
      timeoutId = setTimeout(activate, 1200);
    }

    return () => {
      observer?.disconnect();
      if (idleId !== undefined) win.cancelIdleCallback?.(idleId);
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    };
  }, [mountDemo]);

  return (
    <div
      ref={frameRef}
      aria-label="Interactive Rocko demo"
      className="relative h-[640px] w-full overflow-hidden rounded-[14px] border border-[hsl(var(--surface-hover))] bg-background shadow-sm md:h-[760px] md:rounded-[16px]"
    >
      {mountDemo ? (
        <Suspense fallback={<DemoShellSkeleton />}>
          <DemoApp />
        </Suspense>
      ) : (
        <DemoShellSkeleton />
      )}

      {/* Demo badge */}
      <div className="pointer-events-none absolute bottom-3 right-3 z-20 flex items-center gap-2 rounded-full border border-[hsl(var(--card-divider))] bg-background/85 py-1.5 pl-2 pr-3 backdrop-blur-sm">
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand/50 motion-reduce:animate-none" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-brand" />
        </span>
        <span className="text-[11px] font-medium leading-none tracking-[-0.01em] text-foreground">
          Interactive demo
        </span>
      </div>
    </div>
  );
}
