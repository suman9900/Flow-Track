import { buildGenerationEvent } from "../shared/event_builder.js";
import { getOrCreateDeviceId, getProjectTag, getSelectorManifest } from "../shared/storage.js";
import type { GenerationCreditAttribution, GenerationEventPayload } from "../shared/types.js";
import {
  formatGoogleAccountLabel,
  readVisibleGoogleAccountIdentity,
} from "./account_identity.js";
import {
  BUNDLED_SELECTOR_MANIFEST,
  evaluateDetectorHealth,
  getProbes,
  parseNumericText,
} from "./selectors.js";

const ORPHAN_TIMEOUT_MS = 10 * 60_000;
const CREDIT_TOAST_MS = 8_000;

function formatCredits(raw: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** Small, non-blocking in-page notice showing what the last generation(s) cost. */
function showCreditToast(attributions: GenerationCreditAttribution[]): void {
  if (attributions.length === 0 || !document.body) return;

  const toastId = "flow-credit-tracker-toast";
  document.getElementById(toastId)?.remove();

  const toast = document.createElement("div");
  toast.id = toastId;
  toast.setAttribute("role", "status");
  Object.assign(toast.style, {
    position: "fixed",
    right: "16px",
    bottom: "16px",
    zIndex: "2147483647",
    maxWidth: "320px",
    padding: "10px 14px",
    borderRadius: "10px",
    background: "rgba(15, 23, 42, 0.95)",
    color: "#f8fafc",
    font: "13px/1.4 system-ui, -apple-system, Segoe UI, sans-serif",
    boxShadow: "0 6px 24px rgba(0,0,0,0.35)",
    border: "1px solid #334155",
  });

  const title = document.createElement("div");
  title.textContent = "Flow Credit Tracker";
  Object.assign(title.style, { fontWeight: "600", marginBottom: "4px", color: "#93c5fd" });
  toast.appendChild(title);

  for (const a of attributions) {
    const line = document.createElement("div");
    const note =
      a.method === "learned_match" ? " (settings price)" : a.method === "learned_remainder" ? " (remainder)" : "";
    line.textContent =
      `This generation used ${formatCredits(a.observed_credits)} credits${note} ` +
      `• balance ${formatCredits(a.balance_before)} → ${formatCredits(a.balance_after)}`;
    toast.appendChild(line);
  }

  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), CREDIT_TOAST_MS);
}

/**
 * Conservative Flow UI content script.
 *
 * - Runs only on configured Flow origins (https://flow.google.com/* and https://labs.google/fx/tools/flow*).
 * - Never reads cookies, auth headers, passwords, or console errors.
 * - Never captures prompt text or generated media URLs.
 * - Remains inert when selector manifest is unverified_stub.
 */
