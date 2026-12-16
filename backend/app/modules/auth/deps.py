from dataclasses import dataclass

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import parse_session_token

from .models import User, UserRole, UserStoreScope


@dataclass(frozen=True)
class Actor:
    id: str
    username: str
    display_name: str
    role: UserRole
    is_anonymous: bool = False
    scope_all_stores: bool = True
    allowed_store_ids: frozenset[str] = frozenset()
    default_store_id: str | None = None


LOCAL_ADMIN = Actor(
    id="local-admin",
    username="local-admin",
    display_name="本机管理员（免登录）",
    role=UserRole.admin,
    is_anonymous=True,
    scope_all_stores=True,
    allowed_store_ids=frozenset(),
    default_store_id=None,
)


def load_user_store_ids(db: Session, user_id: str) -> list[str]:
    rows = db.scalars(
        select(UserStoreScope.store_id)
        .where(UserStoreScope.user_id == user_id)
        .order_by(UserStoreScope.created_at.asc())
    ).all()
    return list(rows)


def resolve_user_scope_all(user: User) -> bool:
    if user.role == UserRole.admin:
        return True
    if user.role == UserRole.operator:
        return False
    return bool(user.scope_all_stores)


def _extract_token(request: Request) -> str | None:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    settings = get_settings()
    cookie_token = request.cookies.get(settings.session_cookie_name)
    if cookie_token:
        return cookie_token
    return None


def get_current_actor(request: Request, db: Session = Depends(get_db)) -> Actor:
    settings = get_settings()
    if not settings.auth_enabled:
        return LOCAL_ADMIN

    token = _extract_token(request)
    if not token:
        raise AppError("请先登录系统", status_code=401, code="UNAUTHORIZED")

    payload = parse_session_token(token)
    if not payload:
        raise AppError("登录会话已过期或无效，请重新登录", status_code=401, code="SESSION_EXPIRED")

    user = db.scalar(select(User).where(User.id == payload["uid"], User.is_active.is_(True)))
    if not user:
        raise AppError("账号不存在或已停用", status_code=401, code="ACCOUNT_DISABLED")

    scope_all = resolve_user_scope_all(user)
    store_ids = frozenset() if scope_all else frozenset(load_user_store_ids(db, user.id))

    return Actor(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        scope_all_stores=scope_all,
        allowed_store_ids=store_ids,
        default_store_id=user.default_store_id,
    )


def resolve_store_scope(actor: Actor, requested_store_id: str | None) -> list[str] | None:
    """Resolve effective store filter for queries.

    Returns None when unrestricted (all stores), [store_id] when a specific
    store is requested and allowed, or a sorted list of allowed store IDs.
    Raises 403 if the requested store is outside the actor's scope.
    """
    req_id = requested_store_id.strip() if requested_store_id else None
    if actor.scope_all_stores:
        return [req_id] if req_id else None
    if req_id:
        if req_id not in actor.allowed_store_ids:
            raise AppError("当前账号无权访问该店铺数据", status_code=403, code="STORE_FORBIDDEN")
        return [req_id]
    return sorted(actor.allowed_store_ids)


def require_store_access(actor: Actor, store_id: str) -> None:
    """Ensure the actor can operate on the target store_id."""
    if not actor.scope_all_stores and store_id not in actor.allowed_store_ids:
        raise AppError("当前账号无权操作该店铺", status_code=403, code="STORE_FORBIDDEN")


def require_roles(*allowed: UserRole):
    allowed_set = set(allowed)

    def _checker(actor: Actor = Depends(get_current_actor)) -> Actor:
        if actor.role not in allowed_set:
            raise AppError("当前角色无权执行此操作", status_code=403, code="FORBIDDEN")
        return actor

    return _checker
