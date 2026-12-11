import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";

export default {
  darkMode: ["class"],
  content: [
    "./client/index.html",
    "./client/auth/index.html",
    "./client/tenant/index.html",
    "./client/src/**/*.{js,jsx,ts,tsx}",
  ],
  theme: {
    extend: {
      borderRadius: {
        sm: "6px",
        md: "10px",
        lg: "14px",
        xl: "18px",
        "2xl": "22px",
        "3xl": "26px",
      },
      fontSize: {
        meta: ["12px", { lineHeight: "16px" }],
        body: ["14px", { lineHeight: "20px" }],
        section: ["16px", { lineHeight: "24px" }],
        title: ["20px", { lineHeight: "28px" }],
        "title-lg": ["24px", { lineHeight: "32px" }],
        display: ["32px", { lineHeight: "40px" }],
      },
      colors: {
        brand: {
          DEFAULT: "hsl(var(--brand) / <alpha-value>)",
          foreground: "hsl(var(--brand-foreground) / <alpha-value>)",
        },
        blue: {
          DEFAULT: "hsl(var(--blue) / <alpha-value>)",
          muted: "hsl(var(--blue-muted) / <alpha-value>)",
          border: "hsl(var(--blue-border) / <alpha-value>)",
          hover: "hsl(var(--blue-hover) / <alpha-value>)",
        },
        background: "hsl(var(--background) / <alpha-value>)",
        page: "hsl(var(--page-bg) / <alpha-value>)",
        foreground: "hsl(var(--foreground) / <alpha-value>)",
        border: "hsl(var(--border) / <alpha-value>)",
        input: "hsl(var(--input) / <alpha-value>)",
        card: {
          DEFAULT: "hsl(var(--card) / <alpha-value>)",
          foreground: "hsl(var(--card-foreground) / <alpha-value>)",
          border: "hsl(var(--card-border) / <alpha-value>)",
        },
        popover: {
          DEFAULT: "hsl(var(--popover) / <alpha-value>)",
          foreground: "hsl(var(--popover-foreground) / <alpha-value>)",
          border: "hsl(var(--popover-border) / <alpha-value>)",
        },
        primary: {
          DEFAULT: "hsl(var(--primary) / <alpha-value>)",
          foreground: "hsl(var(--primary-foreground) / <alpha-value>)",
          border: "var(--primary-border)",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary) / <alpha-value>)",
          foreground: "hsl(var(--secondary-foreground) / <alpha-value>)",
          border: "var(--secondary-border)",
        },
        muted: {
          DEFAULT: "hsl(var(--muted) / <alpha-value>)",
          foreground: "hsl(var(--muted-foreground) / <alpha-value>)",
          border: "var(--muted-border)",
        },
        accent: {
          DEFAULT: "hsl(var(--accent) / <alpha-value>)",
          foreground: "hsl(var(--accent-foreground) / <alpha-value>)",
          border: "var(--accent-border)",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive) / <alpha-value>)",
          foreground: "hsl(var(--destructive-foreground) / <alpha-value>)",
          border: "var(--destructive-border)",
        },
        ring: "hsl(var(--ring) / <alpha-value>)",
        surface: "hsl(var(--surface) / <alpha-value>)",
        "surface-hover": "hsl(var(--surface-hover) / <alpha-value>)",
        "surface-hover-strong": "hsl(var(--surface-hover-strong) / <alpha-value>)",
        "surface-active": "hsl(var(--surface-active) / <alpha-value>)",
        "surface-muted": "hsl(var(--surface-muted) / <alpha-value>)",
        "surface-subtle": "hsl(var(--surface-subtle) / <alpha-value>)",
        "surface-deep": "hsl(var(--surface-deep) / <alpha-value>)",
        "sidebar-bg": "hsl(var(--sidebar-bg) / <alpha-value>)",
        "sidebar-hover": "hsl(var(--sidebar-hover) / <alpha-value>)",
        "sidebar-hairline": "hsl(var(--sidebar-hairline) / <alpha-value>)",
        "auth-panel": "hsl(var(--auth-panel-bg) / <alpha-value>)",
        charcoal: "hsl(var(--charcoal) / <alpha-value>)",
        "brand-charcoal": "hsl(var(--brand-charcoal) / <alpha-value>)",
        "border-subtle": "hsl(var(--border-subtle) / <alpha-value>)",
        "border-strong": "hsl(var(--border-strong) / <alpha-value>)",
        "fg-strong": "hsl(var(--fg-strong) / <alpha-value>)",
        "fg-soft": "hsl(var(--fg-soft) / <alpha-value>)",
        "fg-muted": "hsl(var(--fg-muted) / <alpha-value>)",
        "fg-secondary": "hsl(var(--fg-secondary) / <alpha-value>)",
        "fg-subtle": "hsl(var(--fg-subtle) / <alpha-value>)",
        "fg-faint": "hsl(var(--fg-faint) / <alpha-value>)",
        "fg-warm": "hsl(var(--fg-warm) / <alpha-value>)",
        "fg-heading-muted": "hsl(var(--fg-heading-muted) / <alpha-value>)",
        "toggle-on": "hsl(var(--toggle-on) / <alpha-value>)",
        success: "hsl(var(--success) / <alpha-value>)",
        warning: "hsl(var(--warning) / <alpha-value>)",
        danger: "hsl(var(--danger) / <alpha-value>)",
        info: "hsl(var(--info) / <alpha-value>)",
        chart: {
          "1": "hsl(var(--chart-1) / <alpha-value>)",
          "2": "hsl(var(--chart-2) / <alpha-value>)",
          "3": "hsl(var(--chart-3) / <alpha-value>)",
          "4": "hsl(var(--chart-4) / <alpha-value>)",
          "5": "hsl(var(--chart-5) / <alpha-value>)",
        },
        sidebar: {
          ring: "hsl(var(--sidebar-ring) / <alpha-value>)",
          DEFAULT: "hsl(var(--sidebar) / <alpha-value>)",
          foreground: "hsl(var(--sidebar-foreground) / <alpha-value>)",
          border: "hsl(var(--sidebar-border) / <alpha-value>)",
        },
        "sidebar-primary": {
          DEFAULT: "hsl(var(--sidebar-primary) / <alpha-value>)",
          foreground: "hsl(var(--sidebar-primary-foreground) / <alpha-value>)",
          border: "var(--sidebar-primary-border)",
        },
        "sidebar-accent": {
          DEFAULT: "hsl(var(--sidebar-accent) / <alpha-value>)",
          foreground: "hsl(var(--sidebar-accent-foreground) / <alpha-value>)",
          border: "var(--sidebar-accent-border)",
        },
        status: {
          online: "rgb(34 197 94)",
          away: "rgb(245 158 11)",
          busy: "rgb(239 68 68)",
          offline: "rgb(156 163 175)",
        },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        serif: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)"],
      },
      spacing: {
        sidebar: "260px",
        "page-max": "1060px",
        "page-narrow": "720px",
        "header-h": "56px",
      },
      maxWidth: {
        page: "1060px",
        "page-narrow": "720px",
      },
      boxShadow: {
        xs: "0 1px 2px 0 rgba(0, 0, 0, 0.04)",
        floating: "0 2px 16px 0 rgba(0,0,0,0.06)",
        // Rocko design system shadows. ambient lifts interactive shells
        // (composers, cards with hover), float is for anchored layers (search
        // palettes, popovers sheets), modal for centered dialogs.
        "rocko-ambient": "0 2px 10px 0 rgba(0,0,0,0.05)",
        "rocko-float": "0 16px 40px 0 rgba(0,0,0,0.14)",
        "rocko-modal": "0 18px 60px 0 rgba(0,0,0,0.16)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        // Bell swing: small side-to-side rotation pivoting at the icon top.
        "bell-ring": {
          "0%, 100%": { transform: "rotate(0deg)" },
          "15%": { transform: "rotate(12deg)" },
          "30%": { transform: "rotate(-10deg)" },
          "45%": { transform: "rotate(8deg)" },
          "60%": { transform: "rotate(-6deg)" },
          "75%": { transform: "rotate(3deg)" },
        },
        // Unvote: the arrow turns over, then settles back pointing up.
        "upvote-flip": {
          "0%": { transform: "rotate(0deg)" },
          "35%": { transform: "rotate(180deg)" },
          "65%": { transform: "rotate(180deg)" },
          "100%": { transform: "rotate(360deg)" },
        },
        // Upvote count: the new number pops up into the pill.
        "upvote-count": {
          "0%": { transform: "translateY(55%)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
        "favicon-pop": {
          "0%": { transform: "translateY(3px) scale(0.86)", opacity: "0", filter: "blur(2px)" },
          "60%": { transform: "translateY(0) scale(1.03)", opacity: "1", filter: "blur(0)" },
          "100%": { transform: "translateY(0) scale(1)", opacity: "1", filter: "blur(0)" },
        },
        // Block wave: each block fades in and out in place. A staggered delay
        // carries the twinkle across the grid, so the ribbon keeps its shape
        // while individual cells sparkle.
        "block-wave": {
          "0%, 100%": { opacity: "0.16" },
          "38%, 62%": { opacity: "1" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "bell-ring": "bell-ring 0.5s cubic-bezier(0.36, 0.07, 0.19, 0.97)",
        "upvote-flip": "upvote-flip 0.6s cubic-bezier(0.45, 0, 0.25, 1)",
        "upvote-count": "upvote-count 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
        "favicon-pop": "favicon-pop 340ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "block-wave": "block-wave 5.8s ease-in-out infinite",
        // Rocko menu entrances: composer menus fuse upward to their anchor,
        // generic dropdowns settle downward from their trigger.
        "composer-menu-in": "composerMenuIn 180ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "dropdown-in": "dropdownIn 180ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "rocko-modal-in": "composerMenuIn 220ms cubic-bezier(0.22, 1, 0.36, 1) both",
      },
      ringWidth: {
        3: "3px",
      },
      transitionDuration: {
        450: "450ms",
        // Settings gear quarter-turn: slow enough to read as a deliberate spin.
        turn: "800ms",
        // Drawer close/swipe animation, driven by Base UI swipe strength.
        "drawer-close": "calc(var(--drawer-swipe-strength, 1) * 400ms)",
      },
      transitionTimingFunction: {
        drawer: "cubic-bezier(0.32, 0.72, 0, 1)",
        spring: "cubic-bezier(0.22, 1, 0.36, 1)",
        panel: "cubic-bezier(0.45, 1.005, 0, 1.005)",
        // Ease-out for the gear spin: it visibly moves from the first frame
        // and settles gently, so the turn never reads as a delayed start.
        turn: "cubic-bezier(0.33, 1, 0.68, 1)",
      },
    },
  },
  plugins: [
    require("tailwindcss-animate"),
    require("@tailwindcss/typography"),
    plugin(function ({ matchVariant, addVariant }) {
      // ── Tailwind v4-style dynamic variants used by the base-nova (shadcn preset b0)
      //    base components in client/src/components/base ────────────────────────────
      addVariant("data-open", '&:where([data-state="open"], [data-open]:not([data-open="false"]))');
      addVariant("data-closed", '&:where([data-state="closed"], [data-closed]:not([data-closed="false"]))');
      addVariant("data-checked", '&:where([data-state="checked"], [data-checked]:not([data-checked="false"]))');
      addVariant("data-unchecked", '&:where([data-state="unchecked"], [data-unchecked]:not([data-unchecked="false"]))');
      addVariant("data-selected", '&:where([data-selected="true"])');
      addVariant("data-disabled", '&:where([data-disabled="true"], [data-disabled]:not([data-disabled="false"]))');
      addVariant("data-active", '&:where([data-state="active"], [data-active]:not([data-active="false"]))');
      addVariant("data-horizontal", '&:where([data-orientation="horizontal"])');
      addVariant("data-vertical", '&:where([data-orientation="vertical"])');
      addVariant("data-inset", "&:where([data-inset])");
      addVariant("data-popup-open", "&:where([data-popup-open])");
      addVariant("data-placeholder", "&:where([data-placeholder])");
      addVariant("data-ending-style", "&:where([data-ending-style])");
      addVariant("data-starting-style", "&:where([data-starting-style])");
      addVariant("data-swiping", "&:where([data-swiping])");
      addVariant("data-nested-drawer-open", "&:where([data-nested-drawer-open])");
      addVariant("data-nested-drawer-swiping", "&:where([data-nested-drawer-swiping])");
      addVariant("data-snap-points", "&:where([data-snap-points])");
      addVariant("not-last", "&:not(:last-child)");
      matchVariant("has-data", (value) => `&:has([data-${value}])`);
      matchVariant("has-aria", (value) => `&:has([aria-${value}])`);
      matchVariant("in-data", (value) => `&:is([data-${value}] *)`);
      matchVariant("not-data", (value) => `&:not([data-${value}])`);
      matchVariant("not", (value) => `&:not(${value})`);
      matchVariant(
        "group-has-data",
        (value, { modifier }) => `:merge(.group\\/${modifier}):has([data-${value}]) &`
      );
    }),
  ],
} satisfies Config;
