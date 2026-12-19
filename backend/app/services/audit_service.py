from __future__ import annotations
import json
import uuid
from typing import Any, Dict, Optional
from sqlalchemy.orm import Session
from app.models.staff import AuditLog, StaffUser
from app.utils.timezone import now_utc


class AuditService:
    """Writes non-sensitive audit entries for operational & RBAC traceability."""

    @staticmethod
    def record_event(
        db: Session,
        *,
        action: str,
        entity_type: str,
        entity_id: Optional[str] = None,
        actor: Optional[StaffUser] = None,
        reason: Optional[str] = None,
        details: Optional[Dict[str, Any]] = None,
        ip_address: Optional[str] = None,
    ) -> AuditLog:
        serialized_details: Optional[str] = None
        if details is not None:
            safe_dict = {
                k: str(v) if isinstance(v, uuid.UUID) else v
                for k, v in details.items()
                if k not in ("password", "password_hash", "token", "secret", "jwt")
            }
            serialized_details = json.dumps(safe_dict, default=str)

        log_entry = AuditLog(
            id=uuid.uuid4(),
            actor_user_id=actor.id if actor else None,
            actor_username=actor.username if actor else "SYSTEM",
            actor_role=actor.role if actor else "SYSTEM",
            action=action,
            entity_type=entity_type,
            entity_id=str(entity_id) if entity_id is not None else None,
            reason=reason.strip() if isinstance(reason, str) and reason.strip() else None,
            details_json=serialized_details,
            ip_address=ip_address,
            created_at=now_utc(),
        )
        db.add(log_entry)
        return log_entry
