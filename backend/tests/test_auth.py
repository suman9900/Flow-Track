import uuid
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings, get_settings
from app.core.security import hash_password, utc_now, validate_password_strength
from app.db.session import get_db
from app.models.models import User
from app.services.bootstrap import ensure_bootstrap_data

STRONG = "Correct-Horse-Battery-42"


def _db(client: TestClient):
    return next(client.app.dependency_overrides[get_db]())


def _setup(client: TestClient, **overrides):
    body = {"display_name": "Owner", "email": "owner@company.com", "password": STRONG, **overrides}
    return client.post("/api/v1/auth/setup", json=body)


def _login(client: TestClient, email: str, password: str):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def fresh_settings():
    """Lets a test change environment variables that Settings reads, then restores the cache."""
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


# --- First-run setup: the admin creates their own credentials -------------------------------------


def test_first_run_creates_admin_with_chosen_credentials(empty_client: TestClient) -> None:
    status = empty_client.get("/api/v1/auth/setup-status").json()
    assert status == {"setup_required": True, "setup_token_required": False}

    created = _setup(empty_client)
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["user"]["email"] == "owner@company.com"
    assert body["user"]["role"] == "admin"
    assert body["must_change_password"] is False

    # The returned session works immediately, and the page switches to normal sign-in.
    assert empty_client.get("/api/v1/admin/users", headers=_auth(body["access_token"])).status_code == 200
    assert empty_client.get("/api/v1/auth/setup-status").json()["setup_required"] is False

    assert _login(empty_client, "owner@company.com", STRONG).status_code == 200
    assert _login(empty_client, "OWNER@company.com ", STRONG).status_code == 200


def test_setup_works_only_once(empty_client: TestClient) -> None:
    assert _setup(empty_client).status_code == 201
    second = _setup(empty_client, email="intruder@evil.com", password="Another-Strong-Pass-9")
    assert second.status_code == 409
    assert _login(empty_client, "intruder@evil.com", "Another-Strong-Pass-9").status_code == 401


@pytest.mark.parametrize(
    "password",
    ["short1", "onlyletterslongenough", "123456789012345", "ChangeMeNow123!", "aaaaaaaaaaaa1"],
)
def test_setup_rejects_weak_passwords(empty_client: TestClient, password: str) -> None:
    resp = _setup(empty_client, password=password)
    assert resp.status_code == 422
    assert empty_client.get("/api/v1/auth/setup-status").json()["setup_required"] is True


def test_setup_rejects_password_containing_email_name_and_bad_email(empty_client: TestClient) -> None:
    assert _setup(empty_client, email="johnsmith@company.com", password="johnsmith-2026-pass").status_code == 422
    assert _setup(empty_client, email="not-an-email").status_code == 422


def test_setup_token_is_required_when_configured(
    empty_client: TestClient, monkeypatch: pytest.MonkeyPatch, fresh_settings: None
) -> None:
    monkeypatch.setenv("ADMIN_SETUP_TOKEN", "let-me-in-123")
    get_settings.cache_clear()

    assert empty_client.get("/api/v1/auth/setup-status").json()["setup_token_required"] is True
    assert _setup(empty_client).status_code == 403
    assert _setup(empty_client, setup_token="wrong").status_code == 403
    assert _setup(empty_client, setup_token="let-me-in-123").status_code == 201


def test_there_is_no_default_admin(empty_client: TestClient) -> None:
    assert _login(empty_client, "admin@example.com", "ChangeMeNow123!").status_code == 401


def test_weak_bootstrap_password_does_not_create_an_admin(
    empty_client: TestClient, monkeypatch: pytest.MonkeyPatch, fresh_settings: None
) -> None:
    monkeypatch.setenv("ADMIN_BOOTSTRAP_EMAIL", "admin@example.com")
    monkeypatch.setenv("ADMIN_BOOTSTRAP_PASSWORD", "ChangeMeNow123!")
    get_settings.cache_clear()
    db = _db(empty_client)
    ensure_bootstrap_data(db)
    assert db.query(User).filter(User.role == "admin").count() == 0
    assert empty_client.get("/api/v1/auth/setup-status").json()["setup_required"] is True


