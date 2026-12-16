import json
from datetime import timedelta

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.schemas import PaginatedResponse
from app.core.security import create_session_token, hash_password, parse_session_token, verify_password
from app.core.time_utils import as_utc, utcnow
from app.modules.stores.models import Store

from .deps import (
    LOCAL_ADMIN,
    Actor,
    _extract_token,
    get_current_actor,
    load_user_store_ids,
    require_roles,
    resolve_user_scope_all,
)
from .models import AuditLog, User, UserRole, UserStoreScope
from .schemas import (
    AuthStatusResponse,
    LoginLogResponse,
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

MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 5


def _set_session_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=settings.session_ttl_hours * 3600,
    )


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("X-Forwarded-For", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()[:64] or None
    if request.client:
        return request.client.host[:64]
    return None


def _record_auth_event(
    db: Session,
    *,
    username: str,
    action: str,
    user_id: str | None = None,
    ip_address: str | None = None,
    reason: str | None = None,
    failed_count: int | None = None,
) -> None:
    detail: dict[str, object] = {}
    if ip_address:
        detail["ip"] = ip_address
    if reason:
        detail["reason"] = reason
    if failed_count is not None:
        detail["failed_count"] = failed_count
    db.add(
        AuditLog(
            user_id=user_id,
            username=(username or "unknown")[:64],
            action=action,
            resource_type="auth",
            resource_id=user_id,
            detail_json=json.dumps(detail, ensure_ascii=False) if detail else None,
        )
    )


def _serialize_user_brief(user: User, db: Session) -> UserBrief:
    scope_all = resolve_user_scope_all(user)
    store_ids = [] if scope_all else load_user_store_ids(db, user.id)
    return UserBrief(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        scope_all_stores=scope_all,
        store_ids=store_ids,
        default_store_id=user.default_store_id,
    )


def _serialize_user_response(user: User, store_ids: list[str]) -> UserResponse:
    scope_all = resolve_user_scope_all(user)
    return UserResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,
        scope_all_stores=scope_all,
        store_ids=[] if scope_all else store_ids,
        default_store_id=user.default_store_id,
        is_active=user.is_active,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
    )


def _validate_store_scope_payload(
    db: Session,
    *,
    role: UserRole,
    scope_all: bool,
    store_ids: list[str],
    default_store_id: str | None,
) -> tuple[bool, list[str], str | None]:
    if role == UserRole.admin:
        effective_scope_all = True
        dedup_ids: list[str] = []
    elif role == UserRole.operator:
        effective_scope_all = False
        dedup_ids = list(dict.fromkeys(s.strip() for s in store_ids if s and s.strip()))
    else:
        effective_scope_all = bool(scope_all)
        dedup_ids = [] if effective_scope_all else list(dict.fromkeys(s.strip() for s in store_ids if s and s.strip()))

    clean_default = default_store_id.strip() if default_store_id and default_store_id.strip() else None
    to_check = set(dedup_ids)
    if clean_default:
        to_check.add(clean_default)
    if to_check:
        found = set(db.scalars(select(Store.id).where(Store.id.in_(to_check))).all())
        missing = sorted(to_check - found)
        if missing:
            raise AppError(f"店铺不存在: {', '.join(missing)}", status_code=400, code="INVALID_STORE_ID")

    if not effective_scope_all and clean_default and clean_default not in dedup_ids:
        raise AppError("默认店铺必须在已授权店铺范围内", status_code=400, code="DEFAULT_STORE_NOT_IN_SCOPE")

    return effective_scope_all, dedup_ids, clean_default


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
                scope_all_stores=True,
                store_ids=[],
                default_store_id=None,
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
                    user=_serialize_user_brief(user, db),
                )
    return AuthStatusResponse(auth_enabled=True, needs_setup=False, authenticated=False, user=None)


@auth_router.post("/setup", response_model=LoginResponse)
def setup_initial_admin(
    body: SetupAdminRequest, request: Request, response: Response, db: Session = Depends(get_db)
) -> LoginResponse:
    existing = db.scalar(select(func.count()).select_from(User)) or 0
    if existing > 0:
        raise AppError("系统已完成初始化，请直接登录", status_code=409, code="ALREADY_INITIALIZED")

    now = utcnow()
    user = User(
        username=body.username.strip(),
        display_name=body.display_name.strip(),
        password_hash=hash_password(body.password),
        role=UserRole.admin,
        scope_all_stores=True,
        last_login_at=now,
        is_active=True,
    )
    db.add(user)
    db.flush()
    _record_auth_event(
        db,
        username=user.username,
        action="auth.login_success",
        user_id=user.id,
        ip_address=_client_ip(request),
        reason="initial_setup",
    )
    db.commit()
    db.refresh(user)

    token = create_session_token(user.id, user.role.value)
    _set_session_cookie(response, token)
    return LoginResponse(
        access_token=token,
        user=_serialize_user_brief(user, db),
    )


