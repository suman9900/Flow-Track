import {
  ApiError,
  fetchExtensionConfigApi,
  pairDeviceApi,
  parsePairingBundle,
  sendHeartbeatApi,
  submitEventsBatchApi,
  submitUiBalanceSnapshotApi,
} from "../shared/api_client.js";
import { buildGenerationEvent, computeBackoffMs } from "../shared/event_builder.js";
import {
  clearPairingAuth,
  getEventQueue,
  getOrCreateDeviceId,
  getPairingState,
  getPaused,
  getProjectTag,
  getSelectorManifest,
  saveDetectorHealth,
  saveLastEvent,
  saveLastGenerationCredits,
  savePairingState,
  setEventQueue,
  setPaused,
  setProjectTag,
  setSelectorManifest,
  STORAGE_KEYS,
} from "../shared/storage.js";
import type {
  DetectorHealthReport,
  ExtensionStatusSnapshot,
  GenerationCreditAttribution,
  GenerationEventPayload,
  QueuedEvent,
} from "../shared/types.js";

const EXTENSION_VERSION = chrome.runtime.getManifest().version;
const HEARTBEAT_ALARM = "flow-tracker-heartbeat";
const QUEUE_FLUSH_ALARM = "flow-tracker-flush";

type MessageRequest =
  | { type: "GET_STATUS" }
  | { type: "PAIR_DEVICE"; pairingBundle?: string; apiBaseUrl?: string; pairingCode?: string; deviceName?: string }
  | { type: "UNPAIR_DEVICE" }
  | { type: "SET_PAUSED"; paused: boolean }
  | { type: "SET_PROJECT_TAG"; projectTag: string }
  | { type: "OBSERVE_EVENT"; event: GenerationEventPayload }
  | { type: "REPORT_DETECTOR_HEALTH"; report: DetectorHealthReport }
  | { type: "UI_BALANCE_SNAPSHOT"; balance: string; accountLabel: string; note?: string }
  | { type: "SIMULATE_EVENT"; model?: string; mode?: string; eventType?: string }
  | { type: "SYNC_NOW" };

async function enqueueEvent(event: GenerationEventPayload): Promise<void> {
  const queue = await getEventQueue();
  queue.push({ payload: event, attempts: 0, nextRetryAt: Date.now() });
  await setEventQueue(queue);
  await saveLastEvent(event);
}

async function handleRejectedToken(): Promise<void> {
  await clearPairingAuth();
  await chrome.storage.local.set({
    [STORAGE_KEYS.LAST_HEARTBEAT_ERROR]:
      "This device's pairing was revoked or removed. Pair it again in Options with a new code from the dashboard.",
  });
}

async function flushEventQueue(): Promise<{ sent: number; remaining: number }> {
  const state = await getPairingState();
  if (!state.deviceToken) {
    const q = await getEventQueue();
    return { sent: 0, remaining: q.length };
  }

  const queue = await getEventQueue();
  if (queue.length === 0) return { sent: 0, remaining: 0 };

  const now = Date.now();
  const ready = queue.filter((item) => item.nextRetryAt <= now);
  const deferred = queue.filter((item) => item.nextRetryAt > now);

  if (ready.length === 0) return { sent: 0, remaining: queue.length };

  try {
    await submitEventsBatchApi(
      state.apiBaseUrl,
      state.deviceToken,
      ready.map((r) => r.payload),
    );
    await setEventQueue(deferred);
    return { sent: ready.length, remaining: deferred.length };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Upload failed";
    if (err instanceof ApiError && err.status === 401) {
      // The token was revoked or the device was removed: retrying can never succeed. Keep the
      // queued events, drop the dead token, and wait for the device to be paired again.
      await handleRejectedToken();
      const kept = await getEventQueue();
      return { sent: 0, remaining: kept.length };
    }
    const retried: QueuedEvent[] = ready.map((item) => ({
      payload: item.payload,
      attempts: item.attempts + 1,
      nextRetryAt: now + computeBackoffMs(item.attempts + 1),
      lastError: errMsg,
    }));
    const updated = [...deferred, ...retried];
    await setEventQueue(updated);
    return { sent: 0, remaining: updated.length };
  }
}

