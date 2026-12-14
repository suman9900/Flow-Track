import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

ACCOUNT = "Team (team@example.com)"


def _pair_user_device(
    client: TestClient,
    admin_headers: dict[str, str],
    display_name: str,
) -> tuple[str, str]:
    u = client.post("/api/v1/admin/users", headers=admin_headers, json={"display_name": display_name}).json()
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


def _post_event(client: TestClient, token: str, detected_at: datetime, model: str, **extra) -> str:
    idem = f"dev:{uuid.uuid4()}"
    resp = client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "idempotency_key": idem,
            "event_type": "video_generation",
            "model": model,
            "status": "initiated",
            "detected_at": detected_at.isoformat(),
            **extra,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["event_id"]


def _post_balance(client: TestClient, token: str, balance: str) -> dict:
    resp = client.post(
        "/api/v1/device/balance-snapshots",
        headers={"Authorization": f"Bearer {token}"},
        json={"account_label": ACCOUNT, "balance": balance},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _events_by_id(client: TestClient, admin_headers: dict[str, str]) -> dict[str, dict]:
    return {e["id"]: e for e in client.get("/api/v1/admin/events", headers=admin_headers).json()}


def test_single_generation_gets_balance_drop(client: TestClient, admin_headers: dict[str, str]) -> None:
    _uid, token = _pair_user_device(client, admin_headers, "Suman")
    now = datetime.now(timezone.utc)

    first = _post_balance(client, token, "225")
    assert first["attributed_events"] == []

    event_id = _post_event(client, token, now, "Video · 720p · 5s x1")
    snap = _post_balance(client, token, "210")

    assert len(snap["attributed_events"]) == 1
    attribution = snap["attributed_events"][0]
    assert attribution["event_id"] == event_id
    assert float(attribution["observed_credits"]) == 15
    assert float(attribution["balance_before"]) == 225
    assert float(attribution["balance_after"]) == 210
    assert attribution["method"] == "balance_delta"

    ev = _events_by_id(client, admin_headers)[event_id]
    assert float(ev["observed_credits"]) == 15
    assert float(ev["estimate"]["net_estimate"]) == 15
    assert ev["estimate"]["needs_rate_review"] is False
    assert ev["estimate"]["calculation_version"].endswith("chart")

    # Same balance again (e.g. other tab) must not double-attribute.
    again = _post_balance(client, token, "210")
    assert again["attributed_events"] == []


def test_sequential_generations_each_get_their_own_cost(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _uid, token = _pair_user_device(client, admin_headers, "Seq")
    now = datetime.now(timezone.utc)

    _post_balance(client, token, "300")
    e1 = _post_event(client, token, now - timedelta(seconds=30), "Video · 720p · 5s x1")
    _post_balance(client, token, "285")
    e2 = _post_event(client, token, now, "Video · 1080p · 8s x1")
    _post_balance(client, token, "245")

    events = _events_by_id(client, admin_headers)
    assert float(events[e1]["observed_credits"]) == 15
    assert float(events[e2]["observed_credits"]) == 40
    assert float(events[e2]["balance_before"]) == 285
    assert float(events[e2]["balance_after"]) == 245



def _learned_prices(client: TestClient, admin_headers: dict[str, str]) -> dict[str, dict]:
    return {p["profile_key"]: p for p in client.get("/api/v1/admin/learned-prices", headers=admin_headers).json()}


def test_parse_generation_profile() -> None:
    from app.services.pricing import parse_generation_profile

    p = parse_generation_profile("Video · 720p · 5s crop_16_9 x2", None, "video_generation")
    assert p is not None
    assert p.key == "video · 720p · 5s · 16:9"
    assert p.outputs == 2
    assert p.settings["resolution"] == "720p"
    assert p.settings["duration"] == "5s"
    assert p.settings["aspect_ratio"] == "16:9"

    # Output multiplier is not part of the profile; different duration is.
    assert parse_generation_profile("Video · 720p · 5s crop_16_9 x1").key == p.key
    assert parse_generation_profile("Video · 720p · 8s crop_16_9 x1").key != p.key
    # Model names stay in the key so different models are priced separately.
    veo_fast = parse_generation_profile("Veo 3.1 - Fast · 720p · 8s")
    assert veo_fast is not None and "veo" in veo_fast.key and "fast" in veo_fast.key


def test_lone_generation_teaches_price_and_next_one_is_priced_immediately(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _uid, token = _pair_user_device(client, admin_headers, "Learner")
    now = datetime.now(timezone.utc)

    _post_balance(client, token, "225")
    _post_event(client, token, now - timedelta(minutes=2), "Video · 1080p · 5s crop_16_9 x1")
    _post_balance(client, token, "210")

    prices = _learned_prices(client, admin_headers)
    assert float(prices["video · 1080p · 5s · 16:9"]["credits_per_output"]) == 15
    assert prices["video · 1080p · 5s · 16:9"]["sample_count"] == 1

    # A new generation with the same settings (x2 outputs) is priced from settings straight away.
    resp = client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "idempotency_key": f"dev:{uuid.uuid4()}",
            "event_type": "video_generation",
            "model": "Video · 1080p · 5s crop_16_9 x2",
            "status": "initiated",
            "detected_at": now.isoformat(),
        },
    )
    assert float(resp.json()["estimated_net_credits"]) == 30
    assert resp.json()["needs_rate_review"] is False


def test_two_devices_click_together_each_charged_own_settings_price(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    alice_id, alice = _pair_user_device(client, admin_headers, "Alice")
    bob_id, bob = _pair_user_device(client, admin_headers, "Bob")
    now = datetime.now(timezone.utc)
    cheap = "Video · 720p · 5s crop_16_9 x1"
    pricey = "Video · 1080p · 8s crop_16_9 x1"

    # Learn both prices from lone generations.
    _post_balance(client, alice, "500")
    _post_event(client, alice, now - timedelta(minutes=10), cheap)
    _post_balance(client, alice, "485")
    _post_event(client, bob, now - timedelta(minutes=8), pricey)
    _post_balance(client, bob, "445")

    # Both click at the same moment; Alice's click is (slightly) older.
    a = _post_event(client, alice, now - timedelta(seconds=2), cheap)
    b = _post_event(client, bob, now - timedelta(seconds=1), pricey)

    # Flow deducts Bob's generation first: 445 -> 405 (40), seen on Bob's screen.
    snap = _post_balance(client, bob, "405")
    assert [x["event_id"] for x in snap["attributed_events"]] == [b]
    assert snap["attributed_events"][0]["method"] == "learned_match"

    # Then Alice's: 405 -> 390 (15). Seen on Alice's screen; Bob's screen repeats 390 (no double count).
    snap2 = _post_balance(client, alice, "390")
    assert [x["event_id"] for x in snap2["attributed_events"]] == [a]
    assert _post_balance(client, bob, "390")["attributed_events"] == []

    events = _events_by_id(client, admin_headers)
    assert events[a]["user_id"] == alice_id and float(events[a]["observed_credits"]) == 15
    assert events[b]["user_id"] == bob_id and float(events[b]["observed_credits"]) == 40


def test_combined_drop_split_by_settings_prices(client: TestClient, admin_headers: dict[str, str]) -> None:
    _aid, alice = _pair_user_device(client, admin_headers, "A")
    _bid, bob = _pair_user_device(client, admin_headers, "B")
    now = datetime.now(timezone.utc)
    cheap = "Video · 720p · 5s x1"
    pricey = "Video · 1080p · 8s x1"

    _post_balance(client, alice, "500")
    _post_event(client, alice, now - timedelta(minutes=10), cheap)
    _post_balance(client, alice, "485")
    _post_event(client, bob, now - timedelta(minutes=8), pricey)
    _post_balance(client, bob, "445")

    a = _post_event(client, alice, now - timedelta(seconds=2), cheap)
    b = _post_event(client, bob, now - timedelta(seconds=1), pricey)
    snap = _post_balance(client, alice, "390")  # 55 = 15 + 40 in one drop

    assert {x["event_id"] for x in snap["attributed_events"]} == {a, b}
    events = _events_by_id(client, admin_headers)
    assert float(events[a]["observed_credits"]) == 15
    assert float(events[b]["observed_credits"]) == 40


def test_new_settings_get_remainder_and_are_learned(client: TestClient, admin_headers: dict[str, str]) -> None:
    _aid, alice = _pair_user_device(client, admin_headers, "A")
    _bid, bob = _pair_user_device(client, admin_headers, "B")
    now = datetime.now(timezone.utc)
    known = "Video · 720p · 5s x1"
    brand_new = "Video · 4k · 8s x1"

    _post_balance(client, alice, "500")
    _post_event(client, alice, now - timedelta(minutes=10), known)
    _post_balance(client, alice, "485")

    a = _post_event(client, alice, now - timedelta(seconds=2), known)
    b = _post_event(client, bob, now - timedelta(seconds=1), brand_new)
    _post_balance(client, bob, "385")  # 100 = 15 (known) + 85 (new)

    events = _events_by_id(client, admin_headers)
    assert float(events[a]["observed_credits"]) == 15
    assert float(events[b]["observed_credits"]) == 85
    assert events[b]["observed_credits_method"] == "learned_remainder"
    assert float(_learned_prices(client, admin_headers)["video · 4k · 8s"]["credits_per_output"]) == 85


def test_unknown_concurrent_settings_flagged_for_review_without_cascading(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    _uid, token = _pair_user_device(client, admin_headers, "Review")
    now = datetime.now(timezone.utc)

    _post_balance(client, token, "100")
    failed = _post_event(client, token, now - timedelta(seconds=40), "Model X")
    client.post(
        "/api/v1/events",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "idempotency_key": _events_by_id(client, admin_headers)[failed]["idempotency_key"],
            "event_type": "video_generation",
            "model": "Model X",
            "status": "failed",
            "detected_at": (now - timedelta(seconds=40)).isoformat(),
        },
    )
    y = _post_event(client, token, now - timedelta(seconds=20), "Model Y")
    z = _post_event(client, token, now - timedelta(seconds=10), "Model Z")

    snap = _post_balance(client, token, "80")
    assert snap["attributed_events"] == []

    events = _events_by_id(client, admin_headers)
    assert events[failed]["observed_credits_method"] is None
    for eid in (y, z):
        assert events[eid]["observed_credits"] is None
        assert events[eid]["observed_credits_method"] == "needs_review"
        assert events[eid]["estimate"]["needs_rate_review"] is True

    # A later, unrelated drop must not be pinned on the flagged generations.
    assert _post_balance(client, token, "70")["attributed_events"] == []


def test_admin_can_set_profile_price(client: TestClient, admin_headers: dict[str, str]) -> None:
    _uid, token = _pair_user_device(client, admin_headers, "Admin Price")
    now = datetime.now(timezone.utc)
    _post_balance(client, token, "300")
    _post_event(client, token, now - timedelta(minutes=3), "Video · 1080p · 5s x1")
    _post_balance(client, token, "285")

    price = _learned_prices(client, admin_headers)["video · 1080p · 5s"]
    pending = _post_event(client, token, now, "Video · 1080p · 5s x1")

    resp = client.patch(
        f"/api/v1/admin/learned-prices/{price['id']}",
        headers=admin_headers,
        json={"credits_per_output": "20", "reason": "Flow raised price"},
    )
    assert resp.status_code == 200
    assert resp.json()["source"] == "admin"
    assert float(_events_by_id(client, admin_headers)[pending]["estimate"]["net_estimate"]) == 20


def test_balance_increase_is_not_attributed(client: TestClient, admin_headers: dict[str, str]) -> None:
    _uid, token = _pair_user_device(client, admin_headers, "TopUp")
    now = datetime.now(timezone.utc)
    _post_balance(client, token, "50")
    _post_event(client, token, now, "Model")
    snap = _post_balance(client, token, "1000")
    assert snap["attributed_events"] == []
