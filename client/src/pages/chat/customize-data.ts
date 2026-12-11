export type AnswerFont = "sans" | "serif" | "mono" | "rounded";

export interface ChatCustomization {
  background: string;
  surface: string;
  foreground: string;
  muted: string;
  accent: string;
  answerFont: AnswerFont;
  answerSize: number;
  radius: number;
}

export interface CustomizationPreset extends ChatCustomization {
  id: string;
  name: string;
}

export const ANSWER_FONTS: {
  id: AnswerFont;
  label: string;
  stack: string;
}[] = [
  {
    id: "sans",
    label: "Sans",
    stack:
      "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
  },
  {
    id: "serif",
    label: "Serif",
    stack:
      "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, 'Times New Roman', serif",
  },
  {
    id: "mono",
    label: "Mono",
    stack:
      "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
  },
  {
    id: "rounded",
    label: "Rounded",
    stack:
      "'SF Pro Rounded', 'Nunito', ui-rounded, 'Segoe UI', system-ui, sans-serif",
  },
];

export const DEFAULT_CUSTOMIZATION: ChatCustomization = {
  background: "#ffffff",
  surface: "#ffffff",
  foreground: "#0d0d0d",
  muted: "#8a8a93",
  accent: "#2B9348",
  answerFont: "sans",
  answerSize: 16,
  radius: 25,
};

export const CUSTOMIZATION_PRESETS: CustomizationPreset[] = [
  {
    id: "rocko",
    name: "Rocko",
    ...DEFAULT_CUSTOMIZATION,
  },
  {
    id: "paper",
    name: "Paper",
    background: "#f4ede1",
    surface: "#ece2d1",
    foreground: "#2a241b",
    muted: "#8a7b65",
    accent: "#b4532a",
    answerFont: "serif",
    answerSize: 15,
    radius: 18,
  },
  {
    id: "midnight",
    name: "Midnight",
    background: "#0e1014",
    surface: "#1a1e26",
    foreground: "#f2f4f8",
    muted: "#98a2b3",
    accent: "#8b9dff",
    answerFont: "sans",
    answerSize: 15,
    radius: 22,
  },
  {
    id: "forest",
    name: "Forest",
    background: "#0d1611",
    surface: "#17281f",
    foreground: "#edf7f0",
    muted: "#8fb09d",
    accent: "#58d68d",
    answerFont: "sans",
    answerSize: 15,
    radius: 18,
  },
  {
    id: "rose",
    name: "Rose",
    background: "#fdf1f4",
    surface: "#f8e4ea",
    foreground: "#2b1319",
    muted: "#a47a85",
    accent: "#d94f75",
    answerFont: "rounded",
    answerSize: 15,
    radius: 26,
  },
  {
    id: "ocean",
    name: "Ocean",
    background: "#eef6f9",
    surface: "#e0edf3",
    foreground: "#0c2632",
    muted: "#6b8794",
    accent: "#0e7490",
    answerFont: "sans",
    answerSize: 15,
    radius: 16,
  },
];

const HEX = /^#[0-9a-f]{6}$/i;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hexToRgb(hex: string): [number, number, number] {
  const value = HEX.test(hex) ? hex.slice(1) : "000000";
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function rgbToHex(red: number, green: number, blue: number): string {
  const part = (value: number) =>
    Math.round(clamp(value, 0, 255)).toString(16).padStart(2, "0");
  return `#${part(red)}${part(green)}${part(blue)}`;
}

/** Mix `tint` into `base`; weight 0 keeps base, 1 is pure tint. */
export function mixHex(base: string, tint: string, weight: number): string {
  const [r1, g1, b1] = hexToRgb(base);
  const [r2, g2, b2] = hexToRgb(tint);
  const amount = clamp(weight, 0, 1);
  return rgbToHex(
    r1 + (r2 - r1) * amount,
    g1 + (g2 - g1) * amount,
    b1 + (b2 - b1) * amount,
  );
}

export function shadeHex(hex: string, amount: number): string {
  return amount < 0
    ? mixHex(hex, "#000000", Math.abs(amount))
    : mixHex(hex, "#ffffff", amount);
}

function rgbToHslString(hex: string): string {
  const [red, green, blue] = hexToRgb(hex).map((value) => value / 255);
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  let hue = 0;
  let saturation = 0;
  if (max !== min) {
    const delta = max - min;
    saturation =
      lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    switch (max) {
      case red:
        hue = (green - blue) / delta + (green < blue ? 6 : 0);
        break;
      case green:
        hue = (blue - red) / delta + 2;
        break;
      default:
        hue = (red - green) / delta + 4;
    }
    hue /= 6;
  }
  return `${Math.round(hue * 360)} ${Math.round(saturation * 100)}% ${Math.round(
    lightness * 100,
  )}%`;
}

