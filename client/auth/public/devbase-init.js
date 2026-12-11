(function () {
  if (location.pathname.indexOf("/auth/devbase") !== 0) return;
  document.title = "WaitBase | Sign in";
  var description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute("content", "Sign in or create your WaitBase account.");
  var theme = document.querySelector('meta[name="theme-color"]');
  if (theme) theme.setAttribute("content", "#2E933C");
  var icons = document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]');
  for (var i = 0; i < icons.length; i += 1) {
    var icon = icons[i];
    var rel = (icon.getAttribute("rel") || "").toLowerCase();
    var href =
      rel.indexOf("apple") !== -1
        ? "https://devbase.waitimo.com/stack-apple-touch-icon.png"
        : (icon.getAttribute("href") || "").indexOf(".svg") !== -1
          ? "https://devbase.waitimo.com/stack-favicon.svg?v=14"
          : "https://devbase.waitimo.com/stack-favicon.ico?v=14";
    icon.setAttribute("href", href);
  }
})();
