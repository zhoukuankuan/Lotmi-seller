import json
from typing import Any

from sqlalchemy.orm import Session

from app.modules.auth.deps import Actor
from app.modules.auth.models import AuditLog

_SENSITIVE_KEYS = {"api_key", "password", "perf_secret", "secret", "token", "encrypted_api_key"}


def _sanitize(detail: dict[str, Any] | None) -> str | None:
    if not detail:
        return None
    cleaned = {k: ("***" if k.lower() in _SENSITIVE_KEYS else v) for k, v in detail.items()}
    return json.dumps(cleaned, ensure_ascii=False, default=str)


def record_audit(
    db: Session,
    *,
    actor: Actor | None,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    detail: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        user_id=None if (actor is None or actor.is_anonymous) else actor.id,
        username=actor.username if actor else "system",
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        detail_json=_sanitize(detail),
    )
    db.add(entry)
    return entry
