import csv
import io
import re
from calendar import monthrange
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from openpyxl import load_workbook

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

    async def _list_postings_cursor(
        self,
        path: str,
        since: datetime,
        to: datetime,
        *,
        extra_payload: dict,
        limit: int = 100,
    ) -> list[dict]:
        """2026 Lotmi/Ozon cursor-based postings list (supports root-level `postings` and legacy `result`)."""
        items: list[dict] = []
        page_cursor = ""
        seen_cursors: set[str] = set()
        while True:
            data = await self.client.post(
                path,
                {
                    "cursor": page_cursor,
                    "filter": {
                        "since": since.isoformat().replace("+00:00", "Z"),
                        "to": to.isoformat().replace("+00:00", "Z"),
                    },
                    "limit": min(100, max(1, limit)),
                    "sort_dir": "asc",
                    **extra_payload,
                },
            )
            container = data.get("result") if isinstance(data.get("result"), dict) else data
            if isinstance(data.get("postings"), list):
                postings = data["postings"]
                has_next = bool(data.get("has_next"))
                next_cursor = str(data.get("cursor") or "")
            elif isinstance(container, dict) and isinstance(container.get("postings"), list):
                postings = container["postings"]
                has_next = bool(container.get("has_next"))
                next_cursor = str(container.get("cursor") or "")
            elif isinstance(data.get("result"), list):
                postings = data["result"]
                has_next = False
                next_cursor = ""
            else:
                raise PlatformApiError(f"{path} 返回异常 postings 结构")

            items.extend(postings)
            if not has_next or not next_cursor or next_cursor in seen_cursors:
                break
            seen_cursors.add(next_cursor)
            page_cursor = next_cursor
        return items

    async def list_fbs_postings(
        self,
        since: datetime,
        to: datetime,
        *,
        limit: int = 100,
    ) -> list[dict]:
        return await self._list_postings_cursor(
            "/v4/posting/fbs/list",
            since,
            to,
            extra_payload={"with": {"analytics_data": True, "financial_data": True}},
            limit=limit,
        )

    async def list_fbo_postings(
        self,
        since: datetime,
        to: datetime,
        *,
        limit: int = 100,
    ) -> list[dict]:
        """Fetch FBO postings supporting both offset-based (/v2,/v3 list) and cursor-based responses."""
        page_size = min(100, max(1, limit))
        items: list[dict] = []
        offset = 0
        page_cursor = ""
        seen_cursors: set[str] = set()
        while True:
            payload: dict = {
                "filter": {
                    "since": since.isoformat().replace("+00:00", "Z"),
                    "to": to.isoformat().replace("+00:00", "Z"),
                },
                "limit": page_size,
                "offset": offset,
                "translit": True,
                "with": {"analytics_data": True, "financial_data": True, "legal_info": False},
            }
            if page_cursor:
                payload["cursor"] = page_cursor
            data = await self.client.post("/v3/posting/fbo/list", payload)
            container = data.get("result") if isinstance(data.get("result"), dict) else data
            if isinstance(data.get("postings"), list):
                postings = data["postings"]
                has_next = bool(data.get("has_next"))
                next_cursor = str(data.get("cursor") or "")
                items.extend(postings)
                if not has_next or not next_cursor or next_cursor in seen_cursors:
                    break
                seen_cursors.add(next_cursor)
                page_cursor = next_cursor
            elif isinstance(container, dict) and isinstance(container.get("postings"), list):
                postings = container["postings"]
                has_next = bool(container.get("has_next"))
                next_cursor = str(container.get("cursor") or "")
                items.extend(postings)
                if not has_next or not next_cursor or next_cursor in seen_cursors:
                    break
                seen_cursors.add(next_cursor)
                page_cursor = next_cursor
            elif isinstance(data.get("result"), list):
                postings = data["result"]
                items.extend(postings)
                if len(postings) < page_size:
                    break
                offset += len(postings)
            else:
                raise PlatformApiError("/v3/posting/fbo/list 返回异常 postings 结构")
        return items

    async def list_fbp_postings(
        self,
        since: datetime,
        to: datetime,
        *,
        limit: int = 100,
    ) -> list[dict]:
        """Fetch FBP (Fulfillment by Partner) postings directly via /v1/posting/fbp/list cursor pagination."""
        items: list[dict] = []
        page_cursor = ""
        seen_cursors: set[str] = set()
        page_size = min(100, max(1, limit))
        while True:
            data = await self.client.post(
                "/v1/posting/fbp/list",
                {
                    "cursor": page_cursor,
                    "filter": {
                        "since": since.isoformat().replace("+00:00", "Z"),
                        "to": to.isoformat().replace("+00:00", "Z"),
                    },
                    "limit": page_size,
                    "sort_dir": "asc",
                },
            )
            container = data.get("result") if isinstance(data.get("result"), dict) else data
            if isinstance(data.get("postings"), list):
                postings = data["postings"]
                next_cursor = str(data.get("cursor") or "")
                has_next_flag = data.get("has_next")
            elif isinstance(container, dict) and isinstance(container.get("postings"), list):
                postings = container["postings"]
                next_cursor = str(container.get("cursor") or "")
                has_next_flag = container.get("has_next")
            elif isinstance(data.get("result"), list):
                postings = data["result"]
                next_cursor = ""
                has_next_flag = False
            else:
                raise PlatformApiError("/v1/posting/fbp/list 返回异常 postings 结构")

            if not postings:
                break
            items.extend(postings)
            if has_next_flag is False or not next_cursor or next_cursor in seen_cursors:
                break
            seen_cursors.add(next_cursor)
            page_cursor = next_cursor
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

    async def get_fbp_posting(self, posting_number: str) -> dict | None:
        data = await self.client.post(
            "/v1/posting/fbp/get",
            {"posting_number": posting_number},
        )
        res = data.get("posting") or data.get("result")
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

    async def list_cash_flow_statements(self, start: date, end: date) -> dict[str, list[dict]]:
        """Fetch /v1/finance/cash-flow-statement/list across pages with details."""
        page = 1
        cash_flows: list[dict] = []
        details: list[dict] = []
        while True:
            data = await self.client.post(
                "/v1/finance/cash-flow-statement/list",
                {
                    "date": {
                        "from": f"{start.isoformat()}T00:00:00Z",
                        "to": f"{end.isoformat()}T23:59:59Z",
                    },
                    "page": page,
                    "page_size": 100,
                    "with_details": True,
                },
            )
            result = data.get("result") if isinstance(data.get("result"), dict) else data
            cf_items = result.get("cash_flows") if isinstance(result, dict) else None
            if isinstance(cf_items, list):
                cash_flows.extend(x for x in cf_items if isinstance(x, dict))
            raw_details = result.get("details") if isinstance(result, dict) else None
            if isinstance(raw_details, list):
                details.extend(x for x in raw_details if isinstance(x, dict))
            elif isinstance(raw_details, dict):
                details.append(raw_details)
            page_count = int((result or {}).get("page_count") or 1)
            if page >= page_count:
                break
            page += 1
        return {"cash_flows": cash_flows, "details": details}

    async def get_finance_balance(self, start: date, end: date) -> dict:
        """Fetch /v1/finance/balance supporting both enveloped and root total payloads."""
        data = await self.client.post(
            "/v1/finance/balance",
            {"date_from": start.isoformat(), "date_to": end.isoformat()},
        )
        root = data.get("result") if isinstance(data.get("result"), dict) else data
        if not isinstance(root, dict) or not isinstance(root.get("total"), dict):
            raise PlatformApiError("/v1/finance/balance 返回缺少有效 total 结构")
        return data

    async def find_payout_in_window(self, start: date, end: date) -> tuple[date | None, Decimal, dict]:
        """Use binary search over /v1/finance/balance to pinpoint the payout date in [start, end]."""
        whole = await self.get_finance_balance(start, end)
        total_paid = extract_balance_payment_total(whole)
        if total_paid == 0:
            return None, Decimal("0"), whole
        low, high = start, end
        while low < high:
            mid = low + timedelta(days=(high - low).days // 2)
            partial = await self.get_finance_balance(start, mid)
            if extract_balance_payment_total(partial) != 0:
                high = mid
            else:
                low = mid + timedelta(days=1)
        exact = await self.get_finance_balance(low, low)
        exact_paid = extract_balance_payment_total(exact)
        if exact_paid == 0:
            return low, abs(total_paid), whole
        return low, abs(exact_paid), exact

    async def fetch_realization_report(self, year: int, month: int, contract_currency: str = "RUB") -> dict:
        """Fetch monthly formal realization report (2026 numbered xlsx reports with legacy fallback)."""
        start = date(year, month, 1)
        end = date(year, month, monthrange(year, month)[1])
        numbers: list[str] = []
        primary_exc: PlatformApiError | None = None
        try:
            listing = await self.client.post(
                "/v1/report/finance/realization/list",
                {"from": start.isoformat(), "to": end.isoformat()},
            )
            raw_reports = listing.get("reports") or (listing.get("result") or {}).get("reports") or []
            for entry in raw_reports:
                if isinstance(entry, dict) and isinstance(entry.get("number"), str) and entry["number"].strip():
                    num = entry["number"].strip()
                    if num not in numbers:
                        numbers.append(num)

            if numbers:
                parsed_rows: list[dict] = []
                detected_currency = contract_currency.upper()
                for num in numbers:
                    created = await self.client.post(
                        "/v1/report/finance/realization/number/posting/create", {"number": num}
                    )
                    code = (created.get("result") or {}).get("code") or created.get("code")
                    if not isinstance(code, str) or not code.strip():
                        raise PlatformApiError(f"逐单结算报告 {num} 未返回有效下载 code")
                    content = await self.fetch_report_file(code.strip())
                    parsed_rows.extend(parse_realization_xlsx(content, num, detected_currency))
                return {"currency": detected_currency, "rows": parsed_rows}
        except PlatformApiError as exc:
            primary_exc = exc

        # Fallback to /v1/finance/realization/posting when numbered xlsx report is empty or blocked (e.g. /v1/report/info 403)
        try:
            legacy = await self.client.post("/v1/finance/realization/posting", {"year": year, "month": month})
            res = legacy.get("result") if isinstance(legacy.get("result"), dict) else legacy
            rows = res.get("rows") if isinstance(res, dict) else None
            if isinstance(rows, list) and rows:
                header = res.get("header") if isinstance(res.get("header"), dict) else {}
                report_no = str(header.get("number") or f"legacy-{year:04d}-{month:02d}").strip()
                parsed_legacy: list[dict] = []
                for r in rows:
                    if not isinstance(r, dict):
                        continue
                    deliv = r.get("delivery_commission") or {}
                    ret = r.get("return_commission") or {}
                    if r.get("net") is not None:
                        net_val = _parse_decimal_safe(r.get("net"))
                    else:
                        deliv_total = _parse_decimal_safe(deliv.get("total") if deliv.get("total") is not None else deliv.get("amount") or 0)
                        ret_total = _parse_decimal_safe(ret.get("total") if ret.get("total") is not None else ret.get("amount") or 0)
                        net_val = deliv_total - ret_total
                    parsed_legacy.append(
                        {
                            "report_number": report_no,
                            "posting_number": str((r.get("order") or {}).get("posting_number") or r.get("posting_number") or "").strip(),
                            "sold_qty": int(deliv.get("quantity") or 0),
                            "returned_qty": int(ret.get("quantity") or 0),
                            "seller_price": _parse_decimal_safe(r.get("seller_price_per_instance") or 0),
                            "net_accrual": net_val,
                        }
                    )
                return {
                    "currency": str(header.get("currency_sys_name") or contract_currency).upper(),
                    "rows": parsed_legacy,
                }
        except PlatformApiError:
            pass

        if primary_exc is not None:
            raise primary_exc
        return {"currency": contract_currency.upper(), "rows": []}

    async def list_product_ids(self, visibility: str = "ALL") -> list[dict]:
        """Paginate /v3/product/list to enumerate all store products."""
        items: list[dict] = []
        last_id = ""
        seen: set[str] = set()
        while True:
            data = await self.client.post(
                "/v3/product/list",
                {"filter": {"visibility": visibility}, "last_id": last_id, "limit": 1000},
            )
            res = data.get("result") if isinstance(data.get("result"), dict) else data
            page = res.get("items") if isinstance(res, dict) else None
            if not isinstance(page, list):
                raise PlatformApiError("/v3/product/list 返回异常商品列表结构")
            items.extend(page)
            next_id = str((res or {}).get("last_id") or "")
            if not next_id or not page or next_id in seen:
                break
            seen.add(next_id)
            last_id = next_id
        return items

    async def get_product_info_list(self, product_ids: list[int]) -> list[dict]:
        """Fetch product metadata, SKUs, images, and stocks in chunks of 1000."""
        items: list[dict] = []
        for idx in range(0, len(product_ids), 1000):
            chunk = product_ids[idx : idx + 1000]
            if not chunk:
                continue
            data = await self.client.post("/v3/product/info/list", {"product_id": chunk})
            res = data.get("result") if isinstance(data.get("result"), dict) else data
            page = res.get("items") if isinstance(res, dict) else data.get("items")
            if isinstance(page, list):
                items.extend(page)
        return items

    async def list_product_prices(self, visibility: str = "ALL") -> list[dict]:
        """Paginate /v5/product/info/prices for prices, price indexes, commissions, and volume weight."""
        items: list[dict] = []
        cursor = ""
        seen: set[str] = set()
        while True:
            data = await self.client.post(
                "/v5/product/info/prices",
                {"cursor": cursor, "filter": {"visibility": visibility}, "limit": 1000},
            )
            res = data.get("result") if isinstance(data.get("result"), dict) else data
            page = res.get("items") if isinstance(res, dict) else data.get("items")
            if not isinstance(page, list):
                raise PlatformApiError("/v5/product/info/prices 返回异常价格结构")
            items.extend(page)
            next_cursor = str((res or {}).get("cursor") or "")
            if not next_cursor or not page or next_cursor in seen:
                break
            seen.add(next_cursor)
            cursor = next_cursor
        return items

    async def list_actions(self) -> list[dict]:
        """List available/active Ozon marketing actions via GET /v1/actions."""
        data = await self.client.request_json("GET", "/v1/actions")
        res = data.get("result")
        return res if isinstance(res, list) else []

    async def list_action_products(self, action_id: int) -> list[dict]:
        """List products currently participating in a given Ozon action."""
        items: list[dict] = []
        offset = 0
        while True:
            data = await self.client.post(
                "/v1/actions/products",
                {"action_id": action_id, "limit": 100, "offset": offset},
            )
            res = data.get("result") if isinstance(data.get("result"), dict) else data
            page = res.get("products") if isinstance(res, dict) else None
            if not isinstance(page, list) or not page:
                break
            items.extend(page)
            if len(page) < 100:
                break
            offset += 100
        return items


def _parse_decimal_safe(val: object) -> Decimal:
    try:
        cleaned = str(val).replace("\xa0", "").replace(" ", "").replace(",", ".")
        d = Decimal(cleaned)
        if d.is_finite():
            return d
    except (InvalidOperation, ValueError):
        pass
    raise PlatformApiError(f"平台返回无效金额数值：{val}")


def extract_balance_payment_total(payload: dict) -> Decimal:
    """Extract payments sum from /v1/finance/balance response."""
    root = payload.get("result") if isinstance(payload.get("result"), dict) else payload
    total = (root or {}).get("total") or {}
    val = total.get("payments")
    if val is None:
        return Decimal("0")
    items = val if isinstance(val, list) else [val]
    acc = Decimal("0")
    for item in items:
        if isinstance(item, dict):
            item = item.get("value") if item.get("value") is not None else item.get("amount")
        if item is None or item == "":
            continue
        acc += _parse_decimal_safe(item)
    return acc


def extract_balance_payment_currency(payload: dict, default: str = "RUB") -> str:
    """Extract currency_code from /v1/finance/balance total.payments or total.accrued."""
    root = payload.get("result") if isinstance(payload.get("result"), dict) else payload
    total = (root or {}).get("total") or {}
    payments = total.get("payments")
    items = payments if isinstance(payments, list) else ([payments] if payments else [])
    for item in items:
        if isinstance(item, dict) and item.get("currency_code"):
            return str(item["currency_code"]).upper()
    accrued = total.get("accrued")
    if isinstance(accrued, dict) and accrued.get("currency_code"):
        return str(accrued["currency_code"]).upper()
    return default.upper()


def _norm_header(val: object) -> str:
    return " ".join(str(val or "").lower().replace("ё", "е").split())


def parse_realization_xlsx(content: bytes, report_number: str, expected_currency: str = "RUB") -> list[dict]:
    """Parse Ozon numbered per-posting realization .xlsx report."""
    if not content.startswith(b"PK"):
        raise PlatformApiError("逐单结算报告格式未识别（非有效 XLSX 文件）")
    wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    try:
        sheet = wb.worksheets[0]
        rows_iter = iter(sheet.values)
        top: tuple = ()
        cols: dict[str, int] = {}
        header_tokens: list[str] = []

        for idx, row in enumerate(rows_iter):
            if idx >= 80:
                break
            header_tokens.extend(_norm_header(v) for v in row if v is not None)
            if top and any("количество" in _norm_header(v) for v in row):
                group = ""
                candidate: dict[str, int] = {}
                for i, (first, second) in enumerate(zip(top, row, strict=False)):
                    if first:
                        group = _norm_header(first)
                    label = _norm_header(second) or _norm_header(first)
                    if label.startswith(("цена продавца", "цена до скидок по поручению продавца")):
                        candidate["price"] = i
                    elif label.startswith("всего к начислению"):
                        candidate["net"] = i
                    elif label.startswith("номер отправления") or (group == "отправление" and label == "номер"):
                        candidate["posting"] = i
                    elif label.startswith("количество"):
                        if group == "реализовано":
                            candidate["sold"] = i
                        elif group.startswith("возвращено"):
                            candidate["returned"] = i
                if {"price", "net", "posting", "sold", "returned"}.issubset(candidate.keys()):
                    cols = candidate
                    break
            top = row

        if not cols:
            raise PlatformApiError("逐单结算报告表头未识别（缺少关键列）")

        results: list[dict] = []
        for line_idx, line in enumerate(rows_iter):
            if all(v is None for v in line):
                continue
            if line_idx == 0 and all(str(v) == str(i) for i, v in enumerate(line, 1)):
                continue
            posting_raw = line[cols["posting"]]
            if not posting_raw:
                first_txt = next((_norm_header(v) for v in line if isinstance(v, str) and v.strip()), "")
                if first_txt in {"итого", "итого:", "всего", "всего:"} or re.match(r"^(итого|всего)\b", first_txt):
                    continue
                continue
            sold_raw = line[cols["sold"]]
            ret_raw = line[cols["returned"]]
            sold = int(_parse_decimal_safe(sold_raw)) if sold_raw is not None else 0
            returned = int(_parse_decimal_safe(ret_raw)) if ret_raw is not None else 0
            results.append(
                {
                    "report_number": report_number,
                    "posting_number": str(posting_raw).strip(),
                    "sold_qty": sold,
                    "returned_qty": returned,
                    "seller_price": _parse_decimal_safe(line[cols["price"]] or 0),
                    "net_accrual": _parse_decimal_safe(line[cols["net"]] or 0),
                }
            )
        return results
    finally:
        wb.close()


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