@auth_router.post("/login", response_model=LoginResponse)
def login(body: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)) -> LoginResponse:
    uname = body.username.strip()
    ip_addr = _client_ip(request)
    now = utcnow()
    user = db.scalar(select(User).where(User.username == uname))

    if user and user.locked_until:
        locked_until = as_utc(user.locked_until)
        if locked_until and locked_until > now:
            remain = max(1, int((locked_until - now).total_seconds()))
            _record_auth_event(
                db,
                username=uname,
                action="auth.login_failed",
                user_id=user.id,
                ip_address=ip_addr,
                reason="account_locked",
                failed_count=user.failed_login_count,
            )
            db.commit()
            raise AppError(
                f"连续登录失败过多，请 {remain} 秒后再试",
                status_code=429,
                code="ACCOUNT_LOCKED",
            )

    if not user or not verify_password(body.password, user.password_hash):
        just_locked = False
        failed_count = None
        if user:
            user.failed_login_count = (user.failed_login_count or 0) + 1
            failed_count = user.failed_login_count
            if user.failed_login_count >= MAX_FAILED_LOGINS:
                user.locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
                just_locked = True
        _record_auth_event(
            db,
            username=uname,
            action="auth.login_failed",
            user_id=user.id if user else None,
            ip_address=ip_addr,
            reason="invalid_credentials" if user else "user_not_found",
            failed_count=failed_count,
        )
        db.commit()
        if just_locked:
            raise AppError(
                f"连续 {MAX_FAILED_LOGINS} 次密码错误，账号已锁定 {LOCKOUT_MINUTES} 分钟",
                status_code=429,
                code="ACCOUNT_LOCKED",
            )
        raise AppError("用户名或密码错误", status_code=401, code="INVALID_CREDENTIALS")

    if not user.is_active:
        _record_auth_event(
            db,
            username=user.username,
            action="auth.login_failed",
            user_id=user.id,
            ip_address=ip_addr,
            reason="account_disabled",
        )
        db.commit()
        raise AppError("该账号已被停用，请联系管理员", status_code=403, code="ACCOUNT_DISABLED")

    user.failed_login_count = 0
    user.locked_until = None
    user.last_login_at = now
    _record_auth_event(
        db,
        username=user.username,
        action="auth.login_success",
        user_id=user.id,
        ip_address=ip_addr,
    )
    db.commit()
    db.refresh(user)

    token = create_session_token(user.id, user.role.value)
    _set_session_cookie(response, token)
    return LoginResponse(
        access_token=token,
        user=_serialize_user_brief(user, db),
    )


@auth_router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    token = _extract_token(request)
    if token:
        payload = parse_session_token(token)
        if payload:
            user = db.get(User, payload["uid"])
            if user:
                _record_auth_event(
                    db,
                    username=user.username,
                    action="auth.logout",
                    user_id=user.id,
                    ip_address=_client_ip(request),
                )
                db.commit()
    response.delete_cookie(get_settings().session_cookie_name)
    return {"ok": True}


@auth_router.get("/me", response_model=UserBrief)
def get_me(actor: Actor = Depends(get_current_actor)) -> UserBrief:
    return UserBrief(
        id=actor.id,
        username=actor.username,
        display_name=actor.display_name,
        role=actor.role,
        scope_all_stores=actor.scope_all_stores,
        store_ids=[] if actor.scope_all_stores else sorted(actor.allowed_store_ids),
        default_store_id=actor.default_store_id,
    )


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
    return _serialize_user_brief(user, db)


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


@users_router.get("/login-logs", response_model=PaginatedResponse[LoginLogResponse])
def list_login_logs(
    q: str | None = Query(default=None),
    status: str | None = Query(default=None, pattern=r"^(success|failed|logout)$"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=30, ge=1, le=100),
    _actor: Actor = Depends(require_roles(UserRole.admin)),
    db: Session = Depends(get_db),
) -> PaginatedResponse[LoginLogResponse]:
    action_map = {
        "success": "auth.login_success",
        "failed": "auth.login_failed",
        "logout": "auth.logout",
    }
    stmt = select(AuditLog).where(AuditLog.action.in_(list(action_map.values())))
    if status:
        stmt = stmt.where(AuditLog.action == action_map[status])
    if q and q.strip():
        kw = f"%{q.strip()}%"
        stmt = stmt.where(AuditLog.username.ilike(kw))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AuditLog.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()

    items: list[LoginLogResponse] = []
    for row in rows:
        meta: dict[str, object] = {}
        if row.detail_json:
            try:
                parsed = json.loads(row.detail_json)
                if isinstance(parsed, dict):
                    meta = parsed
            except json.JSONDecodeError:
                meta = {}
        ev_status = "success" if row.action == "auth.login_success" else ("logout" if row.action == "auth.logout" else "failed")
        items.append(
            LoginLogResponse(
                id=row.id,
                username=row.username,
                action=row.action,
                status=ev_status,
                ip_address=str(meta["ip"]) if meta.get("ip") else None,
                reason=str(meta["reason"]) if meta.get("reason") else None,
                created_at=row.created_at,
            )
        )
    return PaginatedResponse(items=items, total=total, page=page, page_size=page_size)


