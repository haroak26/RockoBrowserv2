import { cn } from "@/lib/utils";

export function StackMark({ className }: { className?: string }) {
  return (
    <img
      src="/StackSymbol.webp?v=2"
      alt=""
      aria-hidden
      className={cn("h-5 w-auto shrink-0 select-none", className)}
    />
  );
}

export function StackWordmark({
  className,
  tone = "default",
}: {
  className?: string;
  tone?: "default" | "inverse";
}) {
  return (
    <span className={cn("inline-flex items-center", className ?? "h-6")}>
      {tone === "inverse" ? (
        <img
          src="/StackLogoFullWhite.webp?v=3"
          alt="WaitBase"
          width={1200}
          height={170}
          className="h-full w-auto shrink-0 select-none"
        />
      ) : (
        <>
          <img
            src="/StackLogoFull.webp?v=3"
            alt="WaitBase"
            width={1200}
            height={170}
            className="h-full w-auto shrink-0 select-none dark:hidden"
          />
          <img
            src="/StackLogoFullWhite.webp?v=3"
            alt="WaitBase"
            width={1200}
            height={170}
            className="hidden h-full w-auto shrink-0 select-none dark:block"
          />
        </>
      )}
    </span>
  );
}
