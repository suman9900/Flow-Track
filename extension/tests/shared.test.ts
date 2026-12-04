import assert from "node:assert/strict";
import test from "node:test";

import { parsePairingBundle } from "../src/shared/api_client.js";
import { buildGenerationEvent, computeBackoffMs } from "../src/shared/event_builder.js";

test("parsePairingBundle decodes urlsafe base64 pairing payload", () => {
  const raw = JSON.stringify({
    api_url: "https://tracker.example.com/",
    pairing_code: "FLT-ABCD-EFGH-IJKL",
    suggested_device_name: "Studio PC 1",
  });
  const encoded = Buffer.from(raw, "utf-8").toString("base64url");
  const parsed = parsePairingBundle(encoded);
  assert.equal(parsed.api_url, "https://tracker.example.com");
  assert.equal(parsed.pairing_code, "FLT-ABCD-EFGH-IJKL");
  assert.equal(parsed.suggested_device_name, "Studio PC 1");
});

test("buildGenerationEvent generates unique idempotency key and clean defaults", () => {
  const ev = buildGenerationEvent({
    deviceUuid: "dev-uuid-1",
    tabSessionId: "tab-42",
    eventType: "video_generation",
    model: "Veo 2",
    projectTag: "  Client-Alpha  ",
  });
  assert.ok(ev.client_event_id.length > 8);
  assert.equal(ev.idempotency_key, `dev-uuid-1:${ev.client_event_id}`);
  assert.equal(ev.project_tag, "Client-Alpha");
  assert.equal(ev.status, "initiated");
  assert.equal(ev.source, "ui_observation");
});

test("computeBackoffMs caps at 15 minutes", () => {
  assert.equal(computeBackoffMs(0), 5_000);
  assert.equal(computeBackoffMs(1), 10_000);
  assert.equal(computeBackoffMs(20), 15 * 60_000);
});
