import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient


def _pair(client: TestClient, admin_headers: dict[str, str], name: str) -> str:
    u = client.post("/api/v1/admin/users", headers=admin_headers, json={"display_name": name}).json()
    code = client.post(
        "/api/v1/admin/pairing-codes", headers=admin_headers, json={"target_user_id": u["id"]}
    ).json()["pairing_code"]
    return client.post(
        "/api/v1/devices/pair", json={"device_uuid": str(uuid.uuid4()), "pairing_code": code}
    ).json()["device_token"]


def _send(client: TestClient, token: str, key: str, status: str, when: datetime) -> dict:
    resp = client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "idempotency_key": key,
            "event_type": "video_generation",
            "model": "Video · 720p · 5s x1",
            "status": status,
            "detected_at": when.isoformat(),
        },
    )
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


def test_api_timestamps_carry_a_utc_offset(client: TestClient, admin_headers: dict[str, str]) -> None:
    """Naive timestamps are read as *local* time by browsers and shift every time in the dashboard."""
    token = _pair(client, admin_headers, "Clock")
    now = datetime.now(timezone.utc).replace(microsecond=0)
    _send(client, token, "clock:1", "initiated", now)

    event = client.get("/api/v1/admin/events", headers=admin_headers).json()[0]
    for value in (event["detected_at"], event["estimate"]["calculated_at"]):
        parsed = datetime.fromisoformat(value)
        assert parsed.tzinfo is not None and parsed.utcoffset() == timedelta(0), value
    assert datetime.fromisoformat(event["detected_at"]) == now

    users = client.get("/api/v1/admin/users", headers=admin_headers).json()
    assert all(datetime.fromisoformat(u["created_at"]).tzinfo is not None for u in users)


def test_late_report_cannot_overwrite_a_finished_generation(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    token = _pair(client, admin_headers, "Order")
    now = datetime.now(timezone.utc)
    _send(client, token, "order:1", "initiated", now)
    _send(client, token, "order:1", "completed", now)
    # The extension's 10-minute orphan timer reports "unknown" afterwards; it must not downgrade the result.
    _send(client, token, "order:1", "unknown", now)
    _send(client, token, "order:1", "initiated", now)

    event = client.get("/api/v1/admin/events", headers=admin_headers).json()[0]
    assert event["status"] == "completed"


def test_progress_still_moves_forward(client: TestClient, admin_headers: dict[str, str]) -> None:
    token = _pair(client, admin_headers, "Forward")
    now = datetime.now(timezone.utc)
    _send(client, token, "fwd:1", "initiated", now)
    _send(client, token, "fwd:1", "pending", now)
    assert client.get("/api/v1/admin/events", headers=admin_headers).json()[0]["status"] == "pending"
    _send(client, token, "fwd:1", "failed", now)
    assert client.get("/api/v1/admin/events", headers=admin_headers).json()[0]["status"] == "failed"


def test_balance_charge_confirms_the_generation(client: TestClient, admin_headers: dict[str, str]) -> None:
    token = _pair(client, admin_headers, "Charged")
    headers = {"Authorization": f"Bearer {token}"}
    now = datetime.now(timezone.utc)
    client.post("/api/v1/device/balance-snapshots", headers=headers, json={"account_label": "Acct", "balance": "100"})
    _send(client, token, "chg:1", "initiated", now)
    # Simulate the extension's 10 minute orphan report arriving first.
    _send(client, token, "chg:1", "unknown", now)
    client.post("/api/v1/device/balance-snapshots", headers=headers, json={"account_label": "Acct", "balance": "85"})

    event = client.get("/api/v1/admin/events", headers=admin_headers).json()[0]
    assert event["status"] == "completed"
    assert event["detection_confidence"] != "low"
    summary = client.get("/api/v1/admin/summary", headers=admin_headers).json()
    assert summary["low_confidence_count"] == 0


def test_validation_errors_use_readable_detail(client: TestClient, admin_headers: dict[str, str]) -> None:
    resp = client.post(
        "/api/v1/admin/balance-snapshots",
        headers=admin_headers,
        json={"account_label": "x", "balance": "-1"},
    )
    assert resp.status_code == 422
    assert isinstance(resp.json()["detail"], list) and "msg" in resp.json()["detail"][0]
