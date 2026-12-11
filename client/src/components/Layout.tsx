import React, { useCallback, useState, useEffect, useRef } from "react";
import { Link } from "wouter";
import { AuthButton } from "@/components/AuthButton";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";

import { useUser, useLogout } from "@/hooks/use-user";
import { useAuthEnabled, useAuthLinks } from "@/hooks/use-auth-enabled";
import { CookieBar } from "./CookieBar";
import { AnimatedLogo } from "./AnimatedLogo";
import { RockoWordmark } from "./RockoWordmark";
import { Button } from "@/components/button";
import { COMPARISONS } from "@shared/comparisons";
import { cn } from "@/lib/utils";


/* Height of the hover pill, matches the sm pill buttons (Log In / Get Started). */
const NAV_PILL_H = 32;

interface LayoutProps {
  children: React.ReactNode;
  showFooter?: boolean;
  panel?: boolean;
  /** Full-bleed layout: no max-width shell, so the page spans the whole viewport. */
  fullWidth?: boolean;
  /** Custom logo asset for the header/footer (legacy, public surfaces use the Rocko wordmark). */
  logo?: string;
  /** Extra classes for the header logo image (e.g. to override its height). */
  logoClassName?: string;
  /**
   * Landing full-bleed hero: aligns the right edge of the nav tabs and
   * auth buttons with the right edge of the hero image box instead of
   * the standard content gutter.
   */
  bleedHeader?: boolean;
  /** Max-width class for header content when `fullWidth` is set (e.g. "max-w-6xl"). */
  contentWidth?: string;
  /** Show the header's bottom hairline once this element reaches the header. */
  headerDividerAfterId?: string;
  /** Custom nav tabs rendered in the header instead of the default links. */
  nav?: React.ReactNode;
  /** Center the nav in the header instead of grouping it with the auth controls. */
  navCentered?: boolean;
  /** Extra header controls (e.g. search) rendered after the nav tabs. */
  headerExtra?: React.ReactNode;
  /** Controls shown on the right side of the header, beside the auth buttons. */
  headerActions?: React.ReactNode;
  /** Hide the account/auth controls in the header and mobile menu. */
  hideAuth?: boolean;
  /** Custom brand lockup rendered in the header instead of the Rocko wordmark. */
  brand?: React.ReactNode;
  /** Where the header brand links to. Defaults to the Rocko home page. */
  homeHref?: string;
  /** Hide the mobile menu trigger for standalone product surfaces. */
  hideMobileMenu?: boolean;
  /** Optional product accent, e.g. WaitBase's blue brand. */
  theme?: "default" | "stack" | "waitimo-blue" | "waitimo-green";
  /**
   * Landing dark hero: header renders transparent over the dark hero and
   * gains its background/border only once scrolled. All inner chrome
   * (nav links, login link) switches to light-on-dark while at the top.
   */
  darkHero?: boolean;
}

