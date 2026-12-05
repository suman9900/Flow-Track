import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient


def _pair_user_device(
    client: TestClient,
    admin_headers: dict[str, str],
    display_name: str,
) -> tuple[str, str]:
    u = client.post(
        "/api/v1/admin/users",
        headers=admin_headers,
        json={"display_name": display_name},
    ).json()
    code = client.post(
        "/api/v1/admin/pairing-codes",
        headers=admin_headers,
        json={"target_user_id": u["id"], "suggested_device_name": f"{display_name}-PC"},
    ).json()["pairing_code"]
    paired = client.post(
        "/api/v1/devices/pair",
        json={"device_uuid": str(uuid.uuid4()), "pairing_code": code},
    ).json()
    return u["id"], paired["device_token"]


def test_balance_snapshots_include_account_label(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    named_snapshot = client.post(
        "/api/v1/admin/balance-snapshots",
        headers=admin_headers,
        json={"account_label": "Team Google One", "balance": "500", "source": "official_google_one"},
    )
    assert named_snapshot.status_code == 201
    assert named_snapshot.json()["account_label"] == "Team Google One"

    _user_id, device_token = _pair_user_device(client, admin_headers, "Snapshot User")
    named_observed_snapshot = client.post(
        "/api/v1/device/balance-snapshots",
        headers={"Authorization": f"Bearer {device_token}"},
        json={"account_label": "Priya Mehta (priya.mehta@gmail.com)", "balance": "475"},
    )
    assert named_observed_snapshot.status_code == 201
    assert named_observed_snapshot.json()["account_label"] == "Priya Mehta (priya.mehta@gmail.com)"

    observed_snapshot = client.post(
        "/api/v1/device/balance-snapshots",
        headers={"Authorization": f"Bearer {device_token}"},
        json={"balance": "450"},
    )
    assert observed_snapshot.status_code == 201
    assert observed_snapshot.json()["account_label"] == "Google account not detected"


def test_event_idempotency_unknown_rate_and_retroactive_recalculation(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    _uid, dev_token = _pair_user_device(client, admin_headers, "Alice")
    now = datetime.now(timezone.utc)
    idem_key = f"dev-1:{uuid.uuid4()}"

    # 1. Submit event before any rate exists -> retained, unpriced, flagged
    r1 = client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {dev_token}"},
        json={
            "idempotency_key": idem_key,
            "event_type": "video_generation",
            "model": "Veo 2",
            "mode": "text_to_video",
            "project_tag": "Campaign-Q4",
            "settings_json": {"resolution": "1080p"},
            "status": "initiated",
            "detected_at": now.isoformat(),
            "source": "simulated",
        },
    )
    assert r1.status_code == 201
    d1 = r1.json()
    assert d1["deduplicated"] is False
    assert d1["estimated_net_credits"] is None
    assert d1["needs_rate_review"] is True

    # 2. Re-submit same idempotency_key with completed status and output_count=2
    r2 = client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {dev_token}"},
        json={
            "idempotency_key": idem_key,
            "event_type": "video_generation",
            "model": "Veo 2",
            "mode": "text_to_video",
            "settings_json": {"resolution": "1080p"},
            "status": "completed",
            "output_count": 2,
            "detected_at": now.isoformat(),
            "completed_at": (now + timedelta(seconds=20)).isoformat(),
            "source": "simulated",
        },
    )
    assert r2.status_code == 201
    assert r2.json()["deduplicated"] is True
    assert r2.json()["status"] == "completed"

    # 3. Create general rate (20) and more specific 1080p rate (35) -> specific rate must win
    client.post(
        "/api/v1/admin/rates",
        headers=admin_headers,
        json={
            "model": "Veo 2",
            "mode": "text_to_video",
            "credits_per_output": "20",
            "effective_from": (now - timedelta(days=1)).isoformat(),
            "confidence": "observed",
        },
    )
    client.post(
        "/api/v1/admin/rates",
        headers=admin_headers,
        json={
            "model": "Veo 2",
            "mode": "text_to_video",
            "settings_match_json": {"resolution": "1080p"},
            "credits_per_output": "35",
            "effective_from": (now - timedelta(days=1)).isoformat(),
            "confidence": "verified",
        },
    )

    # 4. Retroactively recalculate unpriced events -> 2 outputs * 35 = 70.0000
    recalc = client.post("/api/v1/admin/events/recalculate", headers=admin_headers)
    assert recalc.status_code == 200
    assert recalc.json()["recalculated"] == 1

    events = client.get("/api/v1/admin/events", headers=admin_headers).json()
    assert len(events) == 1
    assert float(events[0]["estimate"]["net_estimate"]) == 70.0
    assert events[0]["estimate"]["needs_rate_review"] is False


