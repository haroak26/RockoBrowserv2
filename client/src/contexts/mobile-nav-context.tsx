import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

type MobileDrawer = "context" | "account" | null;

type MobileNavState = {
  mobileDrawer: MobileDrawer;
  setMobileDrawer: (drawer: MobileDrawer) => void;
};

const MobileNavContext = createContext<MobileNavState | null>(null);

/**
 * Drawer state lives above the router: the app shell remounts when the route
 * changes, and keeping this here prevents navigation from closing the drawer.
 */
export function MobileNavProvider({ children }: { children: ReactNode }) {
  const [mobileDrawer, setMobileDrawer] = useState<MobileDrawer>(null);
  const value = useMemo(() => ({ mobileDrawer, setMobileDrawer }), [mobileDrawer]);
  return <MobileNavContext.Provider value={value}>{children}</MobileNavContext.Provider>;
}

export function useMobileNav(): MobileNavState {
  const value = useContext(MobileNavContext);
  if (!value) throw new Error("useMobileNav must be used inside MobileNavProvider");
  return value;
}