# --- Sign-in protection ----------------------------------------------------------------------


def test_wrong_password_and_unknown_email_look_identical(client: TestClient) -> None:
    wrong = _login(client, "admin@test.local", "nope-nope-nope")
    unknown = _login(client, "nobody@test.local", "nope-nope-nope")
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_account_locks_after_repeated_failures_then_recovers(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, fresh_settings: None
) -> None:
    monkeypatch.setenv("MAX_LOGIN_ATTEMPTS", "3")
    get_settings.cache_clear()

    for _ in range(3):
        assert _login(client, "admin@test.local", "wrong-password-1").status_code == 401

    locked = _login(client, "admin@test.local", "TestAdminPass123!")  # even the right password is refused
    assert locked.status_code == 429
    assert "Try again in" in locked.json()["detail"]

    db = _db(client)
    admin = db.query(User).filter(User.email == "admin@test.local").one()
    assert admin.locked_until is not None
    admin.locked_until = utc_now() - timedelta(minutes=1)
    db.commit()

    assert _login(client, "admin@test.local", "TestAdminPass123!").status_code == 200
    db.refresh(admin)
    assert admin.failed_login_attempts == 0


def test_successful_login_resets_failure_counter(client: TestClient, monkeypatch: pytest.MonkeyPatch, fresh_settings: None) -> None:
    monkeypatch.setenv("MAX_LOGIN_ATTEMPTS", "3")
    get_settings.cache_clear()
    for _ in range(2):
        _login(client, "admin@test.local", "wrong-password-1")
    assert _login(client, "admin@test.local", "TestAdminPass123!").status_code == 200
    for _ in range(2):
        assert _login(client, "admin@test.local", "wrong-password-1").status_code == 401
    assert _login(client, "admin@test.local", "TestAdminPass123!").status_code == 200


def test_member_without_password_cannot_sign_in(client: TestClient, admin_headers: dict[str, str]) -> None:
    client.post("/api/v1/admin/users", headers=admin_headers, json={"display_name": "Member", "email": "m@test.local"})
    assert _login(client, "m@test.local", "anything-at-all-1").status_code == 401


# --- Changing the password ---------------------------------------------------------------------


def test_change_password_signs_out_other_sessions(client: TestClient) -> None:
    old = _login(client, "admin@test.local", "TestAdminPass123!").json()["access_token"]
    other = _login(client, "admin@test.local", "TestAdminPass123!").json()["access_token"]

    resp = client.post(
        "/api/v1/auth/change-password",
        headers=_auth(old),
        json={"current_password": "TestAdminPass123!", "new_password": STRONG},
    )
    assert resp.status_code == 200, resp.text
    new_token = resp.json()["access_token"]

    assert client.get("/api/v1/admin/users", headers=_auth(new_token)).status_code == 200
    stale = client.get("/api/v1/admin/users", headers=_auth(other))
    assert stale.status_code == 401
    assert "no longer valid" in stale.json()["detail"]
    assert client.get("/api/v1/admin/users", headers=_auth(old)).status_code == 401

    assert _login(client, "admin@test.local", "TestAdminPass123!").status_code == 401
    assert _login(client, "admin@test.local", STRONG).status_code == 200


def test_change_password_validation(client: TestClient, admin_headers: dict[str, str]) -> None:
    def change(current: str, new: str):
        return client.post(
            "/api/v1/auth/change-password",
            headers=admin_headers,
            json={"current_password": current, "new_password": new},
        )

    wrong_current = change("not-my-password-1", STRONG)
    assert wrong_current.status_code == 400  # 400, not 401: must not look like an expired session
    assert "incorrect" in wrong_current.json()["detail"]
    assert change("TestAdminPass123!", "TestAdminPass123!").status_code == 400
    assert change("TestAdminPass123!", "short1").status_code == 422
    assert change("TestAdminPass123!", "ChangeMeNow123!").status_code == 422
    # Nothing changed: the original password still works.
    assert _login(client, "admin@test.local", "TestAdminPass123!").status_code == 200