export function Layout({ children, showFooter = true, panel = false, fullWidth = false, logo, logoClassName, darkHero = false, bleedHeader = false, contentWidth, nav, navCentered = false, headerExtra, headerActions, hideAuth = false, brand, homeHref = "/", hideMobileMenu = false, theme = "default", headerDividerAfterId }: LayoutProps) {
  const { data: user, isLoading: userLoading } = useUser();
  const authEnabled = useAuthEnabled();
  const { loginHref, signupHref } = useAuthLinks();
  const { data: systemStatus } = useQuery<{ overall: "operational" | "degraded" | "down" }>({
    queryKey: ["/api/system/status"],
    queryFn: async () => {
      const res = await fetch("/api/system/status");
      if (!res.ok) throw new Error("Failed to fetch status");
      return res.json();
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const operational = (systemStatus?.overall ?? "operational") === "operational";
  const logout = useLogout();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [showHeaderDivider, setShowHeaderDivider] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onScroll = () => {
      const top = document.documentElement.scrollTop;
      setScrolled(top > 0);

      if (headerDividerAfterId) {
        const sentinel = document.getElementById(headerDividerAfterId);
        const headerHeight = headerRef.current?.offsetHeight ?? 72;
        setShowHeaderDivider(
          sentinel ? sentinel.getBoundingClientRect().top <= headerHeight : top > 0,
        );
        return;
      }

      setShowHeaderDivider(top > 0);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [headerDividerAfterId]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const menu = mobileMenuRef.current;
    const selector = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusables = () =>
      Array.from(menu?.querySelectorAll<HTMLElement>(selector) ?? []);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileMenuOpen(false);
        mobileMenuButtonRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab' && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
        return;
      }
      const items = focusables();
      if (items.length === 0) return;
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'Tab') {
        if (event.shiftKey && index <= 0) {
          event.preventDefault();
          items[items.length - 1]?.focus();
        } else if (!event.shiftKey && index === items.length - 1) {
          event.preventDefault();
          items[0]?.focus();
        }
        return;
      }
      event.preventDefault();
      const next =
        event.key === 'ArrowDown'
          ? (index + 1) % items.length
          : (index - 1 + items.length) % items.length;
      items[next]?.focus();
    };

    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const raf = requestAnimationFrame(() => focusables()[0]?.focus());
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileMenuOpen]);

  const logoSrc = logo ?? "/RockoFull.png?v=15";

  const overDark = darkHero && !scrolled && !mobileMenuOpen;

  /* Ghost nav tabs: a grey pill shows while a tab is hovered and slides
     between tabs as the pointer moves. It only reacts to real pointer
     movement (mousemove), so synthetic hover events fired when the page
     swaps under a stationary cursor cannot make the pill fly around.
     Position is measured in nav space, centered on the hovered item, at the
     same height as the auth pill buttons. */
  const navRef = useRef<HTMLElement | null>(null);
  const navPillKey = useRef<string | null>(null);
  const [navPill, setNavPill] = useState<{ left: number; width: number; top: number } | null>(null);
  const [navPillShown, setNavPillShown] = useState(false);

  const measureNavPill = useCallback((key: string | null) => {
    if (key === navPillKey.current) return;
    navPillKey.current = key;
    const nav = navRef.current;
    const el = key ? nav?.querySelector<HTMLElement>(`[data-nav="${key}"]`) : null;
    if (!nav || !el || el.offsetWidth === 0) {
      setNavPillShown(false);
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    setNavPill({
      left: rect.left - navRect.left,
      width: rect.width,
      top: rect.top - navRect.top + rect.height / 2 - NAV_PILL_H / 2,
    });
    setNavPillShown(true);
  }, []);

  const desktopNav = (
    <nav
      ref={navRef}
      className="relative flex items-center gap-0.5"
      onMouseLeave={() => measureNavPill(null)}
    >
      {/* Hidden via `display` so transitions never run on the first
          appearance, the pill pops in place and only slides between
          tabs while it is already visible. */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute h-8 rounded-full transition-[left,width,top] duration-200 ease-out",
          navPillShown ? "block" : "hidden",
          overDark ? "bg-white/10" : "bg-[hsl(var(--stone))]",
        )}
        style={{
          left: navPill?.left ?? 0,
          width: navPill?.width ?? 0,
          top: navPill?.top ?? 0,
        }}
      />
      {nav ?? [
        { key: "product", label: "Product", href: "/product" },
        { key: "connectors", label: "Connectors", href: "/connectors" },
        { key: "pricing", label: "Pricing", href: "/pricing" },
      ].map(({ key, label, href }) => (
        <Link
          key={label}
          href={href}
          data-nav={key}
          onMouseMove={() => measureNavPill(key)}
          className={cn("relative inline-flex h-8 items-center text-[14px] font-medium px-3 leading-none transition-colors hover:opacity-80", overDark ? "text-white/80 hover:text-white" : "text-foreground")}
        >
          {label}
        </Link>
      ))}
      {headerExtra}

    </nav>
  );

  const headerContent = (
    <header
      ref={headerRef}
      className={cn(
        "w-full h-16 md:h-[72px] z-40 sticky top-0 flex items-center border-b transition-[background-color,border-color,backdrop-filter] duration-300",
        scrolled ? "bg-white/30 backdrop-blur-md" : "bg-background",
        showHeaderDivider
          ? "border-border shadow-[0_1px_12px_rgb(15_23_42/0.04)]"
          : "border-transparent",
        overDark && "bg-[#07090f]/30 backdrop-blur-md border-transparent",
        panel && "border-border",
      )}
    >
      <div className={cn(
        "relative overflow-x-clip flex items-center justify-between w-full",
        !fullWidth && "max-w-[1280px] mx-auto",
        fullWidth && contentWidth && cn("mx-auto", contentWidth),
        bleedHeader
          ? "pl-1.5 sm:pl-2 md:pl-3 pr-1.5 sm:pr-2 md:pr-3"
          : "px-6 md:px-10",
      )}>
        <Link
          href={homeHref}
          aria-label={theme === "stack" ? "WaitBase home" : "Rocko home"}
          className={cn("flex items-center shrink-0 min-w-0", bleedHeader && "ml-3")}
        >
          {brand ? (
            brand
          ) : logo ? (
            <AnimatedLogo className={cn("h-[24px] md:h-[32px] shrink-0", logoClassName)} />
          ) : (
            <RockoWordmark
              tone={overDark ? "inverse" : "default"}
              className="shrink-0 text-[26px] md:text-[21px]"
            />
          )}
        </Link>
 
        {navCentered && (
          <div className="pointer-events-none absolute inset-x-0 top-1/2 hidden -translate-y-1/2 justify-center md:flex">
            <div className="pointer-events-auto">{desktopNav}</div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5">
          <div className="hidden md:flex items-center gap-3.5">
            {!navCentered && desktopNav}
            {headerActions}

            {!hideAuth && (
              <>
                <span
                  aria-hidden
                  className={cn(
                    "h-4 w-px shrink-0 rounded-full",
                    overDark ? "bg-white/25" : "bg-border",
                  )}
                />

                {!authEnabled ? (
                  <Link href="/auth/unavailable" className="inline-flex">
                    <Button design="pill" size="sm" className={overDark ? "bg-white text-black hover:bg-white/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]" : undefined}>Auth Unavailable</Button>
                  </Link>
                ) : user ? (
                  <Link href="/workspaces/home" className="inline-flex">
                    <Button design="pill" size="sm" className={overDark ? "bg-white text-black hover:bg-white/90" : undefined}>My Account</Button>
                  </Link>
                ) : !userLoading ? (
                  <div className="flex items-center gap-2">
                    <AuthButton href={loginHref} design="pill-secondary" size="sm" className={overDark ? "bg-white/10 text-white hover:bg-white/15" : undefined}>Log In</AuthButton>
                    <AuthButton href={signupHref} design="pill" size="sm" className={overDark ? "bg-white text-black hover:bg-white/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]" : undefined}>Get Started</AuthButton>
                  </div>
                ) : null}
              </>
            )}
          </div>
          <div className="md:hidden flex items-center gap-2">
            {headerActions}
            {!hideAuth && (!authEnabled ? (
              <Link href="/auth/unavailable" className="inline-flex">
                <Button design="pill" size="xs" className={overDark ? "bg-white text-black hover:bg-white/90" : undefined}>Auth Unavailable</Button>
              </Link>
            ) : !user && !userLoading ? (
              <AuthButton href={signupHref} design="pill" size="xs" className={overDark ? "bg-white text-black hover:bg-white/90" : undefined}>Get Started</AuthButton>
            ) : null)}
            {!hideMobileMenu && (
              <button
                ref={mobileMenuButtonRef}
                className={cn(
                  "flex items-center justify-center w-8 h-8 rounded-lg transition-colors bg-none border-none",
                  overDark ? "text-white hover:bg-white/10" : "text-foreground hover:bg-surface-hover",
                )}
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-site-menu"
              >
                <div className="relative w-4 h-[10px] flex flex-col justify-between">
                  <span
                    className="block w-4 h-[2px] bg-current rounded-full transition-transform duration-300 ease-out origin-center"
                    style={{
                      transform: mobileMenuOpen
                        ? "translateY(4px) rotate(45deg)"
                        : "translateY(0) rotate(0deg)",
                    }}
                  />
                  <span
                    className="block w-4 h-[2px] bg-current rounded-full transition-transform duration-300 ease-out origin-center"
                    style={{
                      transform: mobileMenuOpen
                        ? "translateY(-4px) rotate(-45deg)"
                        : "translateY(0) rotate(0deg)",
                    }}
                  />
                </div>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );

  const mobileMenuContent = !hideMobileMenu && mobileMenuOpen && (
    <div
      ref={mobileMenuRef}
      id="mobile-site-menu"
      role="dialog"
      aria-modal="true"
      aria-label="Site menu"
      className="fixed left-0 right-0 bottom-0 z-50 md:hidden flex flex-col bg-background"
      style={{ top: "4rem" }}
    >
      <div className="flex-1 flex flex-col overflow-y-auto px-6 pt-4 pb-6">
        <nav className="flex flex-col flex-1">
          <div>
            {[
              { label: "Product", href: "/product" },
              { label: "Connectors", href: "/connectors" },
              { label: "Pricing", href: "/pricing" },
              { label: "Announcements", href: "/announcements" },
              { label: "Changelog", href: "/changelog" },
            ].map(({ label, href }) => (
              <div key={label}>
                <Link
                  href={href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between py-3.5 text-[15px] font-medium text-foreground border-b border-border"
                >
                  {label}
                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                </Link>
              </div>
            ))}
            {!hideAuth && authEnabled && user && (
              <div>
                <Link
                  href="/workspaces/home"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between py-3.5 text-[15px] font-medium text-foreground border-b border-border"
                >
                  My Account
                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                </Link>
              </div>
            )}
          </div>
          {!hideAuth && (
            <div className="mt-auto pt-8">
              {!authEnabled ? (
                <Link href="/auth/unavailable" onClick={() => setMobileMenuOpen(false)} className="block">
                  <Button design="pill" size="sm" className="w-full max-md:h-10 max-md:px-5 max-md:text-[16px]">
                    Auth Unavailable
                  </Button>
                </Link>
              ) : user ? (
                <Button
                  onClick={() => { logout.mutate(); setMobileMenuOpen(false); }}
                  className="w-full"
                >
                  Sign out
                </Button>
              ) : (
                <div className="flex flex-row gap-2">
                  <AuthButton
                    href={loginHref}
                    wrapperClassName="flex-1"
                    onNavigate={() => setMobileMenuOpen(false)}
                    design="pill-secondary"
                    size="sm"
                    className="w-full max-md:h-10 max-md:px-5 max-md:text-[16px]"
                  >
                    Log In
                  </AuthButton>
                  <AuthButton
                    href={signupHref}
                    wrapperClassName="flex-1"
                    onNavigate={() => setMobileMenuOpen(false)}
                    design="pill"
                    size="sm"
                    className="w-full max-md:h-10 max-md:px-5 max-md:text-[16px]"
                  >
                    Get Started
                  </AuthButton>
                </div>
              )}
            </div>
          )}
        </nav>
      </div>
    </div>
  );

  return (
    <div
      className={cn(
        "min-h-screen flex flex-col bg-background",
        theme === "stack" && "stack-theme",
        theme === "waitimo-blue" && "waitimo-blue",
        theme === "waitimo-green" && "waitimo-green",
      )}
    >
      {panel || fullWidth ? (
        <div className={cn("flex-1 flex flex-col w-full bg-background", !fullWidth && "max-w-[1280px] mx-auto")}>
          {headerContent}
          {mobileMenuContent}
          <main className="flex-1 w-full lds-marketing-main">
            {children}
          </main>
        </div>
      ) : (
        <>
          {headerContent}
          {mobileMenuContent}
          <main className="flex-1 w-full bg-background lds-marketing-main">
            {children}
          </main>
        </>
      )}

      {showFooter && (
        <footer className="mt-auto bg-background">
          <div
            className={cn(
              "w-full px-6 md:px-10 border-t",
              fullWidth ? "max-w-6xl mx-auto" : "max-w-[1280px] mx-auto",
            )}
            style={{ borderColor: 'hsl(var(--surface-hover))' }}
          >
            <div className="pt-10 md:pt-12 pb-16 md:pb-20">
              {/* ── Top: brand + link columns ── */}
              <div className="grid grid-cols-2 lg:grid-cols-[repeat(14,minmax(0,1fr))] gap-x-6 gap-y-12">
                <div className="col-span-2 lg:col-span-4 lg:pr-14">
                  <Link href="/" aria-label={theme === "stack" ? "WaitBase home" : "Rocko home"} className="inline-flex items-center gap-2">
                    {logo ? (
                      <img src={logoSrc} alt="Rocko" height={24} className="h-6 w-auto shrink-0" />
                    ) : (
                      <RockoWordmark className="text-[23px]" />
                    )}
                  </Link>
                  <p className="mt-6 max-w-sm text-[13.5px] text-fg-muted font-medium leading-[1.75]">
                    Rocko is the launch and feedback layer for developer products. Collect
                    your first members with a waitlist, then keep them with feedback, roadmap
                    and releases.
                  </p>
                  <div className="mt-7 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <a
                        href="https://status.askrocko.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group inline-flex items-center gap-2"
                      >
                        <span className="relative flex h-1.5 w-1.5 items-center justify-center">
                          {operational && (
                            <span className="absolute inline-flex h-full w-full rounded-full bg-success opacity-50 motion-safe:animate-ping" />
                          )}
                          <span
                            className={cn(
                              "relative inline-flex h-1.5 w-1.5 rounded-full",
                              operational ? "bg-success" : "bg-warning",
                            )}
                          />
                        </span>
                        <span className="text-[11.5px] font-medium text-fg-subtle transition-colors group-hover:text-foreground">
                          {operational ? "Systems Operational" : "Degraded"}
                        </span>
                      </a>
                      <span className="text-[11.5px] font-medium text-fg-subtle">
                        Proudly built in the United Kingdom
                      </span>
                    </div>
                    <span className="text-[11.5px] font-medium text-fg-subtle">
                      &copy; {new Date().getFullYear()} Rocko. All rights reserved.
                    </span>
                  </div>
                </div>

                {[
                  {
                    heading: "Product",
                    links: [
                      ["Features", "/product"],
                      ["Arc", "#"],
                      ["Connectors", "/connectors"],
                      ["Pricing", "/pricing"],
                    ],
                  },
                  {
                    heading: "Resources",
                    links: [
                      ["Documentation", "/docs"],
                      ["MCP", "/docs/mcp"],
                      ["API", "/docs/api"],
                      ["For AI", "/ai"],
                    ],
                  },
                  {
                    heading: "Comparisons",
                    links: COMPARISONS.map(
                      (comparison) =>
                        [`${comparison.competitor} Comparison`, `/compare/${comparison.slug}`] as [
                          string,
                          string,
                        ],
                    ),
                  },
                  {
                    heading: "Company",
                    links: [
                      ["Contact", "/contact"],
                      ["Brand", "/brand"],
                      ["Announcements", "/announcements"],
                      ["Changelog", "/changelog"],
                      ["Status", "https://status.askrocko.com"],
                    ],
                  },
                  {
                    heading: "Legal",
                    links: [["Privacy Policy", "/privacy"], ["Terms of Service", "/terms"], ["Subprocessors", "/subprocessors"]],
                  },
                ].map(({ heading, links }) => (
                  <div
                    key={heading}
                    className={cn(
                      heading === "Comparisons"
                        ? "col-span-2 lg:col-span-2"
                        : "col-span-1 lg:col-span-2",
                    )}
                  >
                    <h3 className="lds-section-title">{heading}</h3>
                    <nav className="mt-5 flex flex-col gap-3.5">
                      {links.map(([label, href]) => (
                        href === "#" ? (
                          <span key={label} className="text-[13.5px] text-foreground/75 font-medium">
                            {label}
                          </span>
                        ) : href.startsWith('https://') ? (
                          <a key={label} href={href} target="_blank" rel="noopener noreferrer" className="text-[13.5px] text-foreground/75 font-medium hover:text-foreground transition-colors">
                            {label}
                          </a>
                        ) : (
                          <Link key={label} href={href} className="text-[13.5px] text-foreground/75 font-medium hover:text-foreground transition-colors">
                            {label}
                          </Link>
                        )
                      ))}
                    </nav>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </footer>
      )}

      <CookieBar />
    </div>
  );
}
