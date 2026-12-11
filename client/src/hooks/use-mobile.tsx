import * as React from "react"

const MOBILE_BREAKPOINT = 768

function matchMobile(): boolean {
  if (typeof window === "undefined") return false
  return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`).matches
}

export function useIsMobile() {
  // Read the real viewport size on first render, defaulting to desktop made
  // phones paint the 240px sidebar for a frame before flipping to the burger
  // header on every load.
  const [isMobile, setIsMobile] = React.useState<boolean>(matchMobile)

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
    const onChange = () => setIsMobile(mql.matches)
    mql.addEventListener("change", onChange)
    onChange()
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return isMobile
}
