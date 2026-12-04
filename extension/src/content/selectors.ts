import type { DetectorHealthReport, SelectorManifest } from "../shared/types.js";

export interface FlowSelectorProbes {
  generateButton?: string;
  modelLabel?: string;
  modeLabel?: string;
  creditQuoteBadge?: string;
  balanceBadge?: string;
  resultContainer?: string;
  resultCardPending?: string;
  resultCardCompleted?: string;
  resultCardFailed?: string;
}

/**
 * Bundled selector manifest verified from live https://flow.google.com/ DOM inspection.
 * Remote updates from /api/v1/extension/config override this manifest without reinstalling.
 */
export const BUNDLED_SELECTOR_MANIFEST: SelectorManifest = {
  version: "v1-flow-2026-12",
  allowed_origins: ["https://flow.google.com", "https://labs.google"],
  selectors: {
    status: "active",
    note: "Verified Start generation button, flow-credit-cost-label, settings-trigger-button, and flow-account-panel .credits-count.",
    probes: {
      generateButton: 'flow-generate-icon-button button[aria-label="Start generation"], button.generate-icon-button',
      modelLabel: 'button[aria-label="Settings trigger"], button.settings-trigger-button',
      creditQuoteBadge: "flow-credit-cost-label",
      balanceBadge: 'flow-account-panel .credits-count, [aria-label="Credits display"] .credits-count',
    },
  },
};

export function getProbes(manifest: SelectorManifest): FlowSelectorProbes {
  return (manifest.selectors.probes ?? {}) as FlowSelectorProbes;
}

export function evaluateDetectorHealth(
  manifest: SelectorManifest,
  doc: Pick<Document, "querySelector">,
  origin: string,
): DetectorHealthReport {
  const probes = manifest.selectors.probes ?? {};
  const probeEntries = Object.entries(probes);

  if (manifest.selectors.status === "unverified_stub" || probeEntries.length === 0) {
    return {
      selector_version: manifest.version,
      url_origin: origin,
      status: "stub",
      probes: {},
      checked_at: new Date().toISOString(),
    };
  }

  const results: Record<string, "matched" | "missing" | "unconfigured"> = {};
  let missingCount = 0;

  for (const [name, cssSelector] of probeEntries) {
    if (!cssSelector) {
      results[name] = "unconfigured";
      continue;
    }
    const found = doc.querySelector(cssSelector);
    if (found) {
      results[name] = "matched";
    } else {
      results[name] = "missing";
      missingCount += 1;
    }
  }

  return {
    selector_version: manifest.version,
    url_origin: origin,
    status: missingCount === 0 ? "healthy" : "degraded",
    probes: results,
    checked_at: new Date().toISOString(),
  };
}

export function parseNumericText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, "");
  const match = cleaned.match(/\d+(?:\.\d+)?/);
  return match ? match[0] : null;
}