async function runHeartbeat(): Promise<void> {
  const state = await getPairingState();
  if (!state.deviceToken) return;

  const stored = await chrome.storage.local.get(STORAGE_KEYS.DETECTOR_HEALTH);
  const detectorHealth = (stored[STORAGE_KEYS.DETECTOR_HEALTH] as DetectorHealthReport | undefined) ?? null;

  try {
    const res = await sendHeartbeatApi(state.apiBaseUrl, state.deviceToken, {
      extension_version: EXTENSION_VERSION,
      detector_health: detectorHealth,
    });

    await savePairingState({ assignedUser: res.assigned_user });
    await chrome.storage.local.set({
      [STORAGE_KEYS.LAST_HEARTBEAT_AT]: res.server_time,
      [STORAGE_KEYS.LAST_HEARTBEAT_ERROR]: "",
      [STORAGE_KEYS.ACTIVE_TEAMMATES_COUNT]: res.active_teammates_count,
    });

    const currentManifest = await getSelectorManifest();
    if (!currentManifest || (res.selector_version && currentManifest.version !== res.selector_version)) {
      const latest = await fetchExtensionConfigApi(state.apiBaseUrl, state.deviceToken);
      await setSelectorManifest(latest);
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      await handleRejectedToken();
      return;
    }
    const message =
      err instanceof ApiError && err.status === 403
        ? `Device auth rejected (${err.message}). Re-pair in Options.`
        : err instanceof Error
          ? err.message
          : "Heartbeat failed";
    await chrome.storage.local.set({
      [STORAGE_KEYS.LAST_HEARTBEAT_ERROR]: message,
    });
  }
}

async function getStatusSnapshot(): Promise<ExtensionStatusSnapshot> {
  const state = await getPairingState();
  const paused = await getPaused();
  const projectTag = await getProjectTag();
  const queue = await getEventQueue();
  const manifest = await getSelectorManifest();
  const extra = await chrome.storage.local.get([
    STORAGE_KEYS.LAST_HEARTBEAT_AT,
    STORAGE_KEYS.LAST_HEARTBEAT_ERROR,
    STORAGE_KEYS.ACTIVE_TEAMMATES_COUNT,
    STORAGE_KEYS.DETECTOR_HEALTH,
    STORAGE_KEYS.LAST_EVENT,
    STORAGE_KEYS.LAST_GENERATION_CREDITS,
  ]);

  return {
    deviceId: state.deviceId,
    paired: Boolean(state.deviceToken),
    apiBaseUrl: state.apiBaseUrl,
    deviceName: state.deviceName,
    assignedUser: state.assignedUser,
    paused,
    projectTag,
    queueLength: queue.length,
    lastHeartbeatAt: extra[STORAGE_KEYS.LAST_HEARTBEAT_AT] as string | undefined,
    lastHeartbeatError: extra[STORAGE_KEYS.LAST_HEARTBEAT_ERROR] as string | undefined,
    activeTeammatesCount: (extra[STORAGE_KEYS.ACTIVE_TEAMMATES_COUNT] as number | undefined) ?? 0,
    selectorVersion: manifest?.version,
    detectorHealth: extra[STORAGE_KEYS.DETECTOR_HEALTH] as DetectorHealthReport | undefined,
    lastEvent: extra[STORAGE_KEYS.LAST_EVENT] as GenerationEventPayload | undefined,
    lastGenerationCredits: extra[STORAGE_KEYS.LAST_GENERATION_CREDITS] as GenerationCreditAttribution | undefined,
  };
}

function ensureAlarms(): void {
  chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: 2 });
  chrome.alarms.create(QUEUE_FLUSH_ALARM, { periodInMinutes: 1 });
}

chrome.runtime.onInstalled.addListener(() => {
  void getOrCreateDeviceId();
  ensureAlarms();
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarms();
  void runHeartbeat();
  void flushEventQueue();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEARTBEAT_ALARM) {
    void runHeartbeat();
  } else if (alarm.name === QUEUE_FLUSH_ALARM) {
    void flushEventQueue();
  }
});