/** Rough perceived lightness (0..1) used to adapt status colours per theme. */
function isDarkBackground(hex: string): boolean {
  const [red, green, blue] = hexToRgb(hex).map((value) => value / 255);
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return luminance < 0.35;
}

interface StatusPalette {
  base: string;
  text: string;
  tint: string;
  border: string;
}

/**
 * Status colour pairs. Light themes use the canonical Rocko verification
 * palette; dark themes swap to brighter text and translucent tints so status
 * chips stay readable on Midnight/Forest style backgrounds.
 */
const STATUS_LIGHT: Record<"success" | "warning" | "danger" | "info", StatusPalette> = {
  success: { base: "#12b76a", text: "#067647", tint: "#ecfdf3", border: "#abefc6" },
  warning: { base: "#f79009", text: "#b54708", tint: "#fffcf5", border: "#fedf89" },
  danger: { base: "#f04438", text: "#b42318", tint: "#fffbfa", border: "#fecdca" },
  info: { base: "#2e90fa", text: "#175cd3", tint: "#eff8ff", border: "#b2ddff" },
};

const STATUS_DARK: Record<"success" | "warning" | "danger" | "info", StatusPalette> = {
  success: { base: "#12b76a", text: "#75e0a7", tint: "rgba(18, 183, 106, 0.16)", border: "rgba(18, 183, 106, 0.38)" },
  warning: { base: "#f79009", text: "#fdb022", tint: "rgba(247, 144, 9, 0.16)", border: "rgba(247, 144, 9, 0.38)" },
  danger: { base: "#f04438", text: "#f97066", tint: "rgba(240, 68, 56, 0.16)", border: "rgba(240, 68, 56, 0.42)" },
  info: { base: "#2e90fa", text: "#84caff", tint: "rgba(46, 144, 250, 0.16)", border: "rgba(46, 144, 250, 0.4)" },
};

/**
 * Terminal surface. The shell is a content layer: it keeps its own dark
 * canvas in every theme so ANSI output reads the same way everywhere, while
 * the chrome around it still follows the user's theme.
 */
/**
 * Canvas behind live previews. A clearly visible, bright light stone so the
 * white app frame reads as a screen sitting on a natural surface.
 */
const CANVAS_STONE = {
  light: "#f4f1e9",
  dark: "#26241f",
} as const;

const TERMINAL_PALETTE = {
  bg: "#111214",
  fg: "#e6e6e8",
  cursor: "#e6e6e8",
  selection: "rgba(43, 147, 72, 0.35)",
  black: "#2a2a2e",
  red: "#f04438",
  green: "#12b76a",
  yellow: "#f79009",
  blue: "#2e90fa",
  magenta: "#a855f7",
  cyan: "#22d3ee",
  white: "#d4d4d8",
  brightBlack: "#52525b",
  brightRed: "#f97066",
  brightGreen: "#75e0a7",
  brightYellow: "#fdb022",
  brightBlue: "#84caff",
  brightMagenta: "#c084fc",
  brightCyan: "#67e8f9",
  brightWhite: "#fafafa",
} as const;

export function answerFontStack(font: AnswerFont): string {
  return ANSWER_FONTS.find((entry) => entry.id === font)?.stack ?? ANSWER_FONTS[0].stack;
}

/**
 * CSS variables for the chat shell. The `--rocko-*` values drive the scoped
 * chat styles, while the app tokens let shared components (buttons, menus,
 * focus rings) follow the same palette automatically.
 *
 * Token taxonomy (see docs/rocko-design-system.md):
 *   Surfaces   --rocko-bg / surface / fill / hover-fill / hover / soft
 *   Lines      --rocko-line / hairline / border / line-strong
 *   Ink ramp   --rocko-fg / ink-soft / mid-soft / mid / muted / faint / ghost
 *   Status     --rocko-success|warning|danger|info (+ -text / -tint / -border)
 *   Radii      --rocko-radius / radius-panel / radius-control / radius-field
 * Every ink/line/fill value is a mix of background+foreground, so the whole
 * chrome adapts to any preset instead of hardcoding greys.
 */
