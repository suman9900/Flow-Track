export type EventStatus =
  | "initiated"
  | "pending"
  | "completed"
  | "failed"
  | "cancelled"
  | "unknown";

export type DetectionConfidence = "high" | "medium" | "low";
export type EventSource = "ui_observation" | "simulated";

export interface AssignedUser {
  id: string;
  display_name: string;
  daily_credit_budget?: string | null;
  monthly_credit_budget?: string | null;
}

export interface PairingState {
  deviceId: string; // Local client UUID (crypto.randomUUID)
  serverDeviceId?: string;
  deviceName?: string;
  deviceToken?: string;
  apiBaseUrl: string;
  pairedAt?: string;
  assignedUser?: AssignedUser;
  allowedOrigins?: string[];
}

export interface GenerationEventPayload {
  client_event_id: string;
  idempotency_key: string;
  tab_session_id: string;
  platform: "google_flow";
  event_type: string;
  model?: string | null;
  mode?: string | null;
  project_tag?: string | null;
  settings_json?: Record<string, unknown> | null;
  ui_quote_credits?: string | null;
  status: EventStatus;
  output_count?: number | null;
  detected_at: string;
  completed_at?: string | null;
  detection_confidence: DetectionConfidence;
  source: EventSource;
  selector_version?: string | null;
}

export interface QueuedEvent {
  payload: GenerationEventPayload;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
}

export interface SelectorManifest {
  version: string;
  allowed_origins: string[];
  selectors: {
    status?: string;
    note?: string;
    probes?: Record<string, string>;
  };
  notes?: string | null;
}

export interface DetectorHealthReport {
  selector_version: string;
  url_origin: string;
  status: "healthy" | "degraded" | "stub";
  probes: Record<string, "matched" | "missing" | "unconfigured">;
  checked_at: string;
}

export interface ExtensionStatusSnapshot {
  deviceId: string;
  paired: boolean;
  apiBaseUrl: string;
  deviceName?: string;
  assignedUser?: AssignedUser;
  paused: boolean;
  projectTag: string;
  queueLength: number;
  lastHeartbeatAt?: string;
  lastHeartbeatError?: string;
  activeTeammatesCount: number;
  selectorVersion?: string;
  detectorHealth?: DetectorHealthReport;
  lastEvent?: GenerationEventPayload;
  lastGenerationCredits?: GenerationCreditAttribution;
}

/** Credits charged for one generation, derived server-side from the shared balance drop. */
export interface GenerationCreditAttribution {
  event_id: string;
  client_event_id?: string | null;
  model?: string | null;
  observed_credits: string;
  method: string;
  balance_before: string;
  balance_after: string;
  observed_at?: string;
}
