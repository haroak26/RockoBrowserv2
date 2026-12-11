/*
 * Boot splash gate. Runs synchronously during parse (classic script, placed
 * right after the splash markup) so the split auth layout is already painted
 * when the email-verification handoff lands the browser on /auth/onboarding.
 * Anywhere else the markup is removed before the first paint.
 *
 * main.tsx removes the splash once React paints the matching AuthBootScreen.
 * Keep the layout in sync with client/src/components/auth/AuthBrandPanel.tsx.
 */
(function () {
  var splash = document.getElementById("boot-splash");
  if (!splash) return;

  if (!location.pathname.startsWith("/auth/onboarding")) {
    splash.remove();
    return;
  }

  document.documentElement.setAttribute("data-boot-splash", "1");

  var year = document.getElementById("boot-splash-year");
  if (year) year.textContent = String(new Date().getFullYear());
})();
