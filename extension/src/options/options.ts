import type { ExtensionStatusSnapshot } from "../shared/types.js";

function sendMsg<T>(payload: Record<string, unknown>): Promise<{ ok: boolean; data?: T; error?: string }> {
  return chrome.runtime.sendMessage(payload);
}

function showFeedback(message: string, isError = false): void {
  const el = document.getElementById("feedback")!;
  el.textContent = message;
  el.className = `feedback ${isError ? "err" : "ok"}`;
}

function render(status: ExtensionStatusSnapshot): void {
  document.getElementById("deviceId")!.textContent = status.deviceId;
  const deviceIdInput = document.getElementById("deviceIdInput") as HTMLInputElement;
  if (!deviceIdInput.value) deviceIdInput.value = status.deviceId;

  document.getElementById("pairStatus")!.textContent = status.paired ? "Paired" : "Not paired";
  document.getElementById("assignedUser")!.textContent = status.assignedUser?.display_name ?? "—";
  document.getElementById("deviceName")!.textContent = status.deviceName ?? "—";

  const apiInput = document.getElementById("apiUrlInput") as HTMLInputElement;
  if (!apiInput.value) {
    apiInput.value = status.apiBaseUrl;
  }
}

async function refresh(): Promise<void> {
  const res = await sendMsg<ExtensionStatusSnapshot>({ type: "GET_STATUS" });
  if (res.ok && res.data) render(res.data);
}

document.getElementById("pairBundleBtn")?.addEventListener("click", async () => {
  const bundle = (document.getElementById("bundleInput") as HTMLTextAreaElement).value;
  const deviceName = (document.getElementById("bundleDeviceName") as HTMLInputElement).value;
  const res = await sendMsg<ExtensionStatusSnapshot>({
    type: "PAIR_DEVICE",
    pairingBundle: bundle,
    deviceName,
  });
  if (res.ok && res.data) {
    render(res.data);
    showFeedback(`Paired successfully to ${res.data.assignedUser?.display_name ?? "user"}!`);
  } else {
    showFeedback(res.error || "Pairing failed", true);
  }
});

document.getElementById("pairManualBtn")?.addEventListener("click", async () => {
  const apiBaseUrl = (document.getElementById("apiUrlInput") as HTMLInputElement).value;
  const pairingCode = (document.getElementById("pairingCodeInput") as HTMLInputElement).value;
  const deviceName = (document.getElementById("manualDeviceName") as HTMLInputElement).value;
  const res = await sendMsg<ExtensionStatusSnapshot>({
    type: "PAIR_DEVICE",
    apiBaseUrl,
    pairingCode,
    deviceName,
  });
  if (res.ok && res.data) {
    render(res.data);
    showFeedback(`Paired successfully to ${res.data.assignedUser?.display_name ?? "user"}!`);
  } else {
    showFeedback(res.error || "Pairing failed", true);
  }
});

document.getElementById("unpairBtn")?.addEventListener("click", async () => {
  const res = await sendMsg<ExtensionStatusSnapshot>({ type: "UNPAIR_DEVICE" });
  if (res.ok && res.data) {
    render(res.data);
    showFeedback("Local pairing cleared.");
  }
});

document.getElementById("setDeviceIdBtn")?.addEventListener("click", async () => {
  const deviceId = (document.getElementById("deviceIdInput") as HTMLInputElement).value.trim();
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(deviceId)) {
    showFeedback("Enter a valid UUID.", true);
    return;
  }

  const res = await sendMsg<ExtensionStatusSnapshot>({ type: "SET_DEVICE_ID", deviceId });
  if (res.ok && res.data) {
    render(res.data);
    showFeedback("Shared physical-PC UUID applied. Pair this browser again.");
  } else {
    showFeedback(res.error || "Failed to apply UUID", true);
  }
});

void refresh();
