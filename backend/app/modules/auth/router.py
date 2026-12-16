from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.schemas import PaginatedResponse
from app.core.security import create_session_token, hash_password, parse_session_token, verify_password

from .deps import LOCAL_ADMIN, Actor, _extract_token, get_current_actor, require_roles
from .models import User, UserRole
from .schemas import (
    AuthStatusResponse,
    LoginRequest,
    LoginResponse,
    PasswordChangeRequest,
    ProfileUpdateRequest,
    SetupAdminRequest,
    UserBrief,
    UserCreateRequest,
    UserResponse,
    UserUpdateRequest,
)

auth_router = APIRouter(prefix="/api/auth", tags=["auth"])
users_router = APIRouter(prefix="/api/users", tags=["users"])


def _set_session_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=settings.session_ttl_hours * 3600,
    )


@auth_router.get("/status", response_model=AuthStatusResponse)
def get_auth_status(request: Request, db: Session = Depends(get_db)) -> AuthStatusResponse:
    settings = get_settings()
    if not settings.auth_enabled:
        return AuthStatusResponse(
            auth_enabled=False,
            needs_setup=False,
            authenticated=True,
            user=UserBrief(
                id=LOCAL_ADMIN.id,
                username=LOCAL_ADMIN.username,
                display_name=LOCAL_ADMIN.display_name,
                role=LOCAL_ADMIN.role,
            ),
        )

    user_count = db.scalar(select(func.count()).select_from(User)) or 0
    if user_count == 0:
        return AuthStatusResponse(auth_enabled=True, needs_setup=True, authenticated=False, user=None)

    token = _extract_token(request)
    if token:
        payload = parse_session_token(token)
        if payload:
            user = db.scalar(select(User).where(User.id == payload["uid"], User.is_active.is_(True)))
            if user:
                return AuthStatusResponse(
                    auth_enabled=True,
                    needs_setup=False,
                    authenticated=True,
                    user=UserBrief(
                        id=user.id,
                        username=user.username,
                        display_name=user.display_name,
                        role=user.role,
                    ),
                )
    return AuthStatusResponse(auth_enabled=True, needs_setup=False, authenticated=False, user=None)


