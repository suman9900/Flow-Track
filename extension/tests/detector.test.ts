import assert from "node:assert/strict";
import test from "node:test";

import {
  BUNDLED_SELECTOR_MANIFEST,
  evaluateDetectorHealth,
  parseNumericText,
} from "../src/content/selectors.js";
import type { SelectorManifest } from "../src/shared/types.js";

test("evaluateDetectorHealth reports stub for unverified manifest and active for bundled manifest", () => {
  const fakeDoc = { querySelector: () => null };
  const stubManifest: SelectorManifest = {
    version: "v0-stub",
    allowed_origins: ["https://flow.google.com"],
    selectors: { status: "unverified_stub", probes: {} },
  };
  const stubReport = evaluateDetectorHealth(stubManifest, fakeDoc, "https://flow.google.com");
  assert.equal(stubReport.status, "stub");

  assert.equal(BUNDLED_SELECTOR_MANIFEST.selectors.status, "active");
  assert.ok(BUNDLED_SELECTOR_MANIFEST.selectors.probes?.generateButton);
});

test("evaluateDetectorHealth detects healthy vs degraded probes", () => {
  const manifest: SelectorManifest = {
    version: "v1-test",
    allowed_origins: ["https://flow.google.com"],
    selectors: {
      status: "active",
      probes: {
        generateButton: "[data-test-gen]",
        modelLabel: "[data-test-model]",
      },
    },
  };

  const healthyDoc = { querySelector: () => ({}) as Element };
  const healthyReport = evaluateDetectorHealth(manifest, healthyDoc, "https://flow.google.com");
  assert.equal(healthyReport.status, "healthy");
  assert.equal(healthyReport.probes.generateButton, "matched");

  const degradedDoc = {
    querySelector: (sel: string) => (sel === "[data-test-gen]" ? ({} as Element) : null),
  };
  const degradedReport = evaluateDetectorHealth(manifest, degradedDoc, "https://flow.google.com");
  assert.equal(degradedReport.status, "degraded");
  assert.equal(degradedReport.probes.generateButton, "matched");
  assert.equal(degradedReport.probes.modelLabel, "missing");
});

test("parseNumericText extracts numeric credit values safely", () => {
  assert.equal(parseNumericText("1,250 credits"), "1250");
  assert.equal(parseNumericText("25.5"), "25.5");
  assert.equal(parseNumericText("no credits shown"), null);
});