export function customizationCssVars(
  customization: ChatCustomization,
): Record<string, string> {
  const bg = customization.background;
  const fg = customization.foreground;
  const soft = mixHex(bg, fg, 0.05);
  const hover = mixHex(bg, fg, 0.03);
  const border = mixHex(bg, fg, 0.09);
  const hairline = mixHex(bg, fg, 0.065);
  const mid = mixHex(bg, fg, 0.68);
  const dark = isDarkBackground(bg);
  const status = dark ? STATUS_DARK : STATUS_LIGHT;
  const canvas = dark ? CANVAS_STONE.dark : CANVAS_STONE.light;
  return {
    "--rocko-bg": bg,
    "--rocko-editor-bg": bg,
    "--rocko-canvas": canvas,
    "--rocko-sidebar": mixHex(bg, fg, 0.015),
    "--rocko-sidebar-line": mixHex(bg, fg, 0.06),
    "--rocko-sidebar-deep": mixHex(bg, fg, 0.05),
    "--rocko-surface": customization.surface,
    "--rocko-fg": fg,
    "--rocko-ink-soft": mixHex(bg, fg, 0.86),
    "--rocko-mid-soft": mixHex(bg, fg, 0.595),
    "--rocko-mid": mid,
    "--rocko-muted": customization.muted,
    "--rocko-faint": mixHex(bg, fg, 0.42),
    "--rocko-ghost": mixHex(bg, fg, 0.26),
    "--rocko-soft": soft,
    "--rocko-hover": hover,
    "--rocko-fill": mixHex(bg, fg, 0.045),
    "--rocko-hover-fill": mixHex(bg, fg, 0.02),
    "--rocko-line": mixHex(bg, fg, 0.075),
    "--rocko-hairline": hairline,
    "--rocko-border": border,
    "--rocko-line-strong": mixHex(bg, fg, 0.1),
    "--rocko-accent": customization.accent,
    "--rocko-midnight": "#0b1830",
    "--rocko-sheen": "#ffffff",
    "--rocko-selection": "#b9dcff",
    "--rocko-answer-font": answerFontStack(customization.answerFont),
    "--rocko-answer-size": `${customization.answerSize}px`,
    "--rocko-radius": `${customization.radius}px`,
    "--rocko-radius-panel": "min(var(--rocko-radius), 17px)",
    "--rocko-radius-control": "calc(min(var(--rocko-radius), 17px) - 7px)",
    "--rocko-radius-field": "calc(min(var(--rocko-radius), 17px) - 10px)",
    "--rocko-success": status.success.base,
    "--rocko-success-text": status.success.text,
    "--rocko-success-tint": status.success.tint,
    "--rocko-success-border": status.success.border,
    "--rocko-warning": status.warning.base,
    "--rocko-warning-text": status.warning.text,
    "--rocko-warning-tint": status.warning.tint,
    "--rocko-warning-border": status.warning.border,
    "--rocko-danger": status.danger.base,
    "--rocko-danger-text": status.danger.text,
    "--rocko-danger-tint": status.danger.tint,
    "--rocko-danger-border": status.danger.border,
    "--rocko-info": status.info.base,
    "--rocko-info-text": status.info.text,
    "--rocko-info-tint": status.info.tint,
    "--rocko-info-border": status.info.border,
    "--rocko-terminal-bg": TERMINAL_PALETTE.bg,
    "--rocko-terminal-fg": TERMINAL_PALETTE.fg,
    "--rocko-terminal-cursor": TERMINAL_PALETTE.cursor,
    "--rocko-terminal-selection": TERMINAL_PALETTE.selection,
    "--rocko-terminal-black": TERMINAL_PALETTE.black,
    "--rocko-terminal-red": TERMINAL_PALETTE.red,
    "--rocko-terminal-green": TERMINAL_PALETTE.green,
    "--rocko-terminal-yellow": TERMINAL_PALETTE.yellow,
    "--rocko-terminal-blue": TERMINAL_PALETTE.blue,
    "--rocko-terminal-magenta": TERMINAL_PALETTE.magenta,
    "--rocko-terminal-cyan": TERMINAL_PALETTE.cyan,
    "--rocko-terminal-white": TERMINAL_PALETTE.white,
    "--rocko-terminal-bright-black": TERMINAL_PALETTE.brightBlack,
    "--rocko-terminal-bright-red": TERMINAL_PALETTE.brightRed,
    "--rocko-terminal-bright-green": TERMINAL_PALETTE.brightGreen,
    "--rocko-terminal-bright-yellow": TERMINAL_PALETTE.brightYellow,
    "--rocko-terminal-bright-blue": TERMINAL_PALETTE.brightBlue,
    "--rocko-terminal-bright-magenta": TERMINAL_PALETTE.brightMagenta,
    "--rocko-terminal-bright-cyan": TERMINAL_PALETTE.brightCyan,
    "--rocko-terminal-bright-white": TERMINAL_PALETTE.brightWhite,
    "--background": rgbToHslString(bg),
    "--foreground": rgbToHslString(fg),
    "--card": rgbToHslString(customization.surface),
    "--card-foreground": rgbToHslString(fg),
    "--card-fill": rgbToHslString(customization.surface),
    "--card-divider": rgbToHslString(border),
    "--popover": rgbToHslString(customization.surface),
    "--popover-foreground": rgbToHslString(fg),
    "--surface": rgbToHslString(customization.surface),
    "--surface-muted": rgbToHslString(soft),
    "--surface-subtle": rgbToHslString(soft),
    "--surface-hover": rgbToHslString(hover),
    "--surface-hover-strong": rgbToHslString(hover),
    "--stone": rgbToHslString(soft),
    "--stone-medium": rgbToHslString(border),
    "--stone-border": rgbToHslString(border),
    "--stone-hover": rgbToHslString(hover),
    "--stone-ink": rgbToHslString(mid),
    "--secondary": rgbToHslString(border),
    "--muted": rgbToHslString(soft),
    "--muted-foreground": rgbToHslString(customization.muted),
    "--fg-strong": rgbToHslString(fg),
    "--fg-default": rgbToHslString(fg),
    "--fg-soft": rgbToHslString(mixHex(bg, fg, 0.86)),
    "--fg-muted": rgbToHslString(customization.muted),
    "--fg-secondary": rgbToHslString(mid),
    "--fg-subtle": rgbToHslString(mid),
    "--fg-faint": rgbToHslString(mixHex(bg, fg, 0.42)),
    "--fg-warm": rgbToHslString(mixHex(bg, fg, 0.52)),
    "--border": rgbToHslString(border),
    "--border-subtle": rgbToHslString(border),
    "--border-strong": rgbToHslString(mixHex(bg, fg, 0.1)),
    "--input": rgbToHslString(border),
    "--toggle-on": rgbToHslString(fg),
    "--success": rgbToHslString(status.success.base),
    "--success-muted": rgbToHslString(status.success.tint),
    "--warning": rgbToHslString(status.warning.base),
    "--warning-muted": rgbToHslString(status.warning.tint),
    "--info": rgbToHslString(status.info.base),
    "--info-muted": rgbToHslString(status.info.tint),
    "--danger": rgbToHslString(status.danger.base),
    "--danger-muted": rgbToHslString(status.danger.tint),
    "--destructive": rgbToHslString(status.danger.base),
    "--destructive-foreground": "0 0% 100%",
    "--brand": rgbToHslString(customization.accent),
    "--primary": rgbToHslString(customization.accent),
    "--primary-foreground": "0 0% 100%",
    "--brand-foreground": "0 0% 100%",
    "--brand-hover": rgbToHslString(shadeHex(customization.accent, -0.14)),
    "--brand-soft": rgbToHslString(mixHex(bg, customization.accent, 0.4)),
    "--ring": rgbToHslString(customization.accent),
    "--sidebar-hairline": rgbToHslString(hairline),
  };
}

export function normalizeCustomization(
  value: Partial<ChatCustomization> | null | undefined,
): ChatCustomization {
  const source = value ?? {};
  const color = (value: unknown, fallback: string) =>
    typeof value === "string" && HEX.test(value) ? value.toLowerCase() : fallback;
  const font = ANSWER_FONTS.some((entry) => entry.id === source.answerFont)
    ? (source.answerFont as AnswerFont)
    : DEFAULT_CUSTOMIZATION.answerFont;
  return {
    background: color(source.background, DEFAULT_CUSTOMIZATION.background),
    surface: color(source.surface, DEFAULT_CUSTOMIZATION.surface),
    foreground: color(source.foreground, DEFAULT_CUSTOMIZATION.foreground),
    muted: color(source.muted, DEFAULT_CUSTOMIZATION.muted),
    accent: color(source.accent, DEFAULT_CUSTOMIZATION.accent),
    answerFont: font,
    answerSize: clamp(
      Math.round(Number(source.answerSize) || DEFAULT_CUSTOMIZATION.answerSize),
      13,
      22,
    ),
    radius: clamp(
      Math.round(Number(source.radius) || DEFAULT_CUSTOMIZATION.radius),
      8,
      32,
    ),
  };
}
