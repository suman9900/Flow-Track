import type { ExtensionStatusSnapshot } from "../shared/types.js";

function sendMsg<T>(payload: Record<string, unknown>): Promise<{ ok: boolean; data?: T; error?: string }> {
  return chrome.runtime.sendMessage(payload);
}

function renderStatus(status: ExtensionStatusSnapshot): void {
  const deviceIdLabel = document.getElementById("deviceIdLabel")!;
  const statusBadge = document.getElementById("statusBadge")!;
  const unpairedNotice = document.getElementById("unpairedNotice")!;
  const pairedSection = document.getElementById("pairedSection")!;

  deviceIdLabel.textContent = `Device: ${status.deviceId.slice(0, 8)}...`;

  if (!status.paired) {
    statusBadge.textContent = "Unpaired";
    statusBadge.className = "badge unpaired";
    unpairedNotice.classList.remove("hidden");
    pairedSection.classList.add("hidden");
    return;
  }

  unpairedNotice.classList.add("hidden");
  pairedSection.classList.remove("hidden");

  if (status.paused) {
    statusBadge.textContent = "Paused";
    statusBadge.className = "badge paused";
  } else {
    statusBadge.textContent = "Recording";
    statusBadge.className = "badge active";
  }

  document.getElementById("assignedUser")!.textContent = status.assignedUser?.display_name ?? "—";
  document.getElementById("deviceName")!.textContent = status.deviceName ?? "—";
  document.getElementById("teammatesCount")!.textContent = `${status.activeTeammatesCount} active`;
  document.getElementById("queueLength")!.textContent = String(status.queueLength);

  const tagInput = document.getElementById("projectTagInput") as HTMLInputElement;
  if (document.activeElement !== tagInput) {
    tagInput.value = status.projectTag || "";
  }

  const detectorText = status.detectorHealth
    ? `${status.detectorHealth.status} (${status.detectorHealth.selector_version})`
    : status.selectorVersion || "stub";
  document.getElementById("detectorStatus")!.textContent = detectorText;

  const lastEventLabel = document.getElementById("lastEventLabel")!;
  if (status.lastEvent) {
    lastEventLabel.textContent = `${status.lastEvent.model || status.lastEvent.event_type} • ${status.lastEvent.status}`;
  } else {
    lastEventLabel.textContent = "None yet";
  }

  const lastCreditsLabel = document.getElementById("lastCreditsLabel")!;
  const credits = status.lastGenerationCredits;
  if (credits) {
    const fmt = (raw: string) => {
      const n = Number(raw);
      return Number.isInteger(n) ? String(n) : n.toFixed(2);
    };
    const note = credits.method === "learned_match" ? " (settings price)" : "";
    lastCreditsLabel.textContent =
      `${fmt(credits.observed_credits)} credits${note} • ${fmt(credits.balance_before)} → ${fmt(credits.balance_after)}`;
    lastCreditsLabel.title = credits.model ?? "";
  } else {
    lastCreditsLabel.textContent = "Waiting for balance change";
  }

  const errorBanner = document.getElementById("errorBanner")!;
  if (status.lastHeartbeatError) {
    errorBanner.textContent = status.lastHeartbeatError;
    errorBanner.classList.remove("hidden");
  } else {
    errorBanner.classList.add("hidden");
  }

  const toggleBtn = document.getElementById("togglePauseBtn")!;
  toggleBtn.textContent = status.paused ? "Resume Recording" : "Pause Recording";
}

async function refresh(): Promise<void> {
  const fatalError = document.getElementById("fatalError")!;
  try {
    const res = await sendMsg<ExtensionStatusSnapshot>({ type: "GET_STATUS" });
    if (!res || !res.ok || !res.data) {
      throw new Error(res?.error || "No response from the extension's background service");
    }
    fatalError.classList.add("hidden");
    renderStatus(res.data);
  } catch (err) {
    // The background service worker is not running (extension broken, stale or reloaded half-way).
    document.getElementById("statusBadge")!.textContent = "Not responding";
    document.getElementById("statusBadge")!.className = "badge unpaired";
    fatalError.textContent =
      `The extension's background service is not responding (${err instanceof Error ? err.message : "unknown error"}). ` +
      "Open chrome://extensions, find \"Google Flow Credit Tracker\" and click its reload button. " +
      "Make sure the folder you loaded is extension/dist.";
    fatalError.classList.remove("hidden");
  }
}

document.getElementById("openOptionsBtn")?.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

document.getElementById("optionsLinkBtn")?.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

document.getElementById("togglePauseBtn")?.addEventListener("click", async () => {
  const current = await sendMsg<ExtensionStatusSnapshot>({ type: "GET_STATUS" });
  if (!current.ok || !current.data) return;
  const res = await sendMsg<ExtensionStatusSnapshot>({
    type: "SET_PAUSED",
    paused: !current.data.paused,
  });
  if (res.ok && res.data) renderStatus(res.data);
});

document.getElementById("saveTagBtn")?.addEventListener("click", async () => {
  const tagInput = document.getElementById("projectTagInput") as HTMLInputElement;
  const res = await sendMsg<ExtensionStatusSnapshot>({
    type: "SET_PROJECT_TAG",
    projectTag: tagInput.value,
  });
  if (res.ok && res.data) renderStatus(res.data);
});

document.getElementById("syncNowBtn")?.addEventListener("click", async () => {
  const res = await sendMsg<ExtensionStatusSnapshot>({ type: "SYNC_NOW" });
  if (res.ok && res.data) renderStatus(res.data);
});

document.getElementById("simulateBtn")?.addEventListener("click", async () => {
  const res = await sendMsg<ExtensionStatusSnapshot>({ type: "SIMULATE_EVENT" });
  if (res.ok && res.data) renderStatus(res.data);
});

void refresh();
