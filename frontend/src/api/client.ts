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

export interface UserDailyTrackPoint {
  date: string;
  total_generations: number;
  videos_generated: number;
  completed_count: number;
  failed_count: number;
  credits_used: string;
}

export interface UserTrackRecord {
  user_id: string;
  display_name: string;
  active: boolean;
  daily_credit_budget: string | null;
  total_generations: number;
  videos_generated: number;
  completed_count: number;
  failed_count: number;
  total_credits_used: string;
  active_days: number;
  avg_credits_per_day: string;
  daily: UserDailyTrackPoint[];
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
  ui_quote_credits: string | null;
  observed_credits: string | null;
  observed_credits_method: string | null;
  balance_before: string | null;
  balance_after: string | null;
  price_profile_key: string | null;
  credit_breakdown: string | null;
  chart_issue: string | null;
  estimate: {
    net_estimate: string | null;
    refund_status: string;
    needs_rate_review: boolean;
    manual_override_reason: string | null;
    calculation_version: string;
  } | null;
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

export interface PriceChartItem {
  id: string;
  model_name: string;
  media_type: string;
  resolution: string;
  tiers_json: { up_to_seconds: number; credits_per_second: number }[];
  min_seconds: string;
  max_seconds: string;
  is_default: boolean;
  active: boolean;
  notes: string | null;
  updated_at: string;
  preview: { seconds: string; calculation: string; total: string }[];
}

export interface LearnedPriceItem {
  id: string;
  profile_key: string;
  display_label: string;
  settings_json: Record<string, string> | null;
  credits_per_output: string;
  sample_count: number;
  source: "observed" | "admin" | string;
  last_observed_at: string | null;
  updated_at: string;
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

export interface AuthSession {
  access_token: string;
  user: UserDetail;
  must_change_password: boolean;
}

export interface SetupStatus {
  setup_required: boolean;
  setup_token_required: boolean;
}

export interface InviteItem {
  id: string;
  status: "active" | "used" | "expired";
  created_at: string;
  expires_at: string;
  used_at: string | null;
  used_by_email: string | null;
}

export interface InviteCreated {
  id: string;
  code: string;
  expires_at: string;
}

export interface ResetCodeCreated {
  code: string;
  expires_at: string;
  target_email: string;
}

export const PASSWORD_CHANGE_REQUIRED = "Password change required";

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY);
}

/**
 * Stores the session token. `remember` keeps it across browser restarts ("Stay signed in");
 * otherwise it lives only in this tab. When omitted, the token stays wherever it already was.
 */
export function setToken(token: string | null, remember?: boolean): void {
  if (!token) {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    return;
  }
  const persistent = remember ?? localStorage.getItem(TOKEN_KEY) !== null;
  (persistent ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  (persistent ? sessionStorage : localStorage).removeItem(TOKEN_KEY);
}

let unauthorizedHandler: ((message?: string) => void) | null = null;

const BACKEND_UNREACHABLE =
  "Cannot reach the backend. Start it with: cd backend, then .\\.venv\\Scripts\\Activate.ps1, then uvicorn app.main:app --reload --port 8000";

/** Lets the app return to the sign-in screen whenever the server rejects the session. */
export function onUnauthorized(handler: ((message?: string) => void) | null): void {
  unauthorizedHandler = handler;
}

/** Turns FastAPI error bodies (a string, or a list of validation errors) into readable text. */
function formatErrorDetail(detail: unknown, fallback: string): string {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item) {
          const loc = Array.isArray((item as { loc?: unknown[] }).loc)
            ? ((item as { loc: unknown[] }).loc.filter((p) => p !== "body").join(" "))
            : "";
          const msg = String((item as { msg: unknown }).msg);
          return loc ? `${loc}: ${msg}` : msg;
        }
        return "";
      })
      .filter(Boolean);
    if (messages.length > 0) return messages.join("; ");
  }
  return fallback;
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

  let resp: Response;
  try {
    resp = await fetch(path, { ...init, headers });
  } catch {
    throw new Error(BACKEND_UNREACHABLE);
  }

  if (resp.status === 204) return undefined as T;
  if (!resp.ok) {
    let detail: unknown;
    let rawBody = "";
    try {
      rawBody = await resp.text();
      detail = (JSON.parse(rawBody) as { detail?: unknown }).detail;
    } catch {
      // body was empty or not JSON
    }
    // Only an authenticated request that is refused means the session ended; a wrong password on the
    // sign-in form is also a 401 but carries no token.
    if (resp.status === 401 && token) {
      setToken(null);
      const reason = typeof detail === "string" && detail.startsWith("Session is no longer valid") ? detail : undefined;
      unauthorizedHandler?.(reason);
    }
    // The dev server answers with an empty 5xx when it cannot reach the backend at all.
    if (resp.status >= 500 && !rawBody.trim()) {
      throw new Error(BACKEND_UNREACHABLE);
    }
    throw new Error(formatErrorDetail(detail, `Request failed (HTTP ${resp.status})`));
  }
  return (await resp.json()) as T;
}

