import type {
  DetectionConfidence,
  EventSource,
  EventStatus,
  GenerationEventPayload,
} from "./types.js";

export interface BuildEventInput {
  deviceUuid: string;
  tabSessionId: string;
  eventType: string;
  model?: string | null;
  mode?: string | null;
  projectTag?: string | null;
  settings?: Record<string, unknown> | null;
  uiQuoteCredits?: string | null;
  status?: EventStatus;
  outputCount?: number | null;
  confidence?: DetectionConfidence;
  source?: EventSource;
  selectorVersion?: string | null;
}

export function buildGenerationEvent(input: BuildEventInput): GenerationEventPayload {
  const clientEventId = crypto.randomUUID();
  const idempotencyKey = `${input.deviceUuid}:${clientEventId}`;
  const nowIso = new Date().toISOString();

  return {
    client_event_id: clientEventId,
    idempotency_key: idempotencyKey,
    tab_session_id: input.tabSessionId,
    platform: "google_flow",
    event_type: input.eventType,
    model: input.model ?? null,
    mode: input.mode ?? null,
    project_tag: input.projectTag ? input.projectTag.trim() : null,
    settings_json: input.settings ?? null,
    ui_quote_credits: input.uiQuoteCredits ?? null,
    status: input.status ?? "initiated",
    output_count: input.outputCount ?? null,
    detected_at: nowIso,
    completed_at: null,
    detection_confidence: input.confidence ?? "medium",
    source: input.source ?? "ui_observation",
    selector_version: input.selectorVersion ?? null,
  };
}

export function computeBackoffMs(attempts: number): number {
  const baseMs = 5_000;
  const maxMs = 15 * 60_000;
  return Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempts)));
}
