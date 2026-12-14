"""Server-console admin commands.

Use this when the only admin forgot their password (so no other admin can generate a reset code):

    python -m app.manage reset-code you@example.com

It prints a one-time code. Open the dashboard, choose "Forgot password?", and enter the email and code.
"""

import argparse
import sys
from datetime import timedelta

from sqlalchemy import select

from app.core.config import get_settings
from app.db.session import SessionLocal
from app.models.models import User
from app.services.audit import record_audit_event
from app.services.auth_codes import RESET, create_auth_code


def reset_code(email: str) -> int:
    settings = get_settings()
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == email.strip().lower()))
        if user is None or user.role != "admin":
            print(f"No admin account found for {email!r}.", file=sys.stderr)
            return 1
        row, raw = create_auth_code(
            db,
            purpose=RESET,
            ttl=timedelta(minutes=settings.RESET_CODE_EXPIRE_MINUTES),
            target_user_id=user.id,
        )
        record_audit_event(
            db,
            action="admin_reset_code_created_from_console",
            entity_type="user",
            entity_id=user.id,
            metadata={"expires_at": row.expires_at.isoformat()},
        )
        db.commit()
    print(f"Reset code for {email}: {raw}")
    print(f"Valid for {settings.RESET_CODE_EXPIRE_MINUTES} minutes, one use only.")
    print('Open the dashboard, click "Forgot password?" and enter the email and this code.')
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m app.manage", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    reset = sub.add_parser("reset-code", help="Print a one-time password reset code for an admin")
    reset.add_argument("email")
    args = parser.parse_args()
    if args.command == "reset-code":
        return reset_code(args.email)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
