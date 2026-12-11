/**
 * The little square that represents a workspace everywhere it is listed: the
 * uploaded logo when one exists, brand initials otherwise. Shared by the
 * sidebar selector, the mobile header selector and their dropdown options so
 * every project row looks the same.
 */

export function projectInitials(name: string | null | undefined): string {
  const str = (name || "?").trim();
  const parts = str.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return str[0].toUpperCase();
}

export function ProjectMark({
  name,
  logoUrl,
  size = 22,
  className,
}: {
  name?: string | null;
  logoUrl?: string | null;
  /** Square edge in px; the sidebar and header triggers use the default 22. */
  size?: number;
  className?: string;
}) {
  if (logoUrl) {
    return (
      <img
        src={logoUrl}
        alt={name ?? ""}
        style={{ width: size, height: size }}
        className={`shrink-0 rounded-[6px] object-cover ${className ?? ""}`}
      />
    );
  }
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.45)) }}
      className={`flex shrink-0 items-center justify-center rounded-[6px] bg-foreground font-bold text-background ${className ?? ""}`}
    >
      {projectInitials(name)}
    </span>
  );
}
