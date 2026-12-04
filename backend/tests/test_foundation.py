import base64
import json
import uuid
from datetime import timedelta

from fastapi.testclient import TestClient

from app.core.security import hash_secret_token, utc_now
from app.db.session import get_db
from app.models.models import PairingCode


def test_health_and_admin_auth(client: TestClient) -> None:
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    bad_login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@test.local", "password": "wrong-password"},
    )
    assert bad_login.status_code == 401

    good_login = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@test.local", "password": "TestAdminPass123!"},
    )
    assert good_login.status_code == 200
    token = good_login.json()["access_token"]

    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["email"] == "admin@test.local"
    assert me.json()["role"] == "admin"


def test_dynamic_multi_user_and_multi_device_scaling(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    """Section 18 acceptance test: create 5+ users and 7+ devices (including multi-device users)."""
    created_users = []
    for idx in range(5):
        resp = client.post(
            "/api/v1/admin/users",
            headers=admin_headers,
            json={
                "display_name": f"Designer {idx + 1}",
                "role": "member",
                "daily_credit_budget": "100.0",
            },
        )
        assert resp.status_code == 201
        created_users.append(resp.json())

    # Assign 7 devices across the 5 users (User 0 gets 2, User 1 gets 2, Users 2..4 get 1 each).
    assignments = [0, 0, 1, 1, 2, 3, 4]
    paired_devices = []

    for dev_idx, user_idx in enumerate(assignments):
        target_user = created_users[user_idx]
        code_resp = client.post(
            "/api/v1/admin/pairing-codes",
            headers=admin_headers,
            json={
                "target_user_id": target_user["id"],
                "suggested_device_name": f"Workstation-{dev_idx + 1}",
            },
        )
        assert code_resp.status_code == 201
        code_data = code_resp.json()

        # Verify 1-click pairing bundle decodes cleanly
        bundle = json.loads(base64.urlsafe_b64decode(code_data["pairing_bundle"]).decode("utf-8"))
        assert bundle["pairing_code"] == code_data["pairing_code"]

        device_uuid = str(uuid.uuid4())
        pair_resp = client.post(
            "/api/v1/devices/pair",
            json={
                "device_uuid": device_uuid,
                "pairing_code": code_data["pairing_code"],
                "extension_version": "0.1.0",
            },
        )
        assert pair_resp.status_code == 200
        paired = pair_resp.json()
        assert paired["assigned_user"]["id"] == target_user["id"]
        assert paired["device_name"] == f"Workstation-{dev_idx + 1}"
        paired_devices.append(paired)

    # Verify all 7 devices heartbeat and see teammates active
    for dev in paired_devices:
        hb = client.post(
            "/api/v1/devices/heartbeat",
            headers={"Authorization": f"Bearer {dev['device_token']}"},
            json={
                "extension_version": "0.1.0",
                "detector_health": {"status": "stub", "probes": {}},
            },
        )
        assert hb.status_code == 200

    # Last device heartbeat should observe other users' devices online
    hb_last = client.post(
        "/api/v1/devices/heartbeat",
        headers={"Authorization": f"Bearer {paired_devices[-1]['device_token']}"},
        json={"extension_version": "0.1.0"},
    )
    assert hb_last.status_code == 200
    assert hb_last.json()["active_teammates_count"] == 6

    users_list = client.get("/api/v1/admin/users", headers=admin_headers).json()
    assert len(users_list) >= 6  # 1 bootstrap admin + 5 created users

    devices_list = client.get("/api/v1/admin/devices", headers=admin_headers).json()
    assert len(devices_list) == 7
    assert all(d["is_online"] is True for d in devices_list)


def test_pairing_code_single_use_and_expiry(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    user_resp = client.post(
        "/api/v1/admin/users",
        headers=admin_headers,
        json={"display_name": "Alice", "role": "member"},
    )
    user_id = user_resp.json()["id"]

    code_resp = client.post(
        "/api/v1/admin/pairing-codes",
        headers=admin_headers,
        json={"target_user_id": user_id},
    )
    code = code_resp.json()["pairing_code"]

    second_code_resp = client.post(
        "/api/v1/admin/pairing-codes",
        headers=admin_headers,
        json={"target_user_id": user_id},
    )
    second_code = second_code_resp.json()["pairing_code"]
    assert second_code != code
    assert second_code_resp.json()["pairing_bundle"] != code_resp.json()["pairing_bundle"]

    first_pair = client.post(
        "/api/v1/devices/pair",
        json={"device_uuid": str(uuid.uuid4()), "pairing_code": code},
    )
    assert first_pair.status_code == 200

    # Reusing the same one-time code must fail
    second_pair = client.post(
        "/api/v1/devices/pair",
        json={"device_uuid": str(uuid.uuid4()), "pairing_code": code},
    )
    assert second_pair.status_code == 400
    assert "already used" in second_pair.json()["detail"].lower()

    # Expired code must fail
    override = client.app.dependency_overrides[get_db]
    db = next(override())
    try:
        expired_raw = "FLT-EXPD-1234-5678"
        db.add(
            PairingCode(
                code_hash=hash_secret_token(expired_raw),
                target_user_id=uuid.UUID(user_id),
                expires_at=utc_now() - timedelta(minutes=5),
            )
        )
        db.commit()
    finally:
        db.close()

    expired_pair = client.post(
        "/api/v1/devices/pair",
        json={"device_uuid": str(uuid.uuid4()), "pairing_code": expired_raw},
    )
    assert expired_pair.status_code == 400
    assert "expired" in expired_pair.json()["detail"].lower()


def test_device_token_scope_revocation_reassignment_and_repair(
    client: TestClient,
    admin_headers: dict[str, str],
) -> None:
    alice = client.post("/api/v1/admin/users", headers=admin_headers, json={"display_name": "Alice"}).json()
    bob = client.post("/api/v1/admin/users", headers=admin_headers, json={"display_name": "Bob"}).json()

    code1 = client.post(
        "/api/v1/admin/pairing-codes",
        headers=admin_headers,
        json={"target_user_id": alice["id"], "suggested_device_name": "Office-PC-1"},
    ).json()["pairing_code"]

    device_uuid = str(uuid.uuid4())
    paired = client.post(
        "/api/v1/devices/pair",
        json={"device_uuid": device_uuid, "pairing_code": code1},
    ).json()
    dev_token = paired["device_token"]
    dev_id = paired["device_id"]

    # Device token can read /device/me and /extension/config, but NOT admin endpoints
    assert client.get("/api/v1/device/me", headers={"Authorization": f"Bearer {dev_token}"}).status_code == 200
    assert client.get("/api/v1/extension/config", headers={"Authorization": f"Bearer {dev_token}"}).status_code == 200
    assert client.get("/api/v1/admin/users", headers={"Authorization": f"Bearer {dev_token}"}).status_code == 401

    # Reassign device to Bob
    reassign = client.patch(
        f"/api/v1/admin/devices/{dev_id}",
        headers=admin_headers,
        json={"user_id": bob["id"], "reason": "Alice moved to new laptop"},
    )
    assert reassign.status_code == 200
    assert reassign.json()["user_id"] == bob["id"]
    assert client.get("/api/v1/device/me", headers={"Authorization": f"Bearer {dev_token}"}).json()["assigned_user"]["id"] == bob["id"]

    # Revoke device -> old token immediately rejected
    revoke = client.patch(
        f"/api/v1/admin/devices/{dev_id}",
        headers=admin_headers,
        json={"status": "revoked", "reason": "Extension reinstalled"},
    )
    assert revoke.status_code == 200
    assert client.get("/api/v1/device/me", headers={"Authorization": f"Bearer {dev_token}"}).status_code == 401

    # Re-pair same device_uuid with a new pairing code -> issues fresh token
    code2 = client.post(
        "/api/v1/admin/pairing-codes",
        headers=admin_headers,
        json={"target_user_id": alice["id"]},
    ).json()["pairing_code"]
    repaired = client.post(
        "/api/v1/devices/pair",
        json={"device_uuid": device_uuid, "pairing_code": code2},
    ).json()
    new_token = repaired["device_token"]
    assert new_token != dev_token
    assert client.get("/api/v1/device/me", headers={"Authorization": f"Bearer {new_token}"}).status_code == 200

    # Deactivating Alice immediately blocks her device
    client.patch(
        f"/api/v1/admin/users/{alice['id']}",
        headers=admin_headers,
        json={"active": False},
    )
    assert client.get("/api/v1/device/me", headers={"Authorization": f"Bearer {new_token}"}).status_code == 403

    # Verify audit trail captured pairing, reassignment, revocation, re-pairing, and deactivation
    audit_actions = [e["action"] for e in client.get("/api/v1/admin/audit-log", headers=admin_headers).json()]
    assert "device_paired" in audit_actions
    assert "device_reassigned" in audit_actions
    assert "device_revoked" in audit_actions
    assert "device_repaired" in audit_actions
    assert "user_updated" in audit_actions