async function initFlowObserver(): Promise<void> {
  const manifest = (await getSelectorManifest()) ?? BUNDLED_SELECTOR_MANIFEST;
  const health = evaluateDetectorHealth(manifest, document, window.location.origin);

  await chrome.runtime.sendMessage({
    type: "REPORT_DETECTOR_HEALTH",
    report: health,
  });

  if (manifest.selectors.status === "unverified_stub") {
    return;
  }

  const probes = getProbes(manifest);
  const deviceUuid = await getOrCreateDeviceId();
  const tabSessionId = crypto.randomUUID();
  let activeEvent: GenerationEventPayload | null = null;
  let orphanTimer: number | undefined;
  let lastObservedBalance: string | null = null;
  let lastObservedAccountLabel: string | null = null;
  let balanceCaptureTimer: number | undefined;

  async function emitEvent(event: GenerationEventPayload): Promise<void> {
    await chrome.runtime.sendMessage({ type: "OBSERVE_EVENT", event });
  }

  async function maybeCaptureVisibleBalance(): Promise<void> {
    if (!probes.balanceBadge) return;
    // DOM is read synchronously before the first await so callers capture the balance at call time.
    const el = document.querySelector(probes.balanceBadge);
    const val = parseNumericText(el?.textContent);
    const accountLabel = formatGoogleAccountLabel(readVisibleGoogleAccountIdentity(document));
    if (!val || (val === lastObservedBalance && accountLabel === lastObservedAccountLabel)) return;
    lastObservedBalance = val;
    lastObservedAccountLabel = accountLabel;
    try {
      const res = (await chrome.runtime.sendMessage({
        type: "UI_BALANCE_SNAPSHOT",
        balance: val,
        accountLabel,
        note: `Observed in ${window.location.origin} (${manifest.version})`,
      })) as { ok?: boolean; attributed?: GenerationCreditAttribution[] } | undefined;
      if (res?.ok === false) throw new Error("balance upload rejected");
      if (res?.attributed?.length) {
        showCreditToast(res.attributed);
      }
    } catch {
      // Upload failed (offline, unpaired, or the extension was reloaded): forget this value so the
      // next balance change or generation click sends it again instead of losing it.
      lastObservedBalance = null;
      lastObservedAccountLabel = null;
    }
  }

  if (probes.balanceBadge) {
    void maybeCaptureVisibleBalance();
    const balanceObserver = new MutationObserver(() => {
      if (balanceCaptureTimer) window.clearTimeout(balanceCaptureTimer);
      balanceCaptureTimer = window.setTimeout(() => {
        void maybeCaptureVisibleBalance();
      }, 500);
    });
    balanceObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  document.addEventListener("click", (e) => {
    if (!probes.generateButton) return;
    const target = e.target as Element | null;
    const btn = target?.closest(probes.generateButton) as HTMLButtonElement | null;
    if (!btn || btn.disabled || btn.getAttribute("aria-disabled") === "true") {
      return;
    }

    void (async () => {
      // Capture the pre-generation balance immediately (synchronous DOM read) so the
      // later balance drop can be attributed to this generation.
      const preClickBalance = maybeCaptureVisibleBalance();
      const uiQuoteCredits = probes.creditQuoteBadge
        ? parseNumericText(document.querySelector(probes.creditQuoteBadge)?.textContent)
        : null;
      const projectTag = await getProjectTag();
      const model = probes.modelLabel
        ? document.querySelector(probes.modelLabel)?.textContent?.trim() || null
        : null;
      const mode = probes.modeLabel
        ? document.querySelector(probes.modeLabel)?.textContent?.trim() || null
        : null;

      await preClickBalance;

      const ev = buildGenerationEvent({
        deviceUuid,
        tabSessionId,
        eventType: mode?.toLowerCase().includes("image") ? "image_generation" : "video_generation",
        model,
        mode,
        projectTag: projectTag || null,
        uiQuoteCredits,
        status: "initiated",
        confidence: health.status === "healthy" ? "high" : "medium",
        source: "ui_observation",
        selectorVersion: manifest.version,
      });

      activeEvent = ev;
      await emitEvent(ev);

      if (orphanTimer) window.clearTimeout(orphanTimer);
      orphanTimer = window.setTimeout(() => {
        if (activeEvent && (activeEvent.status === "initiated" || activeEvent.status === "pending")) {
          activeEvent = { ...activeEvent, status: "unknown", detection_confidence: "low" };
          void emitEvent(activeEvent);
          activeEvent = null;
        }
      }, ORPHAN_TIMEOUT_MS);
    })();
  });

  if (probes.resultContainer) {
    const container = document.querySelector(probes.resultContainer);
    if (container) {
      const observer = new MutationObserver(() => {
        if (!activeEvent) return;

        if (probes.resultCardFailed && container.querySelector(probes.resultCardFailed)) {
          activeEvent = {
            ...activeEvent,
            status: "failed",
            completed_at: new Date().toISOString(),
          };
          if (orphanTimer) window.clearTimeout(orphanTimer);
          void emitEvent(activeEvent);
          activeEvent = null;
          return;
        }

        if (probes.resultCardCompleted && container.querySelector(probes.resultCardCompleted)) {
          const completedCards = container.querySelectorAll(probes.resultCardCompleted).length;
          activeEvent = {
            ...activeEvent,
            status: "completed",
            output_count: Math.max(1, completedCards),
            completed_at: new Date().toISOString(),
          };
          if (orphanTimer) window.clearTimeout(orphanTimer);
          void emitEvent(activeEvent);
          void maybeCaptureVisibleBalance();
          activeEvent = null;
          return;
        }

        if (
          probes.resultCardPending &&
          activeEvent.status === "initiated" &&
          container.querySelector(probes.resultCardPending)
        ) {
          activeEvent = { ...activeEvent, status: "pending" };
          void emitEvent(activeEvent);
        }
      });

      observer.observe(container, { childList: true, subtree: true, attributes: true });
    }
  }
}

void initFlowObserver();
