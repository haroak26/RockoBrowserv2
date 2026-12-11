import { useMemo } from "react";
import { WaitlistRenderer } from "@/components/waitlist/Renderer";
import { mockWaitlistConfig, MOCK_WAITLIST_COUNT } from "@/lib/waitlist-mock";
import { FittedScreen } from "../Frame";

/** The real public waitlist page (Classic template), rendered in preview mode. */
export default function SignupPreview() {
  const config = useMemo(() => {
    const next = mockWaitlistConfig("round");
    // Hero only, keeps the preview focused on the signup card. The hero band
    // uses the brand green so the page contrasts with the surrounding panel.
    next.sections = [];
    next.brand.background = "#2E933C";
    return next;
  }, []);

  return (
    <FittedScreen designWidth={1000}>
      <WaitlistRenderer
        config={config}
        slug="feature-signup"
        count={MOCK_WAITLIST_COUNT}
        preview
      />
    </FittedScreen>
  );
}
