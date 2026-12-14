import type {
  AssignedUser,
  DetectorHealthReport,
  GenerationCreditAttribution,
  GenerationEventPayload,
  PairingState,
  QueuedEvent,
  SelectorManifest,
} from "./types.js";

const DEFAULT_API_URL = "http://localhost:8000";

export const STORAGE_KEYS = {
  DEVICE_ID: "deviceId",
  SERVER_DEVICE_ID: "serverDeviceId",
  DEVICE_NAME: "deviceName",
  DEVICE_TOKEN: "deviceToken",
  API_BASE_URL: "apiBaseUrl",
  PAIRED_AT: "pairedAt",
  ASSIGNED_USER: "assignedUser",
  ALLOWED_ORIGINS: "allowedOrigins",
  PAUSED: "paused",
  PROJECT_TAG: "projectTag",
  EVENT_QUEUE: "eventQueue",
  SELECTOR_MANIFEST: "selectorManifest",
  LAST_HEARTBEAT_AT: "lastHeartbeatAt",
  LAST_HEARTBEAT_ERROR: "lastHeartbeatError",
  ACTIVE_TEAMMATES_COUNT: "activeTeammatesCount",
  DETECTOR_HEALTH: "detectorHealth",
  LAST_EVENT: "lastEvent",
  LAST_GENERATION_CREDITS: "lastGenerationCredits",
} as const;

// Older versions let you type one "shared" ID into several browsers. That made the server treat them as a
// single device, so pairing one browser silently logged the other one out. The key is only read to retire it.
const LEGACY_DEVICE_ID_OVERRIDE = "deviceIdOverride";

let deviceIdInFlight: Promise<string> | null = null;

/** Every browser keeps its own random device ID, so each one pairs as a separate device. */
export function getOrCreateDeviceId(): Promise<string> {
  deviceIdInFlight ??= loadOrCreateDeviceId().finally(() => {
    deviceIdInFlight = null;
  });
  return deviceIdInFlight;
}

async function loadOrCreateDeviceId(): Promise<string> {
  const saved = await chrome.storage.local.get([STORAGE_KEYS.DEVICE_ID, LEGACY_DEVICE_ID_OVERRIDE]);
  let ownId = typeof saved[STORAGE_KEYS.DEVICE_ID] === "string" ? (saved[STORAGE_KEYS.DEVICE_ID] as string) : "";
  if (!ownId) {
    ownId = crypto.randomUUID();
    await chrome.storage.local.set({ [STORAGE_KEYS.DEVICE_ID]: ownId });
  }

  const legacyShared = saved[LEGACY_DEVICE_ID_OVERRIDE];
  if (typeof legacyShared === "string" && legacyShared) {
    const toRemove: string[] = [LEGACY_DEVICE_ID_OVERRIDE];
    if (legacyShared !== ownId) {
      // This browser was pairing under another browser's ID. Its token belongs to that shared device,
      // so drop the pairing: the user pairs again and this browser becomes its own device.
      toRemove.push(
        STORAGE_KEYS.SERVER_DEVICE_ID,
        STORAGE_KEYS.DEVICE_TOKEN,
        STORAGE_KEYS.PAIRED_AT,
        STORAGE_KEYS.ASSIGNED_USER,
      );
    }
    await chrome.storage.local.remove(toRemove);
  }
  return ownId;
}