export const api = {
  login: (email: string, password: string, remember_me = false) =>
    apiFetch<AuthSession>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, remember_me }),
    }),
  signup: (payload: { display_name: string; email: string; password: string; invite_code: string }) =>
    apiFetch<AuthSession>("/api/v1/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  resetPassword: (email: string, reset_code: string, new_password: string) =>
    apiFetch<AuthSession>("/api/v1/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ email, reset_code, new_password }),
    }),
  invites: () => apiFetch<InviteItem[]>("/api/v1/admin/invites"),
  createInvite: () => apiFetch<InviteCreated>("/api/v1/admin/invites", { method: "POST" }),
  revokeInvite: (inviteId: string) =>
    apiFetch<void>(`/api/v1/admin/invites/${inviteId}`, { method: "DELETE" }),
  createResetCode: (userId: string) =>
    apiFetch<ResetCodeCreated>(`/api/v1/admin/users/${userId}/reset-code`, { method: "POST" }),
  setupStatus: () => apiFetch<SetupStatus>("/api/v1/auth/setup-status"),
  setup: (payload: { display_name: string; email: string; password: string; setup_token?: string }) =>
    apiFetch<AuthSession>("/api/v1/auth/setup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  changePassword: (current_password: string, new_password: string) =>
    apiFetch<AuthSession>("/api/v1/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password, new_password }),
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
  userTrackRecord: (userId?: string) =>
    apiFetch<UserTrackRecord[]>(
      userId ? `/api/v1/admin/user-track-record?user_id=${encodeURIComponent(userId)}` : "/api/v1/admin/user-track-record",
    ),
  correctEvent: (
    eventId: string,
    payload: { status?: string; manual_net_estimate?: string; refund_status?: string; reason: string },
  ) =>
    apiFetch<AdminEventItem>(`/api/v1/admin/events/${eventId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  snapshots: () => apiFetch<BalanceSnapshotOut[]>("/api/v1/admin/balance-snapshots"),
  createSnapshot: (payload: {
    account_label: string;
    balance: string;
    source: string;
    evidence_note?: string;
  }) =>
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
  learnedPrices: () => apiFetch<LearnedPriceItem[]>("/api/v1/admin/learned-prices"),
  priceCharts: () => apiFetch<PriceChartItem[]>("/api/v1/admin/price-charts"),
  updateLearnedPrice: (priceId: string, payload: { credits_per_output: string; reason: string }) =>
    apiFetch<LearnedPriceItem>(`/api/v1/admin/learned-prices/${priceId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  exportCsvUrl: (userId?: string) =>
    userId ? `/api/v1/admin/reports/export?user_id=${encodeURIComponent(userId)}` : "/api/v1/admin/reports/export",
  deleteUser: (userId: string) =>
    apiFetch<void>(`/api/v1/admin/users/${userId}`, {
      method: "DELETE",
    }),
};
