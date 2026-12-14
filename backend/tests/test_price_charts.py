import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi.testclient import TestClient

from app.services.price_charts import OMNI_FLASH_12_720P, chart_credits_for_duration

ACCOUNT = "Team (team@example.com)"

# Official Omni Flash 1.2 – 720p chart supplied by the team.
EXPECTED_CHART = {
    3: (9, "3 × 3"),
    4: (12, "4 × 3"),
    5: (15, "5 × 3"),
    6: (18, "6 × 3"),
    8: (24, "8 × 3"),
    10: (30, "10 × 3"),
    11: (36, "(10 × 3) + (1 × 6)"),
    12: (42, "(10 × 3) + (2 × 6)"),
    13: (48, "(10 × 3) + (3 × 6)"),
    14: (54, "(10 × 3) + (4 × 6)"),
    15: (60, "(10 × 3) + (5 × 6)"),
}


def _pair(client: TestClient, admin_headers: dict[str, str], name: str) -> tuple[str, str]:
    u = client.post("/api/v1/admin/users", headers=admin_headers, json={"display_name": name}).json()
    code = client.post(
        "/api/v1/admin/pairing-codes", headers=admin_headers, json={"target_user_id": u["id"]}
    ).json()["pairing_code"]
    paired = client.post(
        "/api/v1/devices/pair", json={"device_uuid": str(uuid.uuid4()), "pairing_code": code}
    ).json()
    return u["id"], paired["device_token"]


def _event(client: TestClient, token: str, model: str, detected_at: datetime) -> dict:
    resp = client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "idempotency_key": f"dev:{uuid.uuid4()}",
            "event_type": "video_generation",
            "model": model,
            "status": "initiated",
            "detected_at": detected_at.isoformat(),
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _balance(client: TestClient, token: str, balance: str) -> dict:
    resp = client.post(
        "/api/v1/device/balance-snapshots",
        headers={"Authorization": f"Bearer {token}"},
        json={"account_label": ACCOUNT, "balance": balance},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _events(client: TestClient, admin_headers: dict[str, str]) -> dict[str, dict]:
    return {e["id"]: e for e in client.get("/api/v1/admin/events", headers=admin_headers).json()}


def test_chart_formula_matches_official_table() -> None:
    for seconds, (total, breakdown) in EXPECTED_CHART.items():
        got_total, got_breakdown = chart_credits_for_duration(OMNI_FLASH_12_720P["tiers_json"], Decimal(seconds))
        assert got_total == total, seconds
        assert got_breakdown == breakdown, seconds


def test_default_chart_seeded_and_previewed(client: TestClient, admin_headers: dict[str, str]) -> None:
    charts = client.get("/api/v1/admin/price-charts", headers=admin_headers).json()
    assert len(charts) == 1
    chart = charts[0]
    assert chart["model_name"] == "Omni Flash 1.2"
    assert chart["resolution"] == "720p"
    assert chart["is_default"] is True
    preview = {int(r["seconds"]): (int(r["total"]), r["calculation"]) for r in chart["preview"]}
    assert preview[3] == EXPECTED_CHART[3]
    assert preview[13] == EXPECTED_CHART[13]
    assert preview[15] == EXPECTED_CHART[15]
    assert min(preview) == 3 and max(preview) == 15


def test_generation_priced_from_chart_immediately(client: TestClient, admin_headers: dict[str, str]) -> None:
    _uid, token = _pair(client, admin_headers, "Chart User")
    now = datetime.now(timezone.utc)

    r13 = _event(client, token, "Video · 720p · 13s crop_16_9 x1", now)
    assert float(r13["estimated_net_credits"]) == 48
    assert r13["needs_rate_review"] is False

    r8x2 = _event(client, token, "Video · 720p · 8s crop_9_16 x2", now)
    assert float(r8x2["estimated_net_credits"]) == 48  # 24 per output × 2

    events = _events(client, admin_headers)
    assert events[r13["event_id"]]["credit_breakdown"] == "(10 × 3) + (3 × 6)"
    assert events[r13["event_id"]]["estimate"]["calculation_version"].endswith("chart")
    assert events[r8x2["event_id"]]["credit_breakdown"] == "[8 × 3] × 2 outputs"


def test_named_model_in_label_uses_chart(client: TestClient, admin_headers: dict[str, str]) -> None:
    _uid, token = _pair(client, admin_headers, "Named")
    r = _event(client, token, "Omni Flash 1.2 · 720p · 11s", datetime.now(timezone.utc))
    assert float(r["estimated_net_credits"]) == 36


def test_duration_outside_chart_range_is_flagged(client: TestClient, admin_headers: dict[str, str]) -> None:
    _uid, token = _pair(client, admin_headers, "Too Long")
    r = _event(client, token, "Video · 720p · 20s crop_16_9 x1", datetime.now(timezone.utc))
    assert r["estimated_net_credits"] is None
    assert r["needs_rate_review"] is True
    ev = _events(client, admin_headers)[r["event_id"]]
    assert "outside" in ev["chart_issue"]
    assert ev["credit_breakdown"] is None


def test_concurrent_users_split_by_chart(client: TestClient, admin_headers: dict[str, str]) -> None:
    alice_id, alice = _pair(client, admin_headers, "Alice")
    bob_id, bob = _pair(client, admin_headers, "Bob")
    now = datetime.now(timezone.utc)

    _balance(client, alice, "500")
    a = _event(client, alice, "Video · 720p · 5s crop_16_9 x1", now - timedelta(seconds=2))["event_id"]
    b = _event(client, bob, "Video · 720p · 12s crop_16_9 x1", now - timedelta(seconds=1))["event_id"]

    snap = _balance(client, bob, "443")  # 15 + 42 = 57 in one combined drop
    assert {x["event_id"] for x in snap["attributed_events"]} == {a, b}

    events = _events(client, admin_headers)
    assert events[a]["user_id"] == alice_id and float(events[a]["estimate"]["net_estimate"]) == 15
    assert events[b]["user_id"] == bob_id and float(events[b]["estimate"]["net_estimate"]) == 42


def test_chart_mismatch_keeps_chart_price_but_records_balance(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _uid, token = _pair(client, admin_headers, "Mismatch")
    now = datetime.now(timezone.utc)
    _balance(client, token, "100")
    eid = _event(client, token, "Video · 720p · 5s x1", now)["event_id"]
    _balance(client, token, "82")  # balance says 18, chart says 15

    ev = _events(client, admin_headers)[eid]
    assert float(ev["estimate"]["net_estimate"]) == 15
    assert float(ev["observed_credits"]) == 18
    # Chart-priced settings are not "learned".
    assert client.get("/api/v1/admin/learned-prices", headers=admin_headers).json() == []


def test_admin_can_edit_chart_and_events_are_repriced(client: TestClient, admin_headers: dict[str, str]) -> None:
    _uid, token = _pair(client, admin_headers, "Editor")
    eid = _event(client, token, "Video · 720p · 12s x1", datetime.now(timezone.utc))["event_id"]
    chart = client.get("/api/v1/admin/price-charts", headers=admin_headers).json()[0]

    resp = client.patch(
        f"/api/v1/admin/price-charts/{chart['id']}",
        headers=admin_headers,
        json={
            "tiers": [
                {"up_to_seconds": 10, "credits_per_second": 4},
                {"up_to_seconds": 15, "credits_per_second": 8},
            ],
            "reason": "Flow price update",
        },
    )
    assert resp.status_code == 200, resp.text
    assert float(_events(client, admin_headers)[eid]["estimate"]["net_estimate"]) == 56  # 40 + 16
