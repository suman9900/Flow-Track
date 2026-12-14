import type {
  AssignedUser,
  DetectorHealthReport,
  GenerationCreditAttribution,
  GenerationEventPayload,
  SelectorManifest,
} from "./types.js";

export interface PairApiResponse {
  device_id: string;
  device_uuid: string;
  device_name: string;
  device_token: string;
  paired_at: string;
  assigned_user: AssignedUser;
  allowed_origins: string[];
}

export interface HeartbeatApiResponse {
  status: string;
  server_time: string;
  assigned_user: AssignedUser;
  active_teammates_count: number;
  selector_version?: string | null;
}

export interface ParsedPairingBundle {
  api_url: string;
  pairing_code: string;
  suggested_device_name?: string | null;
}

export function parsePairingBundle(bundleStr: string): ParsedPairingBundle {
  const normalized = bundleStr.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
  const decoded = atob(padded);
  const parsed = JSON.parse(decoded) as Partial<ParsedPairingBundle>;
  if (!parsed.api_url || !parsed.pairing_code) {
    throw new Error("Invalid pairing bundle: missing api_url or pairing_code");
  }
  return {
    api_url: parsed.api_url.replace(/\/+$/, ""),
    pairing_code: parsed.pairing_code.trim(),
    suggested_device_name: parsed.suggested_device_name ?? null,
  };
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });

  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const body = (await resp.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiError(resp.status, detail);
  }
  return (await resp.json()) as T;
}

export async function pairDeviceApi(
  apiBaseUrl: string,
  payload: {
    device_uuid: string;
    pairing_code: string;
    device_name?: string;
    extension_version: string;
  },
): Promise<PairApiResponse> {
  return requestJson<PairApiResponse>(`${apiBaseUrl.replace(/\/+$/, "")}/api/v1/devices/pair`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function sendHeartbeatApi(
  apiBaseUrl: string,
  deviceToken: string,
  payload: {
    extension_version: string;
    detector_health?: DetectorHealthReport | null;
  },
): Promise<HeartbeatApiResponse> {
  return requestJson<HeartbeatApiResponse>(`${apiBaseUrl.replace(/\/+$/, "")}/api/v1/devices/heartbeat`, {
    method: "POST",
    headers: { Authorization: `Bearer ${deviceToken}` },
    body: JSON.stringify(payload),
  });
}

export async function fetchExtensionConfigApi(
  apiBaseUrl: string,
  deviceToken: string,
): Promise<SelectorManifest> {
  return requestJson<SelectorManifest>(`${apiBaseUrl.replace(/\/+$/, "")}/api/v1/extension/config`, {
    method: "GET",
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

export async function submitEventsBatchApi(
  apiBaseUrl: string,
  deviceToken: string,
  events: GenerationEventPayload[],
): Promise<{ accepted: number }> {
  return requestJson<{ accepted: number }>(`${apiBaseUrl.replace(/\/+$/, "")}/api/v1/events/batch`, {
    method: "POST",
    headers: { Authorization: `Bearer ${deviceToken}` },
    body: JSON.stringify({ events }),
  });
}

export interface UiBalanceSnapshotApiResponse {
  id: string;
  balance: string;
  observed_at: string;
  attributed_events?: GenerationCreditAttribution[];
}

export async function submitUiBalanceSnapshotApi(
  apiBaseUrl: string,
  deviceToken: string,
  payload: { account_label: string; balance: string; evidence_note?: string },
): Promise<UiBalanceSnapshotApiResponse> {
  return requestJson<UiBalanceSnapshotApiResponse>(`${apiBaseUrl.replace(/\/+$/, "")}/api/v1/device/balance-snapshots`, {
    method: "POST",
    headers: { Authorization: `Bearer ${deviceToken}` },
    body: JSON.stringify({
      account_label: payload.account_label,
      balance: payload.balance,
      source: "ui_observed",
      evidence_note: payload.evidence_note,
    }),
  });
}