def test_default_password_forces_a_change_before_anything_else(client: TestClient) -> None:
    db = _db(client)
    db.add(
        User(
            display_name="Legacy Admin",
            email="legacy@test.local",
            password_hash=hash_password("ChangeMeNow123!"),
            role="admin",
            active=True,
        )
    )
    db.commit()

    login = _login(client, "legacy@test.local", "ChangeMeNow123!")
    assert login.status_code == 200
    assert login.json()["must_change_password"] is True
    restricted = login.json()["access_token"]

    blocked = client.get("/api/v1/admin/users", headers=_auth(restricted))
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == "Password change required"
    assert client.get("/api/v1/auth/me", headers=_auth(restricted)).json()["email"] == "legacy@test.local"

    changed = client.post(
        "/api/v1/auth/change-password",
        headers=_auth(restricted),
        json={"current_password": "ChangeMeNow123!", "new_password": "Brand-New-Passphrase-77"},
    )
    assert changed.status_code == 200
    assert changed.json()["must_change_password"] is False
    assert client.get("/api/v1/admin/users", headers=_auth(changed.json()["access_token"])).status_code == 200
    assert client.get("/api/v1/admin/users", headers=_auth(restricted)).status_code == 401  # restricted token is dead


# --- Admin management rules --------------------------------------------------------------------


def test_new_admin_password_must_be_strong(client: TestClient, admin_headers: dict[str, str]) -> None:
    weak = client.post(
        "/api/v1/admin/users",
        headers=admin_headers,
        json={"display_name": "Co-admin", "role": "admin", "email": "co@test.local", "password": "password1234"},
    )
    assert weak.status_code == 422
    strong = client.post(
        "/api/v1/admin/users",
        headers=admin_headers,
        json={"display_name": "Co-admin", "role": "admin", "email": "co@test.local", "password": STRONG},
    )
    assert strong.status_code == 201
    assert _login(client, "co@test.local", STRONG).status_code == 200


def test_user_without_password_cannot_be_promoted_to_admin(client: TestClient, admin_headers: dict[str, str]) -> None:
    member = client.post("/api/v1/admin/users", headers=admin_headers, json={"display_name": "Plain"}).json()
    resp = client.patch(f"/api/v1/admin/users/{member['id']}", headers=admin_headers, json={"role": "admin"})
    assert resp.status_code == 400


# --- Configuration & helpers -----------------------------------------------------------------------


def test_production_refuses_a_weak_secret_key() -> None:
    for weak in ("", "short", "change_me_to_a_long_random_64_char_secret_string", "dev-insecure-" + "x" * 40):
        with pytest.raises(ValidationError):
            Settings(_env_file=None, APP_ENV="production", SECRET_KEY=weak)
    ok = Settings(_env_file=None, APP_ENV="production", SECRET_KEY="k8Zq" * 12)
    assert ok.is_production and not ok.secret_key_is_weak
    # Development keeps working with the built-in key.
    assert Settings(_env_file=None, APP_ENV="development", SECRET_KEY="").APP_ENV == "development"


def test_password_strength_rules() -> None:
    assert validate_password_strength(STRONG, email="owner@company.com") == []
    assert validate_password_strength("Short1")
    assert validate_password_strength("nodigitsinthispassword")
    assert validate_password_strength("1234567890123456")
    assert validate_password_strength("ChangeMeNow123!")
    assert validate_password_strength("zzzzzzzzzzz1")
    assert validate_password_strength("sarahjones-2026!", email="sarahjones@company.com")


