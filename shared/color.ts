const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export const DEFAULT_BRAND_COLOR = "#000000";

export function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!HEX_COLOR_RE.test(value)) return null;
  if (value.length === 4) {
    const [r, g, b] = [value[1], value[2], value[3]];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return value.toLowerCase();
}

/** Perceived luminance of a #rrggbb colour (0–1). */
export function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const n = parseInt(full.slice(0, 6) || "000000", 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastTextFor(hex: string): string {
  return hexLuminance(hex) > 0.45 ? "#111111" : "#ffffff";
}

/**
 * Attribution sits over brand artwork, so bias it towards white on every
 * saturated colour except genuinely pale backgrounds. The regular contrast
 * threshold flips vibrant greens to near-black, which reads as a smudge.
 */
export function watermarkTextFor(hex: string): "#111111" | "#ffffff" {
  return hexLuminance(hex) > 0.7 ? "#111111" : "#ffffff";
}
