import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AUDIENCE_SETTINGS,
  normalizeAudienceSettings,
} from "@shared/audience";
import { healthFromReport, isDisposableAddress } from "../lib/audience/health";

test("audience settings fall back to the defaults", () => {
  assert.deepEqual(normalizeAudienceSettings(null), DEFAULT_AUDIENCE_SETTINGS);
  assert.deepEqual(normalizeAudienceSettings({}), DEFAULT_AUDIENCE_SETTINGS);
  assert.deepEqual(normalizeAudienceSettings("nope"), DEFAULT_AUDIENCE_SETTINGS);
});

test("audience settings keep partial overrides and ignore junk", () => {
  const settings = normalizeAudienceSettings({
    checkDeliverability: false,
    blockDisposable: false,
    flagRisky: "yes",
  });
  assert.equal(settings.checkDeliverability, false);
  assert.equal(settings.blockDisposable, false);
  assert.equal(settings.flagRisky, DEFAULT_AUDIENCE_SETTINGS.flagRisky);
  assert.equal(settings.enrichProfiles, DEFAULT_AUDIENCE_SETTINGS.enrichProfiles);
});

test("disposable results are never reported as deliverable", () => {
  assert.equal(
    healthFromReport({ disposable: true, state: "deliverable" }, { flagRisky: true }),
    "disposable",
  );
  assert.equal(
    healthFromReport({ disposable: true, state: "risky" }, { flagRisky: false }),
    "disposable",
  );
});

test("risky verdicts respect the flag setting", () => {
  assert.equal(
    healthFromReport({ disposable: false, state: "risky" }, { flagRisky: true }),
    "risky",
  );
  assert.equal(
    healthFromReport({ disposable: false, state: "risky" }, { flagRisky: false }),
    "unknown",
  );
  assert.equal(
    healthFromReport({ disposable: false, state: "undeliverable" }, { flagRisky: true }),
    "undeliverable",
  );
  assert.equal(
    healthFromReport({ disposable: false, state: "deliverable" }, { flagRisky: true }),
    "deliverable",
  );
  assert.equal(
    healthFromReport({ disposable: false, state: "unknown" }, { flagRisky: true }),
    "unknown",
  );
});

test("throwaway domains are detected offline", () => {
  assert.equal(isDisposableAddress("sam@mailinator.com"), true);
  assert.equal(isDisposableAddress("maya@northstar.studio"), false);
  assert.equal(isDisposableAddress("not-an-email"), false);
});
