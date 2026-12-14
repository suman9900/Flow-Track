import uuid
from datetime import datetime, timezone

from fastapi.testclient import TestClient


def _pair_user(
    client: TestClient,
    admin_headers: dict[str, str],
    display_name: str,
    daily_budget: str | None = None,
) -> tuple[str, str]:
    u = client.post(
        "/api/v1/admin/users",
        headers=admin_headers,
        json={"display_name": display_name, "daily_credit_budget": daily_budget},
    ).json()
    code = client.post(
        "/api/v1/admin/pairing-codes",
        headers=admin_headers,
        json={"target_user_id": u["id"]},
    ).json()["pairing_code"]
    paired = client.post(
        "/api/v1/devices/pair",
        json={"device_uuid": str(uuid.uuid4()), "pairing_code": code},
    ).json()
    return u["id"], paired["device_token"]


def _submit(
    client: TestClient,
    token: str,
    *,
    detected_at: datetime,
    model: str = "Video · 720p · 5s crop_16_9 x1",
    event_type: str = "video_generation",
    status: str = "completed",
    output_count: int | None = None,
) -> str:
    resp = client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "idempotency_key": f"trk:{uuid.uuid4()}",
            "event_type": event_type,
            "model": model,
            "status": status,
            "output_count": output_count,
            "detected_at": detected_at.isoformat(),
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["event_id"]


def test_user_track_record_groups_by_ist_day_counts_videos_and_failures(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    alice_id, alice_token = _pair_user(client, admin_headers, "Alice", daily_budget="40")
    bob_id, bob_token = _pair_user(client, admin_headers, "Bob")

    # Day 1 in IST (2026-12-13 23:30 IST = 2026-12-13 18:00 UTC)
    _submit(
        client,
        alice_token,
        detected_at=datetime(2026, 12, 13, 18, 0, tzinfo=timezone.utc),
        model="Video · 720p · 5s crop_16_9 x1",  # 15 credits, 1 video
        status="completed",
    )
    # Day 2 in IST (2026-12-14 00:15 IST = 2026-12-13 18:45 UTC -> crosses IST midnight!)
    _submit(
        client,
        alice_token,
        detected_at=datetime(2026, 12, 13, 18, 45, tzinfo=timezone.utc),
        model="Video · 720p · 5s crop_16_9 x2",  # 30 credits, 2 videos
        status="completed",
    )
    # Failed video on Day 2 IST -> counts in failed_count, NOT in videos_generated
    failed_id = _submit(
        client,
        alice_token,
        detected_at=datetime(2026, 12, 14, 5, 0, tzinfo=timezone.utc),
        model="Video · 720p · 5s crop_16_9 x1",
        status="failed",
    )
    # Mark failed event refunded (0 net credits)
    corr = client.patch(
        f"/api/v1/admin/events/{failed_id}",
        headers=admin_headers,
        json={"manual_net_estimate": "0", "refund_status": "confirmed", "reason": "Failed and refunded"},
    )
    assert corr.status_code == 200, corr.text

    # Non-video image generation for Bob -> not counted as video
    _submit(
        client,
        bob_token,
        detected_at=datetime(2026, 12, 14, 6, 0, tzinfo=timezone.utc),
        event_type="image_generation",
        model="Imagen 3",
        status="completed",
    )

    all_records = client.get("/api/v1/admin/user-track-record", headers=admin_headers).json()
    by_user = {r["user_id"]: r for r in all_records}

    alice = by_user[alice_id]
    assert alice["display_name"] == "Alice"
    assert float(alice["daily_credit_budget"]) == 40.0
    assert alice["total_generations"] == 3
    assert alice["videos_generated"] == 3  # 1 + 2 (failed excluded)
    assert alice["completed_count"] == 2
    assert alice["failed_count"] == 1
    assert float(alice["total_credits_used"]) == 45.0
    assert alice["active_days"] == 2
    assert float(alice["avg_credits_per_day"]) == 22.5

    # Daily breakdown is sorted newest IST date first
    assert [d["date"] for d in alice["daily"]] == ["2026-12-14", "2026-12-13"]
    day2, day1 = alice["daily"]
    assert day2["videos_generated"] == 2
    assert day2["failed_count"] == 1
    assert float(day2["credits_used"]) == 30.0
    assert day1["videos_generated"] == 1
    assert day1["failed_count"] == 0
    assert float(day1["credits_used"]) == 15.0

    bob = by_user[bob_id]
    assert bob["total_generations"] == 1
    assert bob["videos_generated"] == 0
    assert bob["failed_count"] == 0

    # Single-user query works and filters strictly to that user
    only_alice = client.get(f"/api/v1/admin/user-track-record?user_id={alice_id}", headers=admin_headers).json()
    assert len(only_alice) == 1
    assert only_alice[0]["user_id"] == alice_id


def test_marking_event_failed_updates_track_record_and_preserves_chart_version(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    uid, token = _pair_user(client, admin_headers, "StatusTester")
    eid = _submit(
        client,
        token,
        detected_at=datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc),
        model="Video · 720p · 5s crop_16_9 x1",
        status="initiated",
    )

    # Admin marks the generation as failed without manually overriding credits
    updated = client.patch(
        f"/api/v1/admin/events/{eid}",
        headers=admin_headers,
        json={"status": "failed", "reason": "Failed in Flow UI"},
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["status"] == "failed"
    assert body["estimate"]["refund_status"] == "pending"
    assert body["estimate"]["calculation_version"].endswith("chart")

    rec = client.get(f"/api/v1/admin/user-track-record?user_id={uid}", headers=admin_headers).json()[0]
    assert rec["failed_count"] == 1
    assert rec["videos_generated"] == 0
