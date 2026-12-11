import base64
import ctypes
import hashlib
import hmac
import json
import os
import secrets
from ctypes import wintypes
from datetime import datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken

from .config import get_settings
from .time_utils import utcnow

_ph = PasswordHasher()


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _ph.verify(password_hash, password)
    except VerifyMismatchError:
        return False


def _fernet_instance() -> Fernet:
    digest = hashlib.sha256(get_settings().secret_key.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


class _DataBlob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi_protect(raw: bytes) -> bytes | None:
    if os.name != "nt":
        return None
    try:
        crypt32 = ctypes.windll.crypt32
        kernel32 = ctypes.windll.kernel32
        buf = ctypes.create_string_buffer(raw, len(raw))
        blob_in = _DataBlob(len(raw), buf)
        blob_out = _DataBlob()
        if not crypt32.CryptProtectData(
            ctypes.byref(blob_in), None, None, None, None, 0, ctypes.byref(blob_out)
        ):
            return None
        try:
            return ctypes.string_at(blob_out.pbData, blob_out.cbData)
        finally:
            kernel32.LocalFree(blob_out.pbData)
    except Exception:
        return None


def _dpapi_unprotect(raw: bytes) -> bytes | None:
    if os.name != "nt":
        return None
    try:
        crypt32 = ctypes.windll.crypt32
        kernel32 = ctypes.windll.kernel32
        buf = ctypes.create_string_buffer(raw, len(raw))
        blob_in = _DataBlob(len(raw), buf)
        blob_out = _DataBlob()
        if not crypt32.CryptUnprotectData(
            ctypes.byref(blob_in), None, None, None, None, 0, ctypes.byref(blob_out)
        ):
            return None
        try:
            return ctypes.string_at(blob_out.pbData, blob_out.cbData)
        finally:
            kernel32.LocalFree(blob_out.pbData)
    except Exception:
        return None


def encrypt_secret(plaintext: str) -> str:
    raw = plaintext.encode("utf-8")
    dpapi = _dpapi_protect(raw)
    if dpapi is not None:
        return "dpapi:" + base64.urlsafe_b64encode(dpapi).decode("ascii")
    token = _fernet_instance().encrypt(raw).decode("ascii")
    return "fernet:" + token


def decrypt_secret(ciphertext: str) -> str:
    if ciphertext.startswith("dpapi:"):
        raw = base64.urlsafe_b64decode(ciphertext[6:].encode("ascii"))
        plain = _dpapi_unprotect(raw)
        if plain is None:
            raise ValueError("无法使用当前 Windows DPAPI 解密密钥")
        return plain.decode("utf-8")
    if ciphertext.startswith("fernet:"):
        try:
            return _fernet_instance().decrypt(ciphertext[7:].encode("ascii")).decode("utf-8")
        except InvalidToken as exc:
            raise ValueError("密钥解密失败，请检查 LOTMI_SECRET_KEY") from exc
    return ciphertext


def create_session_token(user_id: str, role: str, ttl_hours: int | None = None) -> str:
    settings = get_settings()
    hours = ttl_hours if ttl_hours is not None else settings.session_ttl_hours
    payload = {
        "uid": user_id,
        "role": role,
        "exp": int((utcnow() + timedelta(hours=hours)).timestamp()),
        "nonce": secrets.token_hex(8),
    }
    encoded = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii")
    sig = hmac.new(settings.secret_key.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{encoded}.{sig}"


def parse_session_token(token: str) -> dict | None:
    if "." not in token:
        return None
    encoded, sig = token.rsplit(".", 1)
    expected = hmac.new(
        get_settings().secret_key.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        payload = json.loads(base64.urlsafe_b64decode(encoded.encode("ascii")).decode("utf-8"))
    except Exception:
        return None
    exp = payload.get("exp")
    if not isinstance(exp, int) or datetime.fromtimestamp(exp, tz=utcnow().tzinfo) <= utcnow():
        return None
    return payload