@users_router.get("", response_model=PaginatedResponse[UserResponse])
def list_users(
    q: str | None = Query(default=None),
    role: UserRole | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=100),
    _actor: Actor = Depends(require_roles(UserRole.admin)),
    db: Session = Depends(get_db),
) -> PaginatedResponse[UserResponse]:
    stmt = select(User)
    if q and q.strip():
        kw = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.username.ilike(kw), User.display_name.ilike(kw)))
    if role is not None:
        stmt = stmt.where(User.role == role)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(User.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()

    user_ids = [u.id for u in rows]
    scope_map: dict[str, list[str]] = {uid: [] for uid in user_ids}
    if user_ids:
        for sc in db.scalars(
            select(UserStoreScope)
            .where(UserStoreScope.user_id.in_(user_ids))
            .order_by(UserStoreScope.created_at.asc())
        ).all():
            scope_map.setdefault(sc.user_id, []).append(sc.store_id)

    return PaginatedResponse(
        items=[_serialize_user_response(u, scope_map.get(u.id, [])) for u in rows],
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

    requested_scope_all = (
        body.scope_all_stores
        if body.scope_all_stores is not None
        else (body.role != UserRole.operator)
    )
    eff_scope_all, eff_store_ids, eff_default_store = _validate_store_scope_payload(
        db,
        role=body.role,
        scope_all=requested_scope_all,
        store_ids=body.store_ids,
        default_store_id=body.default_store_id,
    )

    user = User(
        username=body.username.strip(),
        display_name=body.display_name.strip(),
        password_hash=hash_password(body.password),
        role=body.role,
        scope_all_stores=eff_scope_all,
        default_store_id=eff_default_store,
        is_active=True,
    )
    db.add(user)
    db.flush()
    for sid in eff_store_ids:
        db.add(UserStoreScope(user_id=user.id, store_id=sid))
    record_audit(
        db,
        actor=actor,
        action="user.create",
        resource_type="user",
        resource_id=user.id,
        detail={
            "username": user.username,
            "role": user.role.value,
            "scope_all_stores": eff_scope_all,
            "store_ids": eff_store_ids,
            "default_store_id": eff_default_store,
        },
    )
    db.commit()
    db.refresh(user)
    return _serialize_user_response(user, eff_store_ids)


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
    if user.id == actor.id and body.role is not None and body.role != UserRole.admin:
        raise AppError("不能降级当前登录的管理员账号角色", status_code=400, code="CANNOT_DOWNGRADE_SELF")

    next_role = body.role if body.role is not None else user.role
    existing_store_ids = load_user_store_ids(db, user.id)
    req_scope_all = body.scope_all_stores if body.scope_all_stores is not None else user.scope_all_stores
    req_store_ids = body.store_ids if body.store_ids is not None else existing_store_ids
    req_default_store = (
        None
        if body.clear_default_store
        else (body.default_store_id if body.default_store_id is not None else user.default_store_id)
    )

    eff_scope_all, eff_store_ids, eff_default_store = _validate_store_scope_payload(
        db,
        role=next_role,
        scope_all=req_scope_all,
        store_ids=req_store_ids,
        default_store_id=req_default_store,
    )

    if body.display_name is not None:
        user.display_name = body.display_name.strip()
    user.role = next_role
    user.scope_all_stores = eff_scope_all
    user.default_store_id = eff_default_store
    if body.is_active is not None:
        user.is_active = body.is_active
        if body.is_active:
            user.failed_login_count = 0
            user.locked_until = None
    if body.password is not None:
        user.password_hash = hash_password(body.password)

    # Sync store scope bindings
    existing_rows = db.scalars(select(UserStoreScope).where(UserStoreScope.user_id == user.id)).all()
    for row in existing_rows:
        db.delete(row)
    db.flush()
    for sid in eff_store_ids:
        db.add(UserStoreScope(user_id=user.id, store_id=sid))

    record_audit(
        db,
        actor=actor,
        action="user.update",
        resource_type="user",
        resource_id=user.id,
        detail={
            "role": user.role.value,
            "is_active": user.is_active,
            "scope_all_stores": eff_scope_all,
            "store_ids": eff_store_ids,
            "default_store_id": eff_default_store,
            "password_changed": body.password is not None,
        },
    )
    db.commit()
    db.refresh(user)
    return _serialize_user_response(user, eff_store_ids)
