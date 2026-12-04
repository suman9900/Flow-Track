export interface UserDetail {
  id: string;
  display_name: string;
  email: string | null;
  role: string;
  active: boolean;
  daily_credit_budget: string | null;
  monthly_credit_budget: string | null;
  device_count: number;
  created_at: string;
}

export interface DeviceAdminItem {
  id: string;
  device_uuid: string;
  user_id: string;
  user_display_name: string;
  device_name: string;
  status: string;
  paired_at: string;
  last_seen_at: string | null;
  extension_version: string | null;
  detector_health_json: Record<string, unknown> | null;
  is_online: boolean;
}

export interface PairingCodeCreateResponse {
  id: string;
  target_user_id: string;
  target_user_name: string;
  pairing_code: string;
  pairing_bundle: string;
  suggested_device_name: string | null;
  expires_at: string;
}

export interface BalanceSnapshotOut {
  id: string;
  account_label: string;
  observed_at: string;
  balance: string;
  source: string;
  evidence_note: string | null;
  device_id: string | null;
  created_at: string;
}

export interface DashboardSummaryResponse {
  team_estimated_credits: string;
  total_events: number;
  unpriced_events_count: number;
  pending_refunds_count: number;
  low_confidence_count: number;
  latest_balance_snapshot: BalanceSnapshotOut | null;
  users: {
    user_id: string;
    display_name: string;
    active: boolean;
    event_count: number;
    completed_count: number;
    estimated_credits: string;
    daily_credit_budget: string | null;
    monthly_credit_budget: string | null;
  }[];
  project_tags: {
    project_tag: string;
    event_count: number;
    estimated_credits: string;
  }[];
  daily_series: {
    date: string;
    event_count: number;
    estimated_credits: string;
  }[];
}

export interface AdminEventItem {
  id: string;
  user_id: string;
  user_display_name: string;
  device_id: string;
  device_name: string;
  event_type: string;
  model: string | null;
  mode: string | null;
  project_tag: string | null;
  status: string;
  output_count: number | null;
  detected_at: string;
  detection_confidence: string;
  source: string;
  concurrent_window: boolean;
  estimate: {
    net_estimate: string | null;
    refund_status: string;
    needs_rate_review: boolean;
    manual_override_reason: string | null;
  } | null;
}

export interface CreditRateOut {
  id: string;
  product: string;
  model: string;
  mode: string | null;
  settings_match_json: Record<string, unknown> | null;
  priority: number;
  credits_per_output: string;
  effective_from: string;
  effective_to: string | null;
  evidence_url: string | null;
  confidence: string;
}

export interface ReconciliationOut {
  id: string;
  start_snapshot_id: string;
  end_snapshot_id: string;
  actual_delta: string;
  estimated_delta: string;
  variance: string;
  status: string;
  notes: string | null;
  created_at: string;
  pro_rata_shares: {
    user_id: string;
    display_name: string;
    estimated_credits: string;
    share_ratio: string;
    derived_pro_rata_actual: string;
  }[];
}

export interface AuditLogItem {
  id: string;
  actor_user_id: string | null;
  actor_device_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  metadata_json: Record<string, unknown> | null;
  created_at: string;
}

const TOKEN_KEY = "flow_tracker_admin_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const resp = await fetch(path, { ...init, headers });
  if (resp.status === 401) {
    setToken(null);
  }
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const body = (await resp.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return (await resp.json()) as T;
}

export const api = {
  login: (email: string, password: string) =>
    apiFetch<{ access_token: string; user: UserDetail }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  me: () => apiFetch<UserDetail>("/api/v1/auth/me"),
  summary: () => apiFetch<DashboardSummaryResponse>("/api/v1/admin/summary"),
  users: () => apiFetch<UserDetail[]>("/api/v1/admin/users"),
  createUser: (payload: {
    display_name: string;
    role?: string;
    daily_credit_budget?: string | null;
  }) =>
    apiFetch<UserDetail>("/api/v1/admin/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateUser: (userId: string, payload: { active?: boolean; display_name?: string }) =>
    apiFetch<UserDetail>(`/api/v1/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  devices: () => apiFetch<DeviceAdminItem[]>("/api/v1/admin/devices"),
  updateDevice: (
    deviceId: string,
    payload: { status?: string; user_id?: string; device_name?: string; reason?: string },
  ) =>
    apiFetch<DeviceAdminItem>(`/api/v1/admin/devices/${deviceId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  createPairingCode: (payload: { target_user_id: string; suggested_device_name?: string }) =>
    apiFetch<PairingCodeCreateResponse>("/api/v1/admin/pairing-codes", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  events: (query = "") => apiFetch<AdminEventItem[]>(`/api/v1/admin/events${query}`),
  correctEvent: (
    eventId: string,
    payload: { status?: string; manual_net_estimate?: string; refund_status?: string; reason: string },
  ) =>
    apiFetch<AdminEventItem>(`/api/v1/admin/events/${eventId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  rates: () => apiFetch<CreditRateOut[]>("/api/v1/admin/rates"),
  createRate: (payload: {
    model: string;
    mode?: string | null;
    credits_per_output: string;
    effective_from: string;
    confidence: string;
    evidence_url?: string;
  }) =>
    apiFetch<CreditRateOut>("/api/v1/admin/rates", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  recalculateEvents: () =>
    apiFetch<{ recalculated: number }>("/api/v1/admin/events/recalculate", { method: "POST" }),
  snapshots: () => apiFetch<BalanceSnapshotOut[]>("/api/v1/admin/balance-snapshots"),
  createSnapshot: (payload: { balance: string; source: string; evidence_note?: string }) =>
    apiFetch<BalanceSnapshotOut>("/api/v1/admin/balance-snapshots", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  reconciliations: () => apiFetch<ReconciliationOut[]>("/api/v1/admin/reconciliation"),
  createReconciliation: (payload: {
    start_snapshot_id: string;
    end_snapshot_id: string;
    notes?: string;
  }) =>
    apiFetch<ReconciliationOut>("/api/v1/admin/reconciliation", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  auditLog: () => apiFetch<AuditLogItem[]>("/api/v1/admin/audit-log"),
  exportCsvUrl: () => "/api/v1/admin/reports/export",
};
