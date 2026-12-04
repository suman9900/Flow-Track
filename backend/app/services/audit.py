import uuid
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.models import AuditLog


def record_audit_event(
    db: Session,
    *,
    action: str,
    entity_type: str,
    entity_id: str | uuid.UUID,
    actor_user_id: Optional[uuid.UUID] = None,
    actor_device_id: Optional[uuid.UUID] = None,
    metadata: Optional[dict[str, Any]] = None,
) -> AuditLog:
    entry = AuditLog(
        actor_user_id=actor_user_id,
        actor_device_id=actor_device_id,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        metadata_json=metadata,
    )
    db.add(entry)
    return entry