export async function getPairingState(): Promise<PairingState> {
  const deviceId = await getOrCreateDeviceId();
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.SERVER_DEVICE_ID,
    STORAGE_KEYS.DEVICE_NAME,
    STORAGE_KEYS.DEVICE_TOKEN,
    STORAGE_KEYS.API_BASE_URL,
    STORAGE_KEYS.PAIRED_AT,
    STORAGE_KEYS.ASSIGNED_USER,
    STORAGE_KEYS.ALLOWED_ORIGINS,
  ]);

  return {
    deviceId,
    serverDeviceId: data[STORAGE_KEYS.SERVER_DEVICE_ID] as string | undefined,
    deviceName: data[STORAGE_KEYS.DEVICE_NAME] as string | undefined,
    deviceToken: data[STORAGE_KEYS.DEVICE_TOKEN] as string | undefined,
    apiBaseUrl: (data[STORAGE_KEYS.API_BASE_URL] as string | undefined) || DEFAULT_API_URL,
    pairedAt: data[STORAGE_KEYS.PAIRED_AT] as string | undefined,
    assignedUser: data[STORAGE_KEYS.ASSIGNED_USER] as AssignedUser | undefined,
    allowedOrigins: data[STORAGE_KEYS.ALLOWED_ORIGINS] as string[] | undefined,
  };
}

export async function savePairingState(update: Partial<PairingState>): Promise<void> {
  const toSet: Record<string, unknown> = {};
  if (update.serverDeviceId !== undefined) toSet[STORAGE_KEYS.SERVER_DEVICE_ID] = update.serverDeviceId;
  if (update.deviceName !== undefined) toSet[STORAGE_KEYS.DEVICE_NAME] = update.deviceName;
  if (update.deviceToken !== undefined) toSet[STORAGE_KEYS.DEVICE_TOKEN] = update.deviceToken;
  if (update.apiBaseUrl !== undefined) toSet[STORAGE_KEYS.API_BASE_URL] = update.apiBaseUrl;
  if (update.pairedAt !== undefined) toSet[STORAGE_KEYS.PAIRED_AT] = update.pairedAt;
  if (update.assignedUser !== undefined) toSet[STORAGE_KEYS.ASSIGNED_USER] = update.assignedUser;
  if (update.allowedOrigins !== undefined) toSet[STORAGE_KEYS.ALLOWED_ORIGINS] = update.allowedOrigins;
  await chrome.storage.local.set(toSet);
}

export async function clearPairingAuth(): Promise<void> {
  await chrome.storage.local.remove([
    STORAGE_KEYS.SERVER_DEVICE_ID,
    STORAGE_KEYS.DEVICE_TOKEN,
    STORAGE_KEYS.PAIRED_AT,
    STORAGE_KEYS.ASSIGNED_USER,
  ]);
}

export async function getPaused(): Promise<boolean> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.PAUSED);
  return Boolean(res[STORAGE_KEYS.PAUSED]);
}

export async function setPaused(paused: boolean): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.PAUSED]: paused });
}

export async function getProjectTag(): Promise<string> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.PROJECT_TAG);
  return typeof res[STORAGE_KEYS.PROJECT_TAG] === "string" ? res[STORAGE_KEYS.PROJECT_TAG] : "";
}

export async function setProjectTag(tag: string): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.PROJECT_TAG]: tag.trim() });
}

export async function getEventQueue(): Promise<QueuedEvent[]> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.EVENT_QUEUE);
  return Array.isArray(res[STORAGE_KEYS.EVENT_QUEUE]) ? (res[STORAGE_KEYS.EVENT_QUEUE] as QueuedEvent[]) : [];
}

export async function setEventQueue(queue: QueuedEvent[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.EVENT_QUEUE]: queue });
}

export async function getSelectorManifest(): Promise<SelectorManifest | null> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.SELECTOR_MANIFEST);
  return (res[STORAGE_KEYS.SELECTOR_MANIFEST] as SelectorManifest | undefined) ?? null;
}

export async function setSelectorManifest(manifest: SelectorManifest): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.SELECTOR_MANIFEST]: manifest });
}

export async function saveDetectorHealth(report: DetectorHealthReport): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.DETECTOR_HEALTH]: report });
}

export async function saveLastEvent(event: GenerationEventPayload): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.LAST_EVENT]: event });
}

export async function saveLastGenerationCredits(attribution: GenerationCreditAttribution): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.LAST_GENERATION_CREDITS]: attribution });
}
