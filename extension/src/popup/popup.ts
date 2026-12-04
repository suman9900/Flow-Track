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
  const res = await sendMsg<ExtensionStatusSnapshot>({ type: "GET_STATUS" });
  if (res.ok && res.data) {
    renderStatus(res.data);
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
