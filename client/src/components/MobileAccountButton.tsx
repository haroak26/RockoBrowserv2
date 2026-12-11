import { defaultAvatarUrl } from "@shared/avatar";
import { useUser } from "@/hooks/use-user";

/**
 * Profile picture on the right of the mobile header. Tapping it opens the
 * mobile drawer on the account nav, the same tabs the sidebar shows on
 * account pages, so account switching never requires hunting through the
 * main menu. The landing demo (`disabled`) renders it as a silent no-op,
 * exactly like the sidebar does.
 */
export function MobileAccountButton({
  disabled,
  onOpen,
}: {
  disabled?: boolean;
  onOpen: () => void;
}) {
  const { data: user, isLoading } = useUser();
  const name =
    user?.displayName?.trim() || user?.email?.split("@")[0] || user?.username || "Account";
  const avatarUrl = user
    ? user.avatarUrl || defaultAvatarUrl(user.username || user.email || name)
    : null;

  return (
    <button
      type="button"
      onClick={() => {
        if (!disabled) onOpen();
      }}
      aria-disabled={disabled || undefined}
      aria-label="Account"
      className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-none transition-colors duration-100 hover:bg-surface-hover active:bg-surface-active"
    >
      {isLoading ? (
        <span className="skeleton h-7 w-7 rounded-[8px]" />
      ) : avatarUrl ? (
        <img src={avatarUrl} alt={name} className="h-7 w-7 rounded-[8px] object-cover" />
      ) : (
        <span className="h-7 w-7 rounded-[8px] bg-foreground" aria-hidden />
      )}
    </button>
  );
}