def test_reconciliation_pro_rata_summary_and_csv_export(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    _u1, t1 = _pair_user_device(client, admin_headers, "Alice")
    _u2, t2 = _pair_user_device(client, admin_headers, "Bob")
    base = datetime.now(timezone.utc) - timedelta(hours=1)

    # Configure rate: Veo = 25 credits/output
    client.post(
        "/api/v1/admin/rates",
        headers=admin_headers,
        json={
            "model": "Veo 2",
            "credits_per_output": "25",
            "effective_from": (base - timedelta(days=1)).isoformat(),
            "confidence": "verified",
        },
    )

    # Start snapshot: 1000 credits
    s1 = client.post(
        "/api/v1/admin/balance-snapshots",
        headers=admin_headers,
        json={
            "observed_at": base.isoformat(),
            "balance": "1000",
            "source": "official_google_one",
            "evidence_note": "Start of shift",
        },
    ).json()

    # Alice generates 2 outputs (50 est) and Bob generates 1 output (25 est) within 30s -> concurrent_window!
    b1 = client.post(
        "/api/v1/events/batch",
        headers={"Authorization": f"Bearer {t1}"},
        json={
            "events": [
                {
                    "idempotency_key": f"a:{uuid.uuid4()}",
                    "event_type": "video_generation",
                    "model": "Veo 2",
                    "project_tag": "Client-X",
                    "status": "completed",
                    "output_count": 2,
                    "detected_at": (base + timedelta(minutes=10)).isoformat(),
                    "source": "simulated",
                }
            ]
        },
    )
    assert b1.status_code == 200
    assert b1.json()["accepted"] == 1

    b2 = client.post(
        "/api/v1/events/batch",
        headers={"Authorization": f"Bearer {t2}"},
        json={
            "events": [
                {
                    "idempotency_key": f"b:{uuid.uuid4()}",
                    "event_type": "video_generation",
                    "model": "Veo 2",
                    "project_tag": "Client-X",
                    "status": "completed",
                    "output_count": 1,
                    "detected_at": (base + timedelta(minutes=10, seconds=30)).isoformat(),
                    "source": "simulated",
                }
            ]
        },
    )
    assert b2.status_code == 200

    # End snapshot: 910 credits (actual_delta = 90 vs estimated = 75 -> variance = +15)
    s2 = client.post(
        "/api/v1/admin/balance-snapshots",
        headers=admin_headers,
        json={
            "observed_at": (base + timedelta(minutes=30)).isoformat(),
            "balance": "910",
            "source": "official_google_one",
            "evidence_note": "End of shift",
        },
    ).json()

    rec = client.post(
        "/api/v1/admin/reconciliation",
        headers=admin_headers,
        json={
            "start_snapshot_id": s1["id"],
            "end_snapshot_id": s2["id"],
            "notes": "Shift 1 check",
        },
    )
    assert rec.status_code == 201
    rec_data = rec.json()
    assert float(rec_data["actual_delta"]) == 90.0
    assert float(rec_data["estimated_delta"]) == 75.0
    assert float(rec_data["variance"]) == 15.0
    assert rec_data["status"] == "variance_review"
    assert len(rec_data["pro_rata_shares"]) == 2
    assert float(rec_data["pro_rata_shares"][0]["derived_pro_rata_actual"]) == 60.0
    assert float(rec_data["pro_rata_shares"][1]["derived_pro_rata_actual"]) == 30.0

    # Summary & CSV export
    summary = client.get("/api/v1/admin/summary", headers=admin_headers).json()
    assert float(summary["team_estimated_credits"]) == 75.0
    assert summary["total_events"] == 2
    assert summary["project_tags"][0]["project_tag"] == "Client-X"

    csv_resp = client.get("/api/v1/admin/reports/export", headers=admin_headers)
    assert csv_resp.status_code == 200
    assert "Client-X" in csv_resp.text


def test_ui_quote_credits_fallback_for_variable_duration(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    _uid, dev_token = _pair_user_device(client, admin_headers, "Priya")
    now = datetime.now(timezone.utc)

    resp = client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {dev_token}"},
        json={
            "idempotency_key": f"ui-quote:{uuid.uuid4()}",
            "event_type": "video_generation",
            "model": "Veo 3",
            "ui_quote_credits": "45",
            "status": "initiated",
            "detected_at": now.isoformat(),
            "source": "ui_observation",
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    assert float(data["estimated_net_credits"]) == 45.0
    assert data["needs_rate_review"] is False