chrome.runtime.onMessage.addListener((msg: MessageRequest, _sender, sendResponse) => {
  void (async () => {
    try {
      switch (msg.type) {
        case "GET_STATUS": {
          sendResponse({ ok: true, data: await getStatusSnapshot() });
          break;
        }
        case "PAIR_DEVICE": {
          const deviceId = await getOrCreateDeviceId();
          let apiBaseUrl = msg.apiBaseUrl?.trim() || "http://localhost:8000";
          let pairingCode = msg.pairingCode?.trim() || "";
          let deviceName = msg.deviceName?.trim() || undefined;

          if (msg.pairingBundle?.trim()) {
            const parsed = parsePairingBundle(msg.pairingBundle);
            apiBaseUrl = parsed.api_url;
            pairingCode = parsed.pairing_code;
            if (!deviceName && parsed.suggested_device_name) {
              deviceName = parsed.suggested_device_name;
            }
          }

          if (!pairingCode) {
            throw new Error("Pairing code or bundle is required.");
          }

          const paired = await pairDeviceApi(apiBaseUrl, {
            device_uuid: deviceId,
            pairing_code: pairingCode,
            device_name: deviceName,
            extension_version: EXTENSION_VERSION,
          });

          await savePairingState({
            apiBaseUrl,
            serverDeviceId: paired.device_id,
            deviceName: paired.device_name,
            deviceToken: paired.device_token,
            pairedAt: paired.paired_at,
            assignedUser: paired.assigned_user,
            allowedOrigins: paired.allowed_origins,
          });

          await runHeartbeat();
          sendResponse({ ok: true, data: await getStatusSnapshot() });
          break;
        }
        case "UNPAIR_DEVICE": {
          await clearPairingAuth();
          sendResponse({ ok: true, data: await getStatusSnapshot() });
          break;
        }
        case "SET_PAUSED": {
          await setPaused(msg.paused);
          sendResponse({ ok: true, data: await getStatusSnapshot() });
          break;
        }
        case "SET_PROJECT_TAG": {
          await setProjectTag(msg.projectTag);
          sendResponse({ ok: true, data: await getStatusSnapshot() });
          break;
        }
        case "OBSERVE_EVENT": {
          if (await getPaused()) {
            sendResponse({ ok: true, skipped: "paused" });
            break;
          }
          await enqueueEvent(msg.event);
          const flushed = await flushEventQueue();
          sendResponse({ ok: true, flushed });
          break;
        }
        case "REPORT_DETECTOR_HEALTH": {
          await saveDetectorHealth(msg.report);
          sendResponse({ ok: true });
          break;
        }
        case "UI_BALANCE_SNAPSHOT": {
          const state = await getPairingState();
          let attributed: GenerationCreditAttribution[] = [];
          if (state.deviceToken && !(await getPaused())) {
            try {
              const res = await submitUiBalanceSnapshotApi(state.apiBaseUrl, state.deviceToken, {
                balance: msg.balance,
                account_label: msg.accountLabel,
                evidence_note: msg.note,
              });
              attributed = (res.attributed_events ?? []).map((a) => ({ ...a, observed_at: res.observed_at }));
              if (attributed.length > 0) {
                await saveLastGenerationCredits(attributed[attributed.length - 1]);
              }
            } catch (err) {
              if (err instanceof ApiError && err.status === 401) await handleRejectedToken();
              throw err;
            }
          }
          sendResponse({ ok: true, attributed });
          break;
        }
        case "SIMULATE_EVENT": {
          const state = await getPairingState();
          const tag = await getProjectTag();
          const simEvent = buildGenerationEvent({
            deviceUuid: state.deviceId,
            tabSessionId: "simulated-popup",
            eventType: msg.eventType || "video_generation",
            model: msg.model || "Veo (Simulated)",
            mode: msg.mode || "text_to_video",
            projectTag: tag || null,
            status: "completed",
            outputCount: 1,
            confidence: "high",
            source: "simulated",
            selectorVersion: "simulated",
          });
          simEvent.completed_at = new Date().toISOString();
          await enqueueEvent(simEvent);
          const flushed = await flushEventQueue();
          sendResponse({ ok: true, flushed, data: await getStatusSnapshot() });
          break;
        }
        case "SYNC_NOW": {
          await runHeartbeat();
          const flushed = await flushEventQueue();
          sendResponse({ ok: true, flushed, data: await getStatusSnapshot() });
          break;
        }
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : "Unknown extension error",
      });
    }
  })();
  return true;
});
