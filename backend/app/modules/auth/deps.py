from dataclasses import dataclass

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import parse_session_token

from .models import User, UserRole


@dataclass(frozen=True)
class Actor:
    id: str
    username: str
    display_name: str
    role: UserRole
    is_anonymous: bool = False


LOCAL_ADMIN = Actor(
    id="local-admin",
    username="local-admin",
    display_name="本机管理员（免登录）",
    role=UserRole.admin,
    is_anonymous=True,
)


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

    return Actor(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
    )


def require_roles(*allowed: UserRole):
    allowed_set = set(allowed)

    def _checker(actor: Actor = Depends(get_current_actor)) -> Actor:
        if actor.role not in allowed_set:
            raise AppError("当前角色无权执行此操作", status_code=403, code="FORBIDDEN")
        return actor

    return _checker
