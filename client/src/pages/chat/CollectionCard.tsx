import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { defaultAvatarUrl } from "@shared/avatar";
import { cn } from "@/lib/utils";

/**
 * Card shell adapted from the classic Rocko waitlist card: colour-seeded
 * avatar, title and meta, a two-line description, then a numeric footer and a
 * quiet status tag.
 */
export function CollectionCard({
  name,
  meta,
  description,
  footerPrimary,
  footerTag,
  footerHint,
  confirming = false,
  onOpen,
  onDelete,
  onCancel,
  avatar,
  action,
}: {
  name: string;
  meta: ReactNode;
  description: string;
  footerPrimary: string;
  footerTag: ReactNode;
  footerHint?: string;
  confirming?: boolean;
  onOpen?: () => void;
  onDelete?: () => void;
  onCancel?: () => void;
  /** Replaces the colour-seeded avatar when a real logo is available. */
  avatar?: ReactNode;
  /** Replaces the delete control, for cards that toggle instead of delete. */
  action?: ReactNode;
}) {
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-[16px] border border-[var(--rocko-line)] bg-[var(--rocko-surface)]">
      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start gap-2.5">
          {avatar ?? (
            <img
              src={defaultAvatarUrl(name)}
              alt=""
              className="h-10 w-10 shrink-0 rounded-[6px] object-cover"
            />
          )}
          <div className="min-w-0 flex-1">
            {onOpen ? (
              <button
                type="button"
                onClick={onOpen}
                className="block w-full cursor-pointer text-left"
              >
                <h3 className="line-clamp-2 text-[14.5px] font-semibold leading-5 tracking-[-0.01em] text-foreground after:absolute after:inset-0 group-hover:text-brand">
                  {name}
                </h3>
              </button>
            ) : (
              <h3 className="line-clamp-2 text-[14.5px] font-semibold leading-5 tracking-[-0.01em] text-foreground">
                {name}
              </h3>
            )}
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-fg-soft">
              {meta}
            </p>
          </div>
          <div className="relative z-10 -mr-1 -mt-1 flex shrink-0 items-center">
            {action ? (
              action
            ) : confirming && onDelete ? (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={onDelete}
                  className="h-7 rounded-[8px] bg-danger/10 px-2 text-[11.5px] font-medium text-danger transition-colors hover:bg-danger/15"
                >
                  Delete
                </button>
                <button
                  type="button"
                  onClick={onCancel}
                  aria-label="Cancel delete"
                  className="grid h-7 w-7 place-items-center rounded-[8px] text-fg-muted transition-colors hover:bg-surface-hover hover:text-foreground"
                >
                  <span className="text-[12px] leading-none">×</span>
                </button>
              </div>
            ) : onDelete ? (
              <button
                type="button"
                onClick={onDelete}
                aria-label={`Delete ${name}`}
                title="Delete"
                className={cn(
                  "grid h-7 w-7 place-items-center rounded-[8px] text-fg-muted transition-all hover:bg-danger/10 hover:text-danger max-md:h-9 max-md:w-9",
                  "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100",
                )}
              >
                <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.8} />
              </button>
            ) : null}
          </div>
        </div>

        <p className="mt-2.5 line-clamp-2 text-[12.5px] leading-[1.55] text-fg-soft">
          {description || "No description yet."}
        </p>

        {footerHint ? (
          <div className="mt-auto flex items-center pt-3 text-[11.5px] text-fg-faint">
            <span className="truncate">{footerHint}</span>
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-[var(--rocko-line)] py-2.5 pl-3.5 pr-2.5">
        <span className="truncate text-[12.5px] font-medium tabular-nums text-foreground">
          {footerPrimary}
        </span>
        {typeof footerTag === "string" ? (
          <span className="inline-flex h-[22px] shrink-0 items-center rounded-[6px] bg-surface-hover px-2 text-[10.5px] font-semibold leading-none text-fg-muted">
            {footerTag}
          </span>
        ) : (
          footerTag
        )}
      </div>
    </article>
  );
}
