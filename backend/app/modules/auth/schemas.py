from datetime import datetime

from pydantic import BaseModel, Field

from .models import UserRole


class AuthStatusResponse(BaseModel):
    auth_enabled: bool
    needs_setup: bool
    authenticated: bool
    user: "UserBrief | None" = None


class UserBrief(BaseModel):
    id: str
    username: str
    display_name: str
    role: UserRole
    scope_all_stores: bool = True
    store_ids: list[str] = Field(default_factory=list)
    default_store_id: str | None = None


class SetupAdminRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[a-zA-Z0-9_.-]+$")
    display_name: str = Field(min_length=1, max_length=120)
    password: str = Field(default="", max_length=128)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(default="", max_length=128)


class LoginResponse(BaseModel):
    access_token: str
    user: UserBrief


class UserCreateRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[a-zA-Z0-9_.-]+$")
    display_name: str = Field(min_length=1, max_length=120)
    password: str = Field(default="", max_length=128)
    role: UserRole = UserRole.viewer
    scope_all_stores: bool | None = None
    store_ids: list[str] = Field(default_factory=list)
    default_store_id: str | None = None


class UserUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    role: UserRole | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, max_length=128)
    scope_all_stores: bool | None = None
    store_ids: list[str] | None = None
    default_store_id: str | None = None
    clear_default_store: bool = False


class ProfileUpdateRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(default="", max_length=128)
    new_password: str = Field(default="", max_length=128)


class UserResponse(BaseModel):
    id: str
    username: str
    display_name: str
    role: UserRole
    scope_all_stores: bool
    store_ids: list[str] = Field(default_factory=list)
    default_store_id: str | None = None
    is_active: bool
    last_login_at: datetime | None = None
    created_at: datetime


class LoginLogResponse(BaseModel):
    id: str
    username: str
    action: str
    status: str
    ip_address: str | None = None
    reason: str | None = None
    created_at: datetime
