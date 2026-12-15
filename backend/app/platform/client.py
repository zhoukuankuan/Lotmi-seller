import asyncio
from datetime import datetime
from email.utils import parsedate_to_datetime
from math import ceil
from time import monotonic

import httpx

from app.core.time_utils import as_utc, utcnow

RETRYABLE_STATUSES = {429, 500, 502, 503, 504}
MIN_INTERVAL_SECONDS = 1.0
MAX_ATTEMPTS = 5


class PlatformApiError(Exception):
    def __init__(self, message: str, status_code: int | None = None, payload: object = None) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.payload = payload


class AuthAdapter:
    """Extensible authentication header provider (supports Api-Key today, OAuth tomorrow)."""

    def build_headers(self) -> dict[str, str]:
        raise NotImplementedError


class ApiKeyAuthAdapter(AuthAdapter):
    def __init__(self, client_id: str, api_key: str) -> None:
        self.client_id = client_id
        self.api_key = api_key

    def build_headers(self) -> dict[str, str]:
        return {
            "Client-Id": self.client_id,
            "Api-Key": self.api_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }


def _parse_retry_after(value: str | None, attempt: int) -> float:
    if value:
        try:
            return max(1.0, float(int(value)))
        except ValueError:
            try:
                dt = parsedate_to_datetime(value)
                return max(1.0, float(ceil((as_utc(dt) - utcnow()).total_seconds())))
            except Exception:
                pass
    return float(min(30, 2 ** attempt))


class LotmiHttpClient:
    """Async HTTP client with per-client rate limiting and 429/5xx backoff retry."""

    _last_call_by_key: dict[str, float] = {}

    def __init__(
        self,
        base_url: str,
        auth: AuthAdapter,
        throttle_key: str,
        timeout: float = 30.0,
        min_interval: float = MIN_INTERVAL_SECONDS,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.auth = auth
        self.throttle_key = throttle_key
        self.timeout = timeout
        self.min_interval = min_interval
        self._client: httpx.AsyncClient | None = None

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                timeout=self.timeout,
                limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
            )
        return self._client

    async def aclose(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
            self._client = None

    async def _throttle(self) -> None:
        now = monotonic()
        prev = self._last_call_by_key.get(self.throttle_key)
        if prev is not None:
            wait = self.min_interval - (now - prev)
            if wait > 0:
                await asyncio.sleep(wait)
        self._last_call_by_key[self.throttle_key] = monotonic()

    async def request_json(
        self,
        method: str,
        path: str,
        *,
        json_body: dict | None = None,
        params: dict | None = None,
        retryable: bool = True,
    ) -> dict:
        url = f"{self.base_url}/{path.lstrip('/')}"
        headers = self.auth.build_headers()
        client = self._get_client()

        last_err: Exception | None = None
        attempts = MAX_ATTEMPTS if retryable else 1
        for attempt in range(1, attempts + 1):
            await self._throttle()
            try:
                resp = await client.request(method, url, headers=headers, json=json_body, params=params)
            except (httpx.TimeoutException, httpx.NetworkError) as exc:
                last_err = exc
                if attempt < attempts:
                    await asyncio.sleep(_parse_retry_after(None, attempt))
                    continue
                raise PlatformApiError(f"平台网络连接失败：{exc}") from exc

            if resp.status_code in RETRYABLE_STATUSES and attempt < attempts:
                delay = _parse_retry_after(resp.headers.get("Retry-After"), attempt)
                await asyncio.sleep(delay)
                continue

            if resp.status_code >= 400:
                detail = resp.text[:300]
                raise PlatformApiError(
                    f"平台接口返回 HTTP {resp.status_code}: {detail}",
                    status_code=resp.status_code,
                    payload=detail,
                )

            try:
                data = resp.json()
            except Exception as exc:
                raise PlatformApiError(f"平台返回了非 JSON 响应：{resp.text[:200]}") from exc
            if not isinstance(data, dict):
                return {"result": data}
            return data

        raise PlatformApiError(f"平台请求多次重试后仍失败：{last_err}")

    async def post(self, path: str, body: dict | None = None, *, retryable: bool = True) -> dict:
        return await self.request_json("POST", path, json_body=body or {}, retryable=retryable)

    async def download_bytes(self, url: str) -> bytes:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.get(url)
            if resp.status_code >= 400:
                raise PlatformApiError(f"下载平台报告失败：HTTP {resp.status_code}", status_code=resp.status_code)
            return resp.content


def parse_iso_datetime(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        cleaned = value.strip().replace("Z", "+00:00")
        return as_utc(datetime.fromisoformat(cleaned))
    except ValueError:
        return None