# --- Invite-only sign up -----------------------------------------------------------------------------


def _invite(client: TestClient, headers: dict[str, str]) -> dict:
    resp = client.post("/api/v1/admin/invites", headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


def _signup(client: TestClient, code: str, email: str = "second@company.com", password: str = STRONG):
    return client.post(
        "/api/v1/auth/signup",
        json={"display_name": "Second Admin", "email": email, "password": password, "invite_code": code},
    )


def test_signup_requires_a_valid_one_time_invite(client: TestClient, admin_headers: dict[str, str]) -> None:
    assert _signup(client, "INV-AAAA-BBBB-CCCC").status_code == 403  # made-up code
    assert _signup(client, " ").status_code in (403, 422)

    invite = _invite(client, admin_headers)
    assert invite["code"].startswith("INV-")

    created = _signup(client, invite["code"].lower())  # codes are not case sensitive
    assert created.status_code == 201, created.text
    assert created.json()["user"]["role"] == "admin"
    assert client.get("/api/v1/admin/users", headers=_auth(created.json()["access_token"])).status_code == 200
    assert _login(client, "second@company.com", STRONG).status_code == 200

    # One use only.
    assert _signup(client, invite["code"], email="third@company.com").status_code == 403

    listing = client.get("/api/v1/admin/invites", headers=admin_headers).json()
    assert listing[0]["status"] == "used"
    assert listing[0]["used_by_email"] == "second@company.com"


def test_invite_is_not_wasted_by_a_weak_password_or_taken_email(
    client: TestClient, admin_headers: dict[str, str]
) -> None:
    invite = _invite(client, admin_headers)
    assert _signup(client, invite["code"], password="short1").status_code == 422
    assert _signup(client, invite["code"], email="admin@test.local").status_code == 409
    assert _signup(client, invite["code"]).status_code == 201  # still valid after the failed attempts


def test_revoked_and_expired_invites_do_not_work(client: TestClient, admin_headers: dict[str, str]) -> None:
    revoked = _invite(client, admin_headers)
    assert client.delete(f"/api/v1/admin/invites/{revoked['id']}", headers=admin_headers).status_code == 204
    assert _signup(client, revoked["code"]).status_code == 403

    expired = _invite(client, admin_headers)
    from app.models.models import AuthCode

    db = _db(client)
    row = db.get(AuthCode, uuid.UUID(expired["id"]))
    row.expires_at = utc_now() - timedelta(minutes=1)
    db.commit()
    assert _signup(client, expired["code"]).status_code == 403
    statuses = {i["id"]: i["status"] for i in client.get("/api/v1/admin/invites", headers=admin_headers).json()}
    assert statuses[expired["id"]] == "expired"


def test_signup_is_closed_to_the_public(client: TestClient) -> None:
    # Without a signed-in admin nobody can mint an invite.
    assert client.post("/api/v1/admin/invites").status_code == 401


def test_invite_signup_is_unavailable_before_first_run_setup(empty_client: TestClient) -> None:
    # Before the first admin exists, invite sign-up points to first-run setup instead.
    assert _signup(empty_client, "INV-AAAA-BBBB-CCCC").status_code == 409


# --- Forgot password ---------------------------------------------------------------------------------------


def _make_second_admin(client: TestClient, headers: dict[str, str]) -> dict:
    return _signup(client, _invite(client, headers)["code"]).json()["user"]


def test_admin_can_issue_a_reset_code_for_another_admin(client: TestClient, admin_headers: dict[str, str]) -> None:
    other = _make_second_admin(client, admin_headers)
    old_token = _login(client, "second@company.com", STRONG).json()["access_token"]

    issued = client.post(f"/api/v1/admin/users/{other['id']}/reset-code", headers=admin_headers)
    assert issued.status_code == 201, issued.text
    code = issued.json()["code"]
    assert code.startswith("RST-") and issued.json()["target_email"] == "second@company.com"

    def reset(email: str, c: str, pw: str = "A-Brand-New-Passphrase-31"):
        return client.post("/api/v1/auth/reset-password", json={"email": email, "reset_code": c, "new_password": pw})

    assert reset("admin@test.local", code).status_code == 400  # code belongs to someone else
    assert reset("second@company.com", "RST-AAAA-BBBB-CCCC").status_code == 400
    assert reset("second@company.com", code, "weak1").status_code == 422

    done = reset("second@company.com", code)
    assert done.status_code == 200, done.text
    assert client.get("/api/v1/admin/users", headers=_auth(done.json()["access_token"])).status_code == 200
    assert client.get("/api/v1/admin/users", headers=_auth(old_token)).status_code == 401  # old sessions end
    assert _login(client, "second@company.com", STRONG).status_code == 401
    assert _login(client, "second@company.com", "A-Brand-New-Passphrase-31").status_code == 200

    assert reset("second@company.com", code, "Yet-Another-Passphrase-52").status_code == 400  # one use only


def test_reset_code_rules(client: TestClient, admin_headers: dict[str, str]) -> None:
    me = client.get("/api/v1/auth/me", headers=admin_headers).json()
    assert client.post(f"/api/v1/admin/users/{me['id']}/reset-code", headers=admin_headers).status_code == 400

    member = client.post("/api/v1/admin/users", headers=admin_headers, json={"display_name": "Member"}).json()
    assert client.post(f"/api/v1/admin/users/{member['id']}/reset-code", headers=admin_headers).status_code == 404


def test_reset_unlocks_a_locked_account(
    client: TestClient, admin_headers: dict[str, str], monkeypatch: pytest.MonkeyPatch, fresh_settings: None
) -> None:
    other = _make_second_admin(client, admin_headers)
    monkeypatch.setenv("MAX_LOGIN_ATTEMPTS", "3")
    get_settings.cache_clear()
    for _ in range(3):
        _login(client, "second@company.com", "wrong-password-1")
    assert _login(client, "second@company.com", STRONG).status_code == 429

    code = client.post(f"/api/v1/admin/users/{other['id']}/reset-code", headers=admin_headers).json()["code"]
    reset = client.post(
        "/api/v1/auth/reset-password",
        json={"email": "second@company.com", "reset_code": code, "new_password": "Fresh-Start-Passphrase-18"},
    )
    assert reset.status_code == 200
    assert _login(client, "second@company.com", "Fresh-Start-Passphrase-18").status_code == 200


def test_server_console_can_issue_a_reset_code_for_the_only_admin(
    client: TestClient, capsys: pytest.CaptureFixture[str]
) -> None:
    from app.manage import reset_code

    assert reset_code("nobody@test.local") == 1
    assert reset_code("admin@test.local") == 0
    printed = capsys.readouterr().out
    code = next(word for word in printed.split() if word.startswith("RST-"))

    resp = client.post(
        "/api/v1/auth/reset-password",
        json={"email": "admin@test.local", "reset_code": code, "new_password": "Recovered-Passphrase-64"},
    )
    assert resp.status_code == 200, resp.text
    assert _login(client, "admin@test.local", "Recovered-Passphrase-64").status_code == 200


# --- Stay signed in ----------------------------------------------------------------------------------------


def test_stay_signed_in_gives_a_longer_session(client: TestClient) -> None:
    from app.core.security import decode_access_token

    def lifetime(remember: bool) -> int:
        resp = client.post(
            "/api/v1/auth/login",
            json={"email": "admin@test.local", "password": "TestAdminPass123!", "remember_me": remember},
        )
        claims = decode_access_token(resp.json()["access_token"])
        return claims["exp"] - claims["iat"]

    short, long = lifetime(False), lifetime(True)
    assert short == get_settings().ACCESS_TOKEN_EXPIRE_MINUTES * 60
    assert long == get_settings().REMEMBER_ME_DAYS * 24 * 3600
    assert long > short