@auth_router.post("/setup", response_model=LoginResponse)
def setup_initial_admin(
    body: SetupAdminRequest, response: Response, db: Session = Depends(get_db)
) -> LoginResponse:
    existing = db.scalar(select(func.count()).select_from(User)) or 0
    if existing > 0:
        raise AppError("系统已完成初始化，请直接登录", status_code=409, code="ALREADY_INITIALIZED")

    user = User(
        username=body.username.strip(),
        display_name=body.display_name.strip(),
        password_hash=hash_password(body.password),
        role=UserRole.admin,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_session_token(user.id, user.role.value)
    _set_session_cookie(response, token)
    return LoginResponse(
        access_token=token,
        user=UserBrief(id=user.id, username=user.username, display_name=user.display_name, role=user.role),
    )


@auth_router.post("/login", response_model=LoginResponse)
def login(body: LoginRequest, response: Response, db: Session = Depends(get_db)) -> LoginResponse:
    user = db.scalar(select(User).where(User.username == body.username.strip()))
    if not user or not verify_password(body.password, user.password_hash):
        raise AppError("用户名或密码错误", status_code=401, code="INVALID_CREDENTIALS")
    if not user.is_active:
        raise AppError("该账号已被停用，请联系管理员", status_code=403, code="ACCOUNT_DISABLED")

    token = create_session_token(user.id, user.role.value)
    _set_session_cookie(response, token)
    return LoginResponse(
        access_token=token,
        user=UserBrief(id=user.id, username=user.username, display_name=user.display_name, role=user.role),
    )


@auth_router.post("/logout")
def logout(response: Response) -> dict:
    response.delete_cookie(get_settings().session_cookie_name)
    return {"ok": True}


@auth_router.get("/me", response_model=UserBrief)
def get_me(actor: Actor = Depends(get_current_actor)) -> UserBrief:
    return UserBrief(id=actor.id, username=actor.username, display_name=actor.display_name, role=actor.role)


def _require_self_user(actor: Actor, db: Session) -> User:
    user = db.get(User, actor.id)
    if actor.is_anonymous or not user:
        raise AppError("免登录模式下无个人账号，无法修改资料", status_code=400, code="NO_SELF_ACCOUNT")
    return user


@auth_router.patch("/me", response_model=UserBrief)
def update_me(
    body: ProfileUpdateRequest,
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> UserBrief:
    user = _require_self_user(actor, db)
    user.display_name = body.display_name.strip()
    record_audit(
        db,
        actor=actor,
        action="user.update_self",
        resource_type="user",
        resource_id=user.id,
        detail={"display_name": user.display_name},
    )
    db.commit()
    db.refresh(user)
    return UserBrief(id=user.id, username=user.username, display_name=user.display_name, role=user.role)


@auth_router.post("/me/password")
def change_my_password(
    body: PasswordChangeRequest,
    actor: Actor = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> dict:
    user = _require_self_user(actor, db)
    if not verify_password(body.current_password, user.password_hash):
        raise AppError("当前密码不正确", status_code=400, code="INVALID_CURRENT_PASSWORD")
    user.password_hash = hash_password(body.new_password)
    record_audit(
        db,
        actor=actor,
        action="user.change_password_self",
        resource_type="user",
        resource_id=user.id,
        detail={"password_changed": True},
    )
    db.commit()
    return {"ok": True}


@users_router.get("", response_model=PaginatedResponse[UserResponse])
def list_users(
    q: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _actor: Actor = Depends(require_roles(UserRole.admin)),
    db: Session = Depends(get_db),
) -> PaginatedResponse[UserResponse]:
    stmt = select(User)
    if q and q.strip():
        kw = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.username.ilike(kw), User.display_name.ilike(kw)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(User.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return PaginatedResponse(
        items=[
            UserResponse(
                id=u.id,
                username=u.username,
                display_name=u.display_name,
                role=u.role,
                is_active=u.is_active,
                created_at=u.created_at,
            )
            for u in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@users_router.post("", response_model=UserResponse, status_code=201)
def create_user(
    body: UserCreateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin)),
    db: Session = Depends(get_db),
) -> UserResponse:
    exists = db.scalar(select(User).where(User.username == body.username.strip()))
    if exists:
        raise AppError(f"用户名 '{body.username}' 已存在", status_code=409, code="USERNAME_EXISTS")
    user = User(
        username=body.username.strip(),
        display_name=body.display_name.strip(),
        password_hash=hash_password(body.password),
        role=body.role,
        is_active=True,
    )
    db.add(user)
    db.flush()
    record_audit(
        db,
        actor=actor,
        action="user.create",
        resource_type="user",
        resource_id=user.id,
        detail={"username": user.username, "role": user.role.value},
    )
    db.commit()
    db.refresh(user)
    return UserResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        is_active=user.is_active,
        created_at=user.created_at,
    )


@users_router.patch("/{user_id}", response_model=UserResponse)
def update_user(
    user_id: str,
    body: UserUpdateRequest,
    actor: Actor = Depends(require_roles(UserRole.admin)),
    db: Session = Depends(get_db),
) -> UserResponse:
    user = db.get(User, user_id)
    if not user:
        raise AppError("账号不存在", status_code=404, code="USER_NOT_FOUND")
    if user.id == actor.id and body.is_active is False:
        raise AppError("不能停用当前登录的管理员账号", status_code=400, code="CANNOT_DISABLE_SELF")
    if body.display_name is not None:
        user.display_name = body.display_name.strip()
    if body.role is not None:
        user.role = body.role
    if body.is_active is not None:
        user.is_active = body.is_active
    if body.password is not None:
        user.password_hash = hash_password(body.password)
    record_audit(
        db,
        actor=actor,
        action="user.update",
        resource_type="user",
        resource_id=user.id,
        detail={"role": user.role.value, "is_active": user.is_active, "password_changed": body.password is not None},
    )
    db.commit()
    db.refresh(user)
    return UserResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        is_active=user.is_active,
        created_at=user.created_at,
    )
