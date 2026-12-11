import test from "node:test";
import assert from "node:assert/strict";
import { updateWidgetSubmissionSchema, widgetSubmissionSchema } from "@shared/schema";
import {
  absoluteWidgetAssetUrl,
  defaultWidgetConfig,
  hexToHslParts,
  normalizeWidgetConfig,
  normalizeWidgetHex,
  widgetAccentCss,
  widgetConfigsEqual,
  widgetEmbedSnippet,
  WIDGET_DEFAULT_ACCENT,
  WIDGET_DEFAULT_TITLE,
  WIDGET_JOIN_MAX_WAITLISTS,
  WIDGET_SUBTITLE_MAX,
} from "@shared/widget";

test("widget asset URLs resolve against the Rocko origin", () => {
  assert.equal(
    absoluteWidgetAssetUrl("/api/objects/project-logos/acme.png", "https://askrocko.com"),
    "https://askrocko.com/api/objects/project-logos/acme.png",
  );
  assert.equal(
    absoluteWidgetAssetUrl("api/objects/logo.png", "https://askrocko.com/"),
    "https://askrocko.com/api/objects/logo.png",
  );
  assert.equal(
    absoluteWidgetAssetUrl("https://cdn.example.com/logo.png", "https://askrocko.com"),
    "https://cdn.example.com/logo.png",
  );
  assert.equal(absoluteWidgetAssetUrl("  ", "https://askrocko.com"), null);
});

test("widget config defaults match the shipped widget copy", () => {
  const config = defaultWidgetConfig();
  assert.equal(config.title, WIDGET_DEFAULT_TITLE);
  assert.equal(config.accentColor, null);
  assert.equal(WIDGET_DEFAULT_ACCENT, "#000000");
  assert.equal(config.position, "right");
  assert.equal(config.launcherMode, "icon");
  assert.equal(config.launcherIcon, "chat");
  assert.ok(config.placeholder.length > 0);
});

test("widget config normalization clamps, trims and falls back", () => {
  const normalized = normalizeWidgetConfig({
    title: "  Share   your   thoughts  ",
    subtitle: "x".repeat(WIDGET_SUBTITLE_MAX + 200),
    placeholder: "   ",
    accentColor: "#F97316",
    position: "middle",
    launcherMode: "banner",
    launcherIcon: "rocket",
  });
  assert.equal(normalized.title, "Share your thoughts");
  assert.equal(normalized.subtitle.length, WIDGET_SUBTITLE_MAX);
  assert.equal(normalized.placeholder, defaultWidgetConfig().placeholder);
  assert.equal(normalized.accentColor, "#f97316");
  assert.equal(normalized.position, "right");
  assert.equal(normalized.launcherMode, "icon");
  assert.equal(normalized.launcherIcon, "chat");
});

test("widget join settings default off and de-duplicate the selection", () => {
  const defaults = defaultWidgetConfig();
  assert.equal(defaults.joinEnabled, false);
  assert.deepEqual(defaults.joinWaitlistIds, []);

  const normalized = normalizeWidgetConfig({
    joinEnabled: true,
    joinWaitlistIds: ["b", "a", "a", "", "c", "d", "e", "f"],
  });
  assert.equal(normalized.joinEnabled, true);
  assert.equal(normalized.joinWaitlistIds.length, WIDGET_JOIN_MAX_WAITLISTS);
  assert.deepEqual(normalized.joinWaitlistIds, ["a", "b", "c", "d", "e"]);
});

test("widget config equality ignores unnormalized input", () => {
  const stored = defaultWidgetConfig();
  assert.equal(widgetConfigsEqual(stored, { ...stored, title: `  ${stored.title}  ` }), true);
  assert.equal(widgetConfigsEqual(stored, { ...stored, joinEnabled: true }), false);
});

test("widget hex colors normalize shorthand and reject junk", () => {
  assert.equal(normalizeWidgetHex("#abc"), "#aabbcc");
  assert.equal(normalizeWidgetHex("#E71D36"), "#e71d36");
  assert.equal(normalizeWidgetHex("e71d36"), null);
  assert.equal(normalizeWidgetHex("#12345"), null);
  assert.equal(normalizeWidgetHex(42), null);
});

test("hex to HSL parts feeds the design tokens", () => {
  assert.equal(hexToHslParts("#ff0000"), "0 100% 50%");
  assert.equal(hexToHslParts("#000000"), "0 0% 0%");
  assert.equal(hexToHslParts("#ffffff"), "0 0% 100%");
  assert.equal(hexToHslParts("nope"), null);
});

test("accent override CSS darkens the hover shade and keeps the brand ramp", () => {
  const css = widgetAccentCss("#e71d36");
  assert.match(css, /--brand:353 81% 51%/);
  assert.match(css, /--brand-hover:353 81% 43%/);
  assert.match(css, /--brand-muted:353 81% 51% \/ 0\.1/);
  assert.equal(widgetAccentCss(null), "");
  assert.equal(widgetAccentCss("#zzz"), "");
});

test("embed snippet carries the key and script URL", () => {
  const snippet = widgetEmbedSnippet("https://askrocko.com/widget.js", "wk_abc123");
  assert.equal(
    snippet,
    '<script src="https://askrocko.com/widget.js" data-widget-key="wk_abc123" async></script>',
  );
});

test("public submissions require a message and trim the stack chip", () => {
  const parsed = widgetSubmissionSchema.parse({
    stack: "  Bug  ",
    title: "  Saving breaks  ",
    message: "  It broke  ",
    anonymous: true,
  });
  assert.equal(parsed.stack, "Bug");
  assert.equal(parsed.title, "Saving breaks");
  assert.equal(parsed.message, "It broke");
  assert.equal(parsed.anonymous, true);
  assert.equal(widgetSubmissionSchema.safeParse({ message: "   " }).success, false);
  assert.equal(
    widgetSubmissionSchema.safeParse({ message: "ok", stack: "x".repeat(80) }).success,
    false,
  );
  assert.equal(
    widgetSubmissionSchema.safeParse({ message: "ok", title: "x".repeat(141) }).success,
    false,
  );
});

test("submission updates accept only new or triaged", () => {
  assert.equal(updateWidgetSubmissionSchema.safeParse({ status: "new" }).success, true);
  assert.equal(
    updateWidgetSubmissionSchema.safeParse({ status: "triaged", projectId: "p1" }).success,
    true,
  );
  assert.equal(updateWidgetSubmissionSchema.safeParse({ status: "done" }).success, false);
  assert.equal(updateWidgetSubmissionSchema.safeParse({}).success, false);
});
