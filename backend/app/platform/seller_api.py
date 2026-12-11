import csv
import io
from datetime import datetime

from app.core.config import get_settings
from app.core.security import decrypt_secret
from app.modules.stores.models import Store

from .client import ApiKeyAuthAdapter, LotmiHttpClient, PlatformApiError, parse_iso_datetime

POSTINGS_REPORT_POSTING = "Номер отправления"
POSTINGS_REPORT_STATUS = "Статус"
POSTINGS_REPORT_DELIVERED = "Дата доставки"
POSTINGS_REPORT_HANDOFF = "Фактическая дата передачи в доставку"


class LotmiSellerApi:
    """Lotmi / Ozon Global Seller API wrapper with configurable base URL & 2026 key expiry check."""

    def __init__(self, store: Store) -> None:
        settings = get_settings()
        base_url = store.seller_api_base_url or settings.seller_api_base_url
        api_key = decrypt_secret(store.encrypted_api_key)
        self.store = store
        self.client = LotmiHttpClient(
            base_url=base_url,
            auth=ApiKeyAuthAdapter(store.client_id, api_key),
            throttle_key=f"seller:{store.client_id}",
        )

    async def get_seller_info(self) -> dict:
        return await self.client.post("/v1/seller/info", {})

    async def inspect_key_expiry(self) -> datetime | None:
        """Query /v1/roles (2026 key rotation policy) to extract API key expiration if available."""
        try:
            data = await self.client.post("/v1/roles", {})
        except PlatformApiError:
            return None
        for key in ("expires_at", "valid_until", "expiration_date"):
            if isinstance(data.get(key), str):
                parsed = parse_iso_datetime(data[key])
                if parsed:
                    return parsed
        return None

    async def list_fbs_postings(
        self,
        since: datetime,
        to: datetime,
        *,
        limit: int = 1000,
    ) -> list[dict]:
        items: list[dict] = []
        offset = 0
        while True:
            data = await self.client.post(
                "/v4/posting/fbs/list",
                {
                    "dir": "ASC",
                    "filter": {
                        "since": since.isoformat().replace("+00:00", "Z"),
                        "to": to.isoformat().replace("+00:00", "Z"),
                    },
                    "limit": limit,
                    "offset": offset,
                    "with": {"analytics_data": True, "financial_data": True},
                },
            )
            result = data.get("result") or {}
            postings = result.get("postings") or []
            if not isinstance(postings, list):
                raise PlatformApiError("/v4/posting/fbs/list 返回异常 postings 结构")
            items.extend(postings)
            if not result.get("has_next") or len(postings) < limit:
                break
            offset += len(postings)
        return items

    async def list_fbo_postings(
        self,
        since: datetime,
        to: datetime,
        *,
        limit: int = 1000,
    ) -> list[dict]:
        items: list[dict] = []
        offset = 0
        while True:
            data = await self.client.post(
                "/v3/posting/fbo/list",
                {
                    "dir": "ASC",
                    "filter": {
                        "since": since.isoformat().replace("+00:00", "Z"),
                        "to": to.isoformat().replace("+00:00", "Z"),
                    },
                    "limit": limit,
                    "offset": offset,
                    "with": {"analytics_data": True, "financial_data": True},
                },
            )
            postings = data.get("result") or []
            if not isinstance(postings, list):
                raise PlatformApiError("/v3/posting/fbo/list 返回异常 result 结构")
            items.extend(postings)
            if len(postings) < limit:
                break
            offset += len(postings)
        return items

    async def get_accrual_types(self) -> dict[int, dict]:
        data = await self.client.post("/v1/finance/accrual/types", {})
        rows = data.get("accrual_types") or []
        return {int(r["id"]): r for r in rows if isinstance(r, dict) and r.get("id") is not None}

    async def list_accruals_by_day(self, day_str: str) -> list[dict]:
        """Cursor-based pagination using last_id matching real Ozon/Lotmi /v1/finance/accrual/by-day."""
        rows: list[dict] = []
        last_id = ""
        seen: set[str] = set()
        while True:
            data = await self.client.post(
                "/v1/finance/accrual/by-day",
                {"date": day_str, "last_id": last_id},
            )
            batch = data.get("accruals") or (data.get("result") or {}).get("accruals") or []
            if not isinstance(batch, list):
                break
            rows.extend(batch)
            next_id = str(data.get("last_id") or "")
            if not next_id or next_id in seen:
                break
            seen.add(next_id)
            last_id = next_id
        return rows

    async def get_fbs_posting(self, posting_number: str) -> dict | None:
        data = await self.client.post(
            "/v3/posting/fbs/get",
            {
                "posting_number": posting_number,
                "with": {"analytics_data": True, "financial_data": True},
            },
        )
        res = data.get("result")
        return res if isinstance(res, dict) else None

    async def get_fbo_posting(self, posting_number: str) -> dict | None:
        data = await self.client.post(
            "/v2/posting/fbo/get",
            {
                "posting_number": posting_number,
                "with": {"analytics_data": True, "financial_data": True},
            },
        )
        res = data.get("result")
        return res if isinstance(res, dict) else None

    async def create_postings_report(
        self,
        since: datetime,
        to: datetime,
        delivery_schema: str = "fbs",
    ) -> str:
        data = await self.client.post(
            "/v1/report/postings/create",
            {
                "filter": {
                    "processed_at_from": since.isoformat().replace("+00:00", "Z"),
                    "processed_at_to": to.isoformat().replace("+00:00", "Z"),
                    "delivery_schema": [delivery_schema],
                },
                "language": "DEFAULT",
            },
        )
        code = (data.get("result") or {}).get("code") or data.get("code")
        if not isinstance(code, str) or not code.strip():
            raise PlatformApiError("/v1/report/postings/create 未返回有效报告 code")
        return code.strip()

    async def fetch_report_file(self, code: str, max_polls: int = 8) -> bytes:
        import asyncio

        for _ in range(max_polls):
            info = await self.client.post("/v1/report/info", {"code": code})
            res = info.get("result") or info
            status = str(res.get("status") or "").lower()
            file_url = res.get("file")
            if status == "success" and isinstance(file_url, str) and file_url:
                return await self.client.download_bytes(file_url)
            if status in {"failed", "error"}:
                raise PlatformApiError(f"平台报告生成失败：{res.get('error') or status}")
            await asyncio.sleep(2.0)
        raise PlatformApiError("等待平台报告生成超时，请稍后重试")


def parse_delivery_report_csv(content: bytes) -> list[dict]:
    """Parse Lotmi/Ozon shipment CSV report for genuine delivery/handoff timestamps."""
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError("发货签收报告不是有效的 UTF-8 CSV 文件") from exc

    delimiter = ";" if ";" in text.splitlines()[0] else ","
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    if not reader.fieldnames:
        raise ValueError("发货签收报告表头为空")

    results: list[dict] = []
    for raw in reader:
        posting = (
            raw.get(POSTINGS_REPORT_POSTING)
            or raw.get("posting_number")
            or raw.get("订单号")
            or ""
        ).strip()
        if not posting:
            continue
        results.append(
            {
                "posting_number": posting,
                "status": (raw.get(POSTINGS_REPORT_STATUS) or raw.get("status") or "").strip(),
                "delivered_at": (raw.get(POSTINGS_REPORT_DELIVERED) or raw.get("delivered_at") or "").strip(),
                "shipped_at": (raw.get(POSTINGS_REPORT_HANDOFF) or raw.get("shipped_at") or "").strip(),
            }
        )
    return results
