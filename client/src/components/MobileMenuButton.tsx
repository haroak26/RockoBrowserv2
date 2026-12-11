/**
 * Navigation trigger on the left of the mobile header. It opens the drawer in
 * the nav that matches the current page (main, editor, community, settings),
 * so every page gets its own sidebar without a separate project selector.
 */
export function MobileMenuButton({
  label,
  active = false,
  onOpen,
}: {
  label: string;
  active?: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Open navigation menu"
      aria-haspopup="dialog"
      aria-expanded={active}
      className={`inline-flex h-10 min-w-0 items-center gap-2.5 rounded-[10px] border-none pl-2.5 pr-2.5 text-[15px] font-medium transition-colors duration-100 hover:text-fg-faint ${
        active ? "text-fg-faint" : "text-foreground"
      }`}
    >
      <span aria-hidden className="flex w-[15px] flex-col items-start gap-[3px]">
        <span className="h-[2px] w-[15px] rounded-full bg-current" />
        <span className="h-[2px] w-[15px] rounded-full bg-current" />
        <span className="h-[2px] w-[9px] rounded-full bg-current" />
      </span>
      <span className="relative -top-px truncate leading-tight">{label}</span>
    </button>
  );
}
