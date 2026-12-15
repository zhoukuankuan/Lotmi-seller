import base64
import gzip
import hashlib
import json
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from app.core.decimal_utils import to_decimal
from app.core.time_utils import business_date, business_today, date_range_to_utc_bounds, utcnow
from app.modules.orders.models import FinanceTransaction, FulfillmentType, Order, OrderItem
from app.modules.orders.profit_engine import CANCELLED_STATUSES, compute_order_profit
from app.modules.stores.models import Store
from app.platform.client import PlatformApiError, parse_iso_datetime
from app.platform.seller_api import LotmiSellerApi, parse_delivery_report_csv

from .models import RawPlatformDocument, SyncDayState, SyncDayStatus, SyncRun, SyncStatus


def archive_raw_document(
    db: Session,
    *,
    store_id: str,
    sync_run_id: str | None,
    doc_type: str,
    source_endpoint: str,
    payload_text: str,
    business_day: date | None = None,
) -> RawPlatformDocument:
    """Layer 1 append-only evidence archive with SHA-256 deduplication and gzip compression."""
    raw_bytes = payload_text.encode("utf-8")
    digest = hashlib.sha256(raw_bytes).hexdigest()

    # Deduplicate identical snapshots for the same store/doc_type/day to prevent DB bloat
    existing = db.scalar(
        select(RawPlatformDocument).where(
            RawPlatformDocument.store_id == store_id,
            RawPlatformDocument.doc_type == doc_type,
            RawPlatformDocument.business_date == business_day,
            RawPlatformDocument.content_sha256 == digest,
        )
    )
    if existing:
        return existing

    compressed_b64 = base64.b64encode(gzip.compress(raw_bytes, compresslevel=6)).decode("ascii")
    doc = RawPlatformDocument(
        store_id=store_id,
        sync_run_id=sync_run_id,
        doc_type=doc_type,
        source_endpoint=source_endpoint,
        business_date=business_day,
        content_sha256=digest,
        is_compressed=True,
        payload_text=compressed_b64,
    )
    db.add(doc)
    return doc


def read_raw_document_text(doc: RawPlatformDocument) -> str:
    """Decompress Layer 1 raw document transparently."""
    if doc.is_compressed:
        return gzip.decompress(base64.b64decode(doc.payload_text.encode("ascii"))).decode("utf-8")
    return doc.payload_text


def _record_day_state(
    db: Session,
    store_id: str,
    domain: str,
    day: date,
    status: SyncDayStatus,
    error_message: str | None = None,
) -> None:
    row = db.scalar(
        select(SyncDayState).where(
            SyncDayState.store_id == store_id,
            SyncDayState.domain == domain,
            SyncDayState.business_date == day,
        )
    )
    if row:
        row.status = status
        row.error_message = error_message
    else:
        db.add(
            SyncDayState(
                store_id=store_id,
                domain=domain,
                business_date=day,
                status=status,
                error_message=error_message,
            )
        )


def _classify_operation(op_type: str, op_name: str, fallback: str = "other") -> tuple[str, bool]:
    low = f"{op_type} {op_name}".lower()
    if any(k in low for k in ("advert", "cpc", "payperclick", "клик", "promo", "campaign", "stencils", "продвиж", "реклам")):
        return "advertising", True
    if any(k in low for k in ("premium", "subscription", "stars", "review", "analytics", "аналитик", "подпис")):
        return "store_service", True
    if any(k in low for k in ("acquiring", "эквайр")):
        return "acquiring", False
    if any(k in low for k in ("electronic", "электрон")):
        return "electronic_service", False
    if any(k in low for k in ("contract", "договор")):
        return "contract_conclusion", False
    if any(k in low for k in ("commission", "комисс")):
        return "commission", False
    if any(k in low for k in ("delivery", "logistic", "last_mile", "достав", "логист", "магистрал")):
        return "logistics", False
    if any(k in low for k in ("return", "cancel", "возврат", "отмен")):
        return "return_or_cancel", False
    if any(k in low for k in ("agent_delivered", "sale", "выкуп", "реализ", "продаж")):
        return "sale", False
    return fallback, False


def _extract_money(money: object) -> tuple[Decimal, str]:
    if isinstance(money, dict):
        val = money.get("amount")
        if val is None:
            val = money.get("value")
        amt = to_decimal(val) or Decimal("0")
        curr = str(money.get("currency") or money.get("currency_code") or "RUB").upper()
        return amt, curr
    return to_decimal(money) or Decimal("0"), "RUB"


RFBS_TPL_INTEGRATION_TYPES = {"aggregator", "ozon_outsourced", "non_integrated"}


def _resolve_fulfillment_type(raw: dict, default_type: FulfillmentType) -> FulfillmentType:
    if default_type in (FulfillmentType.FBO, FulfillmentType.FBP):
        return default_type
    schema = str(raw.get("delivery_schema") or "").strip().lower()
    tpl_type = str(raw.get("tpl_integration_type") or "").strip().lower()
    method_text = json.dumps(raw.get("delivery_method") or "", ensure_ascii=False).lower()
    if schema == "fbp" or "fbp" in method_text:
        return FulfillmentType.FBP
    if schema == "rfbs" or "rfbs" in method_text or tpl_type in RFBS_TPL_INTEGRATION_TYPES:
        return FulfillmentType.rFBS
    return default_type


SHIPPED_OR_DELIVERED_STATUSES = {
    "delivering",
    "driver_pickup",
    "sent_by_seller",
    "in_transit",
    "delivered",
}
FBP_FBO_DISPATCHED_STATUSES = SHIPPED_OR_DELIVERED_STATUSES | {"awaiting_deliver"}


def _extract_actual_shipped_at(raw: dict, resolved_ftype: FulfillmentType = FulfillmentType.FBS):
    """Extract authentic shipment timestamp without confusing Ozon's planned shipment_date deadline.

    - Ozon /v4/posting/fbs/list populates `shipment_date` as the scheduled shipment deadline even for
      unshipped cancellations and `awaiting_packaging` orders. For rFBS/FBS, only `delivering_date`
      is an authentic handover timestamp (`shipment_date` may only be used when status already proves
      dispatch or `cancellation.cancelled_after_ship` is explicitly True).
    - For warehouse-fulfilled FBP/FBO orders, Ozon list APIs often omit `delivering_date` and
      `shipment_date`; once status reaches `awaiting_deliver`/`delivering`/`delivered`, fall back to
      the warehouse processing timestamp (`in_process_at` / `order_date`).
    """
    delivering_dt = parse_iso_datetime(raw.get("delivering_date"))
    if delivering_dt is not None:
        return delivering_dt
    status = str(raw.get("status") or "").strip().lower()
    if status in CANCELLED_STATUSES:
        cancellation = raw.get("cancellation") or {}
        if isinstance(cancellation, dict) and cancellation.get("cancelled_after_ship") is True:
            return parse_iso_datetime(raw.get("shipment_date"))
        return None
    if resolved_ftype in (FulfillmentType.FBP, FulfillmentType.FBO):
        if status in FBP_FBO_DISPATCHED_STATUSES:
            return parse_iso_datetime(
                raw.get("shipment_date")
                or raw.get("in_process_at")
                or raw.get("order_date")
                or raw.get("fbp_order_date")
                or raw.get("created_at")
            )
        return None
    if status in SHIPPED_OR_DELIVERED_STATUSES:
        return parse_iso_datetime(raw.get("shipment_date"))
    return None


def upsert_posting(db: Session, store: Store, raw: dict, ftype: FulfillmentType) -> Order:
    posting_number = str(raw.get("posting_number") or "").strip()
    resolved_ftype = _resolve_fulfillment_type(raw, ftype)
    order = db.scalar(
        select(Order).where(Order.store_id == store.id, Order.posting_number == posting_number)
    )
    ordered_at = parse_iso_datetime(
        raw.get("order_date")
        or raw.get("fbp_order_date")
        or raw.get("in_process_at")
        or raw.get("created_at")
    )
    shipped_at = _extract_actual_shipped_at(raw, resolved_ftype)
    delivered_at = parse_iso_datetime(raw.get("delivered_at"))

    analytics = raw.get("analytics_data") or {}
    market_country = str(analytics.get("country") or store.default_market_country or "RU")[:8].upper()
    products = raw.get("products") or []
    fin_products = ((raw.get("financial_data") or {}).get("products")) or []
    fin_by_sku = {str(fp.get("product_id") or fp.get("sku") or ""): fp for fp in fin_products}

    gross = Decimal("0")
    orig_curr = "RUB"
    parsed_items: list[dict] = []
    for p in products:
        sku = str(p.get("sku") or p.get("product_id") or "").strip()
        if not sku:
            continue
        qty = max(1, int(p.get("quantity") or 1))
        fp = fin_by_sku.get(sku) or {}
        raw_price = p.get("price")
        if isinstance(raw_price, dict):
            price, curr = _extract_money(raw_price)
        elif raw_price is not None:
            price = to_decimal(raw_price) or Decimal("0")
            curr = str(p.get("currency_code") or "RUB").upper()
        elif fp.get("price") is not None:
            price = to_decimal(fp.get("price")) or Decimal("0")
            curr = str(p.get("currency_code") or "RUB").upper()
        else:
            price = Decimal("0")
            curr = str(p.get("currency_code") or "RUB").upper()
        orig_curr = curr
        line_total = price * Decimal(qty)
        gross += line_total

        comm_field = fp.get("commission")
        if isinstance(comm_field, dict):
            comm_pct = to_decimal(comm_field.get("percent"))
            raw_comm_amt = to_decimal(comm_field.get("amount"))
            comm_curr = str(comm_field.get("currency") or comm_field.get("currency_code") or curr).upper()
            comm_amt = (
                abs(raw_comm_amt)
                if raw_comm_amt is not None and raw_comm_amt != 0 and comm_curr == curr
                else None
            )
        else:
            comm_pct = to_decimal(fp.get("commission_percent"))
            raw_comm_amt = to_decimal(fp.get("commission_amount"))
            comm_amt = abs(raw_comm_amt) if raw_comm_amt is not None and raw_comm_amt != 0 else None

        parsed_items.append(
            {
                "sku": sku,
                "offer_id": str(p.get("offer_id") or "").strip() or None,
                "product_name": str(p.get("name") or "")[:255],
                "quantity": qty,
                "unit_price_original": price,
                "line_total_original": line_total,
                "commission_percent": comm_pct,
                "commission_amount_original": comm_amt,
            }
        )

    if order is None:
        order = Order(
            store_id=store.id,
            posting_number=posting_number,
            fulfillment_type=resolved_ftype,
            platform_status=str(raw.get("status") or "unknown"),
            market_country=market_country,
            original_currency=orig_curr,
            contract_currency=store.contract_currency,
        )
        db.add(order)
        db.flush()

    order.order_number = str(raw.get("order_number") or order.order_number or "") or None
    order.fulfillment_type = resolved_ftype
    order.platform_status = str(raw.get("status") or order.platform_status)
    order.market_country = market_country
    order.original_currency = orig_curr
    if ordered_at:
        order.ordered_at = ordered_at
        order.ordered_date = business_date(ordered_at, store.timezone)
    if shipped_at and not order.shipped_at:
        order.shipped_at = shipped_at
        order.shipped_date = business_date(shipped_at, store.timezone)
    elif (
        str(raw.get("status") or "").strip().lower() in CANCELLED_STATUSES
        and shipped_at is None
        and order.delivered_date is None
    ):
        cancellation = raw.get("cancellation") or {}
        if isinstance(cancellation, dict) and cancellation.get("cancelled_after_ship") is False:
            order.shipped_at = None
            order.shipped_date = None
    if delivered_at and not order.delivered_at:
        order.delivered_at = delivered_at
        order.delivered_date = business_date(delivered_at, store.timezone)
        order.delivery_evidence_source = "platform_api"
    order.gross_sales_original = gross
    # Raw JSON is archived once in Layer 1 (raw_platform_documents); avoid duplicating per-row bloat.
    order.raw_payload_json = None

    if parsed_items:
        order.items.clear()
        db.flush()
        for item in parsed_items:
            order.items.append(OrderItem(**item))

    return order


def upsert_accrual_record(
    db: Session,
    store: Store,
    raw: dict,
    day: date,
    type_map: dict[int, dict] | None = None,
) -> tuple[int, set[str]]:
    """Parse real Ozon/Lotmi /v1/finance/accrual/by-day nested structure into structured FinanceTransaction rows."""
    tmap = type_map or {}
    accrual_id = str(raw.get("accrual_id") or raw.get("operation_id") or raw.get("id") or "").strip()
    if not accrual_id:
        return 0, set()

    posting_obj = raw.get("posting") or {}
    posting_num = (
        str(
            raw.get("unit_number")
            or posting_obj.get("posting_number")
            or raw.get("posting_number")
            or ""
        ).strip()
        or None
    )

    components: list[tuple[str, object, int | None, str, str | None, int | None]] = []
    for p_idx, prod in enumerate(posting_obj.get("products") or []):
        comm = prod.get("commission") or {}
        if comm.get("sale_amount"):
            components.append((f"p{p_idx}:sale", comm["sale_amount"], None, "sale", None, None))
        if comm.get("commission"):
            components.append((f"p{p_idx}:comm", comm["commission"], None, "commission", None, None))
        for s_idx, svc in enumerate((prod.get("delivery") or {}).get("services") or []):
            components.append((f"p{p_idx}:deliv:{s_idx}", svc.get("accrued"), svc.get("type_id"), "logistics", None, None))

    for i_idx, item in enumerate((raw.get("item_fees") or {}).get("fees") or []):
        raw_sku = str(item.get("sku") or "").strip() or None
        raw_qty_val = item.get("quantity")
        try:
            raw_qty = int(raw_qty_val) if raw_qty_val is not None and int(raw_qty_val) > 0 else None
        except (TypeError, ValueError):
            raw_qty = None
        for f_idx, fee in enumerate(item.get("fees") or []):
            components.append((f"item:{i_idx}:{f_idx}", fee.get("accrued"), fee.get("type_id"), "other", raw_sku, raw_qty))

    non_item = raw.get("non_item_fee") or {}
    if non_item.get("accrued"):
        components.append(("non-item", non_item["accrued"], non_item.get("type_id"), "other", None, None))

    for c_idx, fee in enumerate((raw.get("container_fees") or {}).get("fees") or []):
        components.append((f"container:{c_idx}", fee.get("accrued"), fee.get("type_id"), "other", None, None))

    # Flat fallback (e.g. legacy or total-only payload)
    if not components:
        if raw.get("total_amount") is not None:
            components.append(("total", raw["total_amount"], raw.get("type_id"), "other", None, None))
        elif raw.get("amount") is not None:
            components.append(
                ("flat", {"amount": raw["amount"], "currency": raw.get("currency", "RUB")}, None, "other", None, None)
            )

    inserted = 0
    touched_postings: set[str] = set()

    for comp_key, money_obj, type_id, fallback_cat, item_sku, item_qty in components:
        amt, curr = _extract_money(money_obj)
        if amt == 0:
            continue
        ext_id = f"accrual:{accrual_id}:{comp_key}"
        existing = db.scalar(
            select(FinanceTransaction).where(
                FinanceTransaction.store_id == store.id,
                FinanceTransaction.external_id == ext_id,
            )
        )
        if existing:
            if existing.item_sku is None and item_sku is not None:
                existing.item_sku = item_sku
                existing.item_quantity = item_qty
            continue

        t_info = tmap.get(int(type_id)) if type_id is not None else None
        op_type = str((t_info or {}).get("name") or raw.get("operation_type") or f"type:{type_id or fallback_cat}")
        op_name = str((t_info or {}).get("description") or raw.get("operation_type_name") or op_type)
        cat, is_store_level = _classify_operation(op_type, op_name, fallback=fallback_cat)

        db.add(
            FinanceTransaction(
                store_id=store.id,
                external_id=ext_id,
                posting_number=posting_num,
                accrual_date=day,
                operation_type=op_type[:120],
                operation_name=op_name[:255],
                category=cat,
                is_store_level=is_store_level or (posting_num is None),
                currency=curr,
                amount_original=amt,
                item_sku=item_sku,
                item_quantity=item_qty,
                raw_payload_json=None,
            )
        )
        inserted += 1
        if posting_num:
            touched_postings.add(posting_num)

    return inserted, touched_postings


def cleanup_stale_error_states(db: Session, keep_days: int = 7) -> dict[str, int]:
    """Automatically prune failed/partial_failed SyncRun logs and failed SyncDayState rows older than keep_days.

    Never deletes orders, finance transactions, or raw platform documents.
    """
    cutoff = utcnow() - timedelta(days=keep_days)
    deleted_runs = db.execute(
        delete(SyncRun).where(
            SyncRun.status.in_([SyncStatus.failed, SyncStatus.partial_failed]),
            SyncRun.started_at < cutoff,
        ),
        execution_options={"synchronize_session": False},
    ).rowcount or 0
    deleted_days = db.execute(
        delete(SyncDayState).where(
            SyncDayState.status == SyncDayStatus.failed,
            SyncDayState.updated_at < cutoff,
        ),
        execution_options={"synchronize_session": False},
    ).rowcount or 0
    if deleted_runs or deleted_days:
        db.commit()
    return {"deleted_runs": int(deleted_runs), "deleted_failed_days": int(deleted_days)}


def recover_stale_sync_runs(db: Session) -> int:
    """Mark any leftover queued/running sync runs from a previous crashed process as failed, and prune >7d errors."""
    stale = db.scalars(
        select(SyncRun).where(SyncRun.status.in_([SyncStatus.queued, SyncStatus.running]))
    ).all()
    if stale:
        now = utcnow()
        for run in stale:
            run.status = SyncStatus.failed
            run.error_message = "服务重启导致上次同步任务异常中断，请重新点击同步并补全。"
            run.finished_at = now
            store = db.get(Store, run.store_id)
            if store and store.last_sync_status in {"queued", "running"}:
                store.last_sync_status = SyncStatus.failed.value
                store.last_sync_error = run.error_message
        db.commit()
    cleanup_stale_error_states(db, keep_days=7)
    return len(stale)


def _chunk_date_windows(days: list[date], max_window_days: int = 14) -> list[tuple[date, date, list[date]]]:
    """Group sorted dates into contiguous windows of at most max_window_days for fast order list fetching."""
    if not days:
        return []
    windows: list[tuple[date, date, list[date]]] = []
    win_start = days[0]
    win_days = [days[0]]
    for d in days[1:]:
        if (d - win_days[-1]).days == 1 and (d - win_start).days < max_window_days:
            win_days.append(d)
        else:
            windows.append((win_start, win_days[-1], win_days))
            win_start = d
            win_days = [d]
    windows.append((win_start, win_days[-1], win_days))
    return windows


def _apply_delivery_rows(
    db: Session,
    store: Store,
    rows: list[dict],
    evidence_source: str,
) -> int:
    updated = 0
    for item in rows:
        order = db.scalar(
            select(Order).where(Order.store_id == store.id, Order.posting_number == item["posting_number"])
        )
        if not order:
            continue
        touched = False
        shipped_dt = parse_iso_datetime(item["shipped_at"])
        delivered_dt = parse_iso_datetime(item["delivered_at"])
        if shipped_dt and not order.shipped_at:
            order.shipped_at = shipped_dt
            order.shipped_date = business_date(shipped_dt, store.timezone)
            touched = True
        if delivered_dt and not order.delivered_at:
            order.delivered_at = delivered_dt
            order.delivered_date = business_date(delivered_dt, store.timezone)
            order.delivery_evidence_source = evidence_source
            touched = True
        if touched:
            compute_order_profit(db, order)
            updated += 1
    return updated


def create_queued_sync_run(
    db: Session,
    store: Store,
    *,
    mode: str = "quick",
    date_from: date | None = None,
    date_to: date | None = None,
    triggered_by: str = "manual",
) -> SyncRun:
    today = business_today(store.timezone)
    if date_to is None:
        date_to = today
    if date_from is None:
        if mode == "quick":
            last_ok_day = db.scalar(
                select(func.max(SyncDayState.business_date)).where(
                    SyncDayState.store_id == store.id,
                    SyncDayState.status.in_([SyncDayStatus.success, SyncDayStatus.empty]),
                )
            )
            if last_ok_day is None:
                date_from = today - timedelta(days=365)
            else:
                # Auto-bridge any sync gap (at least 7 days lookback, up to 90 days auto-bridge)
                default_from = today - timedelta(days=7)
                gap_from = max(today - timedelta(days=90), last_ok_day - timedelta(days=3))
                date_from = min(default_from, gap_from)
        else:
            date_from = today - timedelta(days=30)

    run = SyncRun(
        store_id=store.id,
        mode=mode,
        status=SyncStatus.queued,
        triggered_by=triggered_by,
        date_from=date_from,
        date_to=date_to,
        progress_stage="排队中",
        progress_message=f"已入队，准备同步 {date_from} ~ {date_to}",
        progress_percent=0,
    )
    db.add(run)
    store.last_sync_status = SyncStatus.queued.value
    store.last_sync_error = None
    db.commit()
    db.refresh(run)
    return run


def _set_progress(
    session_factory,
    run_id: str,
    *,
    stage: str,
    message: str,
    percent: int,
) -> None:
    with session_factory() as db:
        rn = db.get(SyncRun, run_id)
        if rn:
            rn.progress_stage = stage[:64]
            rn.progress_message = message[:255]
            rn.progress_percent = max(0, min(100, int(percent)))
            db.commit()


async def execute_sync_run(
    session_factory,
    run_id: str,
) -> None:
    """Execute sync in background with short commits:
    1) Fast 14-day batch windows for FBS/rFBS, FBO, and FBP postings directly via list APIs;
    2) Per-day short commits for daily accruals (linking both posting_number and 2-part order_number);
    3) Automatic once-per-day 60-day platform delivery report + sale-accrual delivered_date backfill;
    4) Automatic review of up to 30 oldest un-delivered/open historical orders so deliveries are never missed.
    """
    with session_factory() as db:
        run = db.get(SyncRun, run_id)
        if not run:
            return
        store = db.get(Store, run.store_id)
        if not store:
            run.status = SyncStatus.failed
            run.error_message = "店铺不存在"
            run.finished_at = utcnow()
            db.commit()
            return

        run.status = SyncStatus.running
        store.last_sync_status = SyncStatus.running.value
        db.commit()

        target_days: set[date] = set()
        if run.date_from and run.date_to:
            cursor = run.date_from
            while cursor <= run.date_to:
                target_days.add(cursor)
                cursor += timedelta(days=1)

        if run.mode == "quick":
            failed_rows = db.scalars(
                select(SyncDayState.business_date)
                .where(SyncDayState.store_id == store.id, SyncDayState.status == SyncDayStatus.failed)
                .order_by(SyncDayState.business_date.asc())
                .limit(15)
            ).all()
            target_days.update(failed_rows)

        ordered_days = sorted(target_days)
        order_windows = _chunk_date_windows(ordered_days, max_window_days=14)
        api = LotmiSellerApi(store)
        store_id = store.id
        store_tz = store.timezone

    errors: list[str] = []
    total_orders = 0
    total_txs = 0
    total_recomputed = 0

    try:
        # 1. Inspect API Key expiry & accrual types outside DB write transaction
        _set_progress(session_factory, run_id, stage="校验凭据", message="正在检测 API 密钥有效期与应计类型字典…", percent=5)
        expires_at = await api.inspect_key_expiry()
        try:
            type_map = await api.get_accrual_types()
        except PlatformApiError:
            type_map = {}

        if expires_at is not None:
            with session_factory() as db:
                st = db.get(Store, store_id)
                if st:
                    st.api_key_expires_at = expires_at
                    db.commit()

        # 2a. Fetch FBS/rFBS, FBO & FBP orders directly in fast 14-day windows
        win_total = max(1, len(order_windows))
        for win_idx, (win_start, win_end, win_days) in enumerate(order_windows, start=1):
            pct = 10 + int((win_idx - 1) / win_total * 35)
            _set_progress(
                session_factory,
                run_id,
                stage="拉取订单",
                message=f"正在拉取 FBS/FBO/FBP 订单 {win_start} ~ {win_end}（第 {win_idx}/{win_total} 批）",
                percent=pct,
            )
            since_utc, to_utc = date_range_to_utc_bounds(win_start, win_end, store_tz)
            fbs: list[dict] | None = None
            fbo: list[dict] | None = None
            fbp: list[dict] | None = None
            order_err: str | None = None
            try:
                fbs = await api.list_fbs_postings(since_utc, to_utc)
                fbo = await api.list_fbo_postings(since_utc, to_utc)
                fbp = await api.list_fbp_postings(since_utc, to_utc)
            except PlatformApiError as exc:
                order_err = exc.message
                errors.append(f"订单 {win_start}~{win_end}: {exc.message}")

            with session_factory() as db:
                st = db.get(Store, store_id)
                rn = db.get(SyncRun, run_id)
                if not st or not rn:
                    return
                if order_err:
                    for d in win_days:
                        _record_day_state(db, store_id, "orders", d, SyncDayStatus.failed, order_err)
                else:
                    if fbs:
                        archive_raw_document(
                            db,
                            store_id=store_id,
                            sync_run_id=run_id,
                            doc_type="fbs_postings",
                            source_endpoint="/v4/posting/fbs/list",
                            payload_text=json.dumps(fbs, ensure_ascii=False),
                            business_day=win_end,
                        )
                    if fbo:
                        archive_raw_document(
                            db,
                            store_id=store_id,
                            sync_run_id=run_id,
                            doc_type="fbo_postings",
                            source_endpoint="/v3/posting/fbo/list",
                            payload_text=json.dumps(fbo, ensure_ascii=False),
                            business_day=win_end,
                        )
                    if fbp:
                        archive_raw_document(
                            db,
                            store_id=store_id,
                            sync_run_id=run_id,
                            doc_type="fbp_postings",
                            source_endpoint="/v1/posting/fbp/list",
                            payload_text=json.dumps(fbp, ensure_ascii=False),
                            business_day=win_end,
                        )
                    win_changed: dict[str, Order] = {}
                    for p in fbs or []:
                        o = upsert_posting(db, st, p, FulfillmentType.FBS)
                        win_changed[o.id] = o
                    for p in fbo or []:
                        o = upsert_posting(db, st, p, FulfillmentType.FBO)
                        win_changed[o.id] = o
                    for p in fbp or []:
                        o = upsert_posting(db, st, p, FulfillmentType.FBP)
                        win_changed[o.id] = o
                    status_val = SyncDayStatus.success if win_changed else SyncDayStatus.empty
                    for d in win_days:
                        _record_day_state(db, store_id, "orders", d, status_val)

                    db.flush()
                    total_orders += len(win_changed)
                    for o in win_changed.values():
                        compute_order_profit(db, o)
                        total_recomputed += 1

                    rn.orders_upserted = total_orders
                    rn.orders_recomputed = total_recomputed
                db.commit()

        # 2b. Fetch daily accruals per day with short per-day commits
        day_total = max(1, len(ordered_days))
        for day_idx, day in enumerate(ordered_days, start=1):
            pct = 45 + int((day_idx - 1) / day_total * 40)
            _set_progress(
                session_factory,
                run_id,
                stage="拉取每日应计",
                message=f"正在拉取每日应计 {day}（第 {day_idx}/{day_total} 天）",
                percent=pct,
            )
            accruals: list[dict] | None = None
            accrual_err: str | None = None
            try:
                accruals = await api.list_accruals_by_day(day.isoformat())
            except PlatformApiError as exc:
                accrual_err = exc.message
                errors.append(f"应计 {day}: {exc.message}")

            with session_factory() as db:
                st = db.get(Store, store_id)
                rn = db.get(SyncRun, run_id)
                if not st or not rn:
                    return
                if accrual_err:
                    _record_day_state(db, store_id, "accruals", day, SyncDayStatus.failed, accrual_err)
                else:
                    if accruals:
                        archive_raw_document(
                            db,
                            store_id=store_id,
                            sync_run_id=run_id,
                            doc_type="daily_accruals",
                            source_endpoint="/v1/finance/accrual/by-day",
                            payload_text=json.dumps(accruals, ensure_ascii=False),
                            business_day=day,
                        )
                    day_postings: set[str] = set()
                    for raw_tx in accruals or []:
                        cnt, pnums = upsert_accrual_record(db, st, raw_tx, day, type_map)
                        total_txs += cnt
                        day_postings.update(pnums)
                    _record_day_state(
                        db,
                        store_id,
                        "accruals",
                        day,
                        SyncDayStatus.success if accruals else SyncDayStatus.empty,
                    )
                    db.flush()
                    if day_postings:
                        extra = db.scalars(
                            select(Order).where(
                                Order.store_id == store_id,
                                or_(
                                    Order.posting_number.in_(day_postings),
                                    Order.order_number.in_(day_postings),
                                ),
                            )
                        ).all()
                        # Backfill delivered_date from sale accruals before recomputing profit
                        sale_pnums = set(
                            db.scalars(
                                select(FinanceTransaction.posting_number).where(
                                    FinanceTransaction.store_id == store_id,
                                    FinanceTransaction.accrual_date == day,
                                    FinanceTransaction.category == "sale",
                                    FinanceTransaction.amount_original > 0,
                                    FinanceTransaction.posting_number.in_(day_postings),
                                )
                            ).all()
                        )
                        for o in extra:
                            if o.delivered_date is None and o.posting_number in sale_pnums:
                                o.delivered_date = day
                                o.delivery_evidence_source = "finance_accrual"
                            compute_order_profit(db, o)
                            total_recomputed += 1
                    rn.transactions_upserted = total_txs
                    rn.orders_recomputed = total_recomputed
                db.commit()

        # 3. Auto-fetch 60-day platform delivery report (at most once per business day)
        today_biz = business_today(store_tz)
        with session_factory() as db:
            already_fetched_report = db.scalar(
                select(RawPlatformDocument.id).where(
                    RawPlatformDocument.store_id == store_id,
                    RawPlatformDocument.doc_type == "delivery_report_auto",
                    RawPlatformDocument.business_date == today_biz,
                ).limit(1)
            )
        if not already_fetched_report:
            _set_progress(session_factory, run_id, stage="拉取签收报告", message="正在拉取近 60 天平台签收报告…", percent=88)
            try:
                rep_since, rep_to = date_range_to_utc_bounds(today_biz - timedelta(days=60), today_biz, store_tz)
                code = await api.create_postings_report(rep_since, rep_to, delivery_schema="fbs")
                csv_bytes = await api.fetch_report_file(code)
                parsed_rows = parse_delivery_report_csv(csv_bytes)
                with session_factory() as db:
                    st = db.get(Store, store_id)
                    if st:
                        archive_raw_document(
                            db,
                            store_id=store_id,
                            sync_run_id=run_id,
                            doc_type="delivery_report_auto",
                            source_endpoint="/v1/report/postings/create",
                            payload_text=csv_bytes.decode("utf-8-sig", errors="replace"),
                            business_day=today_biz,
                        )
                        recalc = _apply_delivery_rows(db, st, parsed_rows, "platform_report")
                        total_recomputed += recalc
                        db.commit()
            except (PlatformApiError, ValueError):
                # Best-effort enhancement: never fail the entire sync if report is temporarily unavailable
                pass

        # 3b. Backfill missing delivered_date from positive sale accruals & FBP/FBO dispatch dates
        with session_factory() as db:
            backfill_fbp_fbo_shipped_dates(db, store_id=store_id)
            bf_cnt = backfill_delivered_dates_from_accruals(db, store_id=store_id, recompute=True)
            total_recomputed += bf_cnt
            db.commit()

        # 3c. Refresh independent COGS vouchers for affected unlocked months
        with session_factory() as db:
            from app.modules.settlement.service import sync_cogs_entries_for_unlocked_months

            synced_months = sorted({d.strftime("%Y-%m") for d in ordered_days})
            sync_cogs_entries_for_unlocked_months(db, store_id=store_id, months=synced_months or None)

        # 4. Auto-review up to 30 oldest un-delivered / open historical orders so long-transit deliveries are never missed
        with session_factory() as db:
            open_orders = db.scalars(
                select(Order)
                .where(
                    Order.store_id == store_id,
                    Order.delivered_date.is_(None),
                    Order.platform_status.notin_(["cancelled", "canceled", "returned"]),
                )
                .order_by(Order.updated_at.asc())
                .limit(30)
            ).all()
            targets = [(o.posting_number, o.fulfillment_type) for o in open_orders]

        open_total = len(targets)
        for idx, (pnum, ftype) in enumerate(targets, start=1):
            _set_progress(
                session_factory,
                run_id,
                stage="复查在途签收",
                message=f"正在复查历史未签收订单 {pnum}（第 {idx}/{open_total} 单）",
                percent=92 + int(idx / max(1, open_total) * 6),
            )
            try:
                if ftype == FulfillmentType.FBO:
                    detail = await api.get_fbo_posting(pnum)
                elif ftype == FulfillmentType.FBP:
                    detail = await api.get_fbp_posting(pnum)
                else:
                    detail = await api.get_fbs_posting(pnum)
            except PlatformApiError:
                continue
            if detail:
                with session_factory() as db:
                    st = db.get(Store, store_id)
                    if st:
                        o = upsert_posting(db, st, detail, ftype)
                        compute_order_profit(db, o)
                        total_recomputed += 1
                        db.commit()

        # 4. Finalize run status
        with session_factory() as db:
            st = db.get(Store, store_id)
            rn = db.get(SyncRun, run_id)
            if rn:
                rn.orders_upserted = total_orders
                rn.transactions_upserted = total_txs
                rn.orders_recomputed = total_recomputed
                rn.progress_percent = 100
                rn.finished_at = utcnow()
                if errors:
                    rn.status = (
                        SyncStatus.partial_failed if (total_orders or total_txs) else SyncStatus.failed
                    )
                    rn.progress_stage = "部分失败" if rn.status == SyncStatus.partial_failed else "同步失败"
                    rn.progress_message = f"完成但有 {len(errors)} 项接口异常，请展开查看失败原因"
                    rn.error_message = "\n".join(errors[:10])
                else:
                    rn.status = SyncStatus.succeeded
                    rn.progress_stage = "已完成"
                    rn.progress_message = f"同步完成：订单 +{total_orders} / 流水 +{total_txs} / 重算 {total_recomputed}"
                if st:
                    st.last_sync_at = rn.finished_at
                    st.last_sync_status = rn.status.value
                    st.last_sync_error = rn.error_message
                db.commit()
            cleanup_stale_error_states(db, keep_days=7)
    except Exception as exc:
        with session_factory() as db:
            st = db.get(Store, store_id)
            rn = db.get(SyncRun, run_id)
            if rn:
                rn.status = SyncStatus.failed
                rn.progress_stage = "同步失败"
                rn.progress_message = f"发生异常：{str(exc)[:180]}"
                rn.error_message = str(exc)
                rn.finished_at = utcnow()
                if st:
                    st.last_sync_at = rn.finished_at
                    st.last_sync_status = SyncStatus.failed.value
                    st.last_sync_error = str(exc)
                db.commit()


async def run_store_sync(
    db: Session,
    store: Store,
    *,
    mode: str = "quick",
    date_from: date | None = None,
    date_to: date | None = None,
    triggered_by: str = "manual",
) -> SyncRun:
    """Synchronous convenience wrapper (used in tests or CLI)."""
    from app.core.database import SessionLocal

    run = create_queued_sync_run(
        db,
        store,
        mode=mode,
        date_from=date_from,
        date_to=date_to,
        triggered_by=triggered_by,
    )
    await execute_sync_run(SessionLocal, run.id)
    db.refresh(run)
    return run


def import_delivery_evidence(db: Session, store: Store, content: bytes, triggered_by: str) -> SyncRun:
    rows = parse_delivery_report_csv(content)
    run = SyncRun(
        store_id=store.id,
        mode="delivery_import",
        status=SyncStatus.running,
        triggered_by=triggered_by,
    )
    db.add(run)
    db.flush()

    archive_raw_document(
        db,
        store_id=store.id,
        sync_run_id=run.id,
        doc_type="delivery_report_csv",
        source_endpoint="manual_upload",
        payload_text=content.decode("utf-8-sig", errors="replace"),
    )

    updated = 0
    for item in rows:
        order = db.scalar(
            select(Order).where(Order.store_id == store.id, Order.posting_number == item["posting_number"])
        )
        if not order:
            continue
        touched = False
        shipped_dt = parse_iso_datetime(item["shipped_at"])
        delivered_dt = parse_iso_datetime(item["delivered_at"])
        if shipped_dt:
            order.shipped_at = shipped_dt
            order.shipped_date = business_date(shipped_dt, store.timezone)
            touched = True
        if delivered_dt:
            order.delivered_at = delivered_dt
            order.delivered_date = business_date(delivered_dt, store.timezone)
            order.delivery_evidence_source = "csv_import"
            touched = True
        if touched:
            compute_order_profit(db, order)
            updated += 1

    run.orders_upserted = updated
    run.orders_recomputed = updated
    run.status = SyncStatus.succeeded
    run.finished_at = utcnow()
    db.commit()
    db.refresh(run)
    return run


def backfill_delivered_dates_from_accruals(
    db: Session,
    *,
    store_id: str | None = None,
    recompute: bool = True,
) -> int:
    """Backfill orders.delivered_date using earliest positive sale accrual_date when missing.

    Authoritative for CEL FBP and rFBS postings where Ozon does not expose buyer delivery timestamps
    but a positive sale accrual confirms delivery.
    """
    sale_stmt = (
        select(
            FinanceTransaction.store_id,
            FinanceTransaction.posting_number,
            func.min(FinanceTransaction.accrual_date).label("sale_date"),
        )
        .where(
            FinanceTransaction.category == "sale",
            FinanceTransaction.amount_original > 0,
            FinanceTransaction.posting_number.is_not(None),
        )
        .group_by(FinanceTransaction.store_id, FinanceTransaction.posting_number)
    )
    if store_id:
        sale_stmt = sale_stmt.where(FinanceTransaction.store_id == store_id)

    sale_map: dict[tuple[str, str], date] = {
        (sid, pnum): sdate
        for sid, pnum, sdate in db.execute(sale_stmt).all()
        if pnum and sdate
    }
    if not sale_map:
        return 0

    ord_stmt = select(Order).where(Order.delivered_date.is_(None))
    if store_id:
        ord_stmt = ord_stmt.where(Order.store_id == store_id)

    updated = 0
    for order in db.scalars(ord_stmt).all():
        if (order.platform_status or "").lower() in CANCELLED_STATUSES:
            continue
        sale_date = sale_map.get((order.store_id, order.posting_number))
        if sale_date is None:
            continue
        order.delivered_date = sale_date
        if not order.delivery_evidence_source:
            order.delivery_evidence_source = "finance_accrual"
        if recompute:
            compute_order_profit(db, order)
        updated += 1
    return updated


def repair_cancelled_unshipped_dates(
    db: Session,
    *,
    store_id: str | None = None,
) -> int:
    """Clear spurious shipped_date (formerly populated from planned shipment_date deadline)
    on cancelled orders that were never delivered and have no actual logistics finance accruals.
    """
    logi_stmt = select(FinanceTransaction.store_id, FinanceTransaction.posting_number).where(
        FinanceTransaction.category == "logistics",
        FinanceTransaction.posting_number.is_not(None),
    )
    if store_id:
        logi_stmt = logi_stmt.where(FinanceTransaction.store_id == store_id)
    shipped_with_logi: set[tuple[str, str]] = {
        (sid, pnum) for sid, pnum in db.execute(logi_stmt).all() if pnum
    }

    ord_stmt = select(Order).where(
        Order.platform_status.in_(list(CANCELLED_STATUSES)),
        Order.shipped_date.is_not(None),
        Order.delivered_date.is_(None),
    )
    if store_id:
        ord_stmt = ord_stmt.where(Order.store_id == store_id)

    cleared = 0
    for order in db.scalars(ord_stmt).all():
        if (order.store_id, order.posting_number) in shipped_with_logi:
            continue
        order.shipped_at = None
        order.shipped_date = None
        cleared += 1
    return cleared


def backfill_fbp_fbo_shipped_dates(
    db: Session,
    *,
    store_id: str | None = None,
) -> int:
    """Backfill missing shipped_date on dispatched/delivered FBP & FBO orders from ordered_date.

    Ozon FBP/FBO APIs omit delivering_date/shipment_date; partner/platform warehouses dispatch on
    in_process/order date. Also backfills cancelled FBP/FBO orders that actually incurred logistics
    accruals (so they fall into shipped returns rather than unshipped cancellations).
    rFBS orders are strictly excluded from this backfill.
    """
    logi_stmt = select(FinanceTransaction.store_id, FinanceTransaction.posting_number).where(
        FinanceTransaction.category == "logistics",
        FinanceTransaction.posting_number.is_not(None),
    )
    if store_id:
        logi_stmt = logi_stmt.where(FinanceTransaction.store_id == store_id)
    shipped_with_logi: set[tuple[str, str]] = {
        (sid, pnum) for sid, pnum in db.execute(logi_stmt).all() if pnum
    }

    target_statuses = list(FBP_FBO_DISPATCHED_STATUSES | CANCELLED_STATUSES)
    ord_stmt = select(Order).where(
        Order.fulfillment_type.in_([FulfillmentType.FBP, FulfillmentType.FBO]),
        Order.shipped_date.is_(None),
        Order.ordered_date.is_not(None),
        Order.platform_status.in_(target_statuses),
    )
    if store_id:
        ord_stmt = ord_stmt.where(Order.store_id == store_id)

    filled = 0
    for order in db.scalars(ord_stmt).all():
        st = (order.platform_status or "").strip().lower()
        if st in CANCELLED_STATUSES and (order.store_id, order.posting_number) not in shipped_with_logi:
            continue
        order.shipped_date = order.ordered_date
        if order.ordered_at and not order.shipped_at:
            order.shipped_at = order.ordered_at
        filled += 1
    return filled


def backfill_accrual_item_metadata_from_raw(db: Session, *, store_id: str | None = None) -> int:
    """Populate item_sku & item_quantity on historical FinanceTransaction rows from Layer 1 daily_accruals."""
    stmt = select(RawPlatformDocument).where(RawPlatformDocument.doc_type == "daily_accruals")
    if store_id:
        stmt = stmt.where(RawPlatformDocument.store_id == store_id)
    docs = db.scalars(stmt.order_by(RawPlatformDocument.business_date.desc())).all()

    meta_by_ext: dict[tuple[str, str], tuple[str, int | None]] = {}
    for doc in docs:
        try:
            payload = json.loads(read_raw_document_text(doc))
        except Exception:
            continue
        if not isinstance(payload, list):
            continue
        for raw in payload:
            if not isinstance(raw, dict):
                continue
            accrual_id = str(raw.get("accrual_id") or raw.get("operation_id") or raw.get("id") or "").strip()
            if not accrual_id:
                continue
            for i_idx, item in enumerate((raw.get("item_fees") or {}).get("fees") or []):
                raw_sku = str(item.get("sku") or "").strip()
                if not raw_sku:
                    continue
                try:
                    raw_qty = int(item.get("quantity")) if item.get("quantity") is not None else None
                    if raw_qty is not None and raw_qty <= 0:
                        raw_qty = None
                except (TypeError, ValueError):
                    raw_qty = None
                for f_idx, _ in enumerate(item.get("fees") or []):
                    ext_id = f"accrual:{accrual_id}:item:{i_idx}:{f_idx}"
                    meta_by_ext[(doc.store_id, ext_id)] = (raw_sku, raw_qty)

    if not meta_by_ext:
        return 0

    ft_stmt = select(FinanceTransaction).where(FinanceTransaction.item_sku.is_(None))
    if store_id:
        ft_stmt = ft_stmt.where(FinanceTransaction.store_id == store_id)

    updated = 0
    for ft in db.scalars(ft_stmt).all():
        meta = meta_by_ext.get((ft.store_id, ft.external_id))
        if meta:
            ft.item_sku, ft.item_quantity = meta
            updated += 1
    return updated


def reparse_orders_from_raw_documents(db: Session, *, store_id: str | None = None) -> dict:
    """Replay archived Layer 1 fbs_postings/fbo_postings/fbp_postings payloads to repair Layer 2 orders & Layer 3 snapshots."""
    stmt = (
        select(RawPlatformDocument)
        .where(RawPlatformDocument.doc_type.in_(["fbs_postings", "fbo_postings", "fbp_postings"]))
        .order_by(RawPlatformDocument.fetched_at.asc(), RawPlatformDocument.id.asc())
    )
    if store_id:
        stmt = stmt.where(RawPlatformDocument.store_id == store_id)
    docs = db.scalars(stmt).all()
    stores_by_id = {s.id: s for s in db.scalars(select(Store)).all()}

    docs_processed = 0
    postings_reparsed = 0
    touched_order_ids: set[str] = set()

    for doc in docs:
        store = stores_by_id.get(doc.store_id)
        if not store:
            continue
        data = json.loads(read_raw_document_text(doc))
        if isinstance(data, list):
            postings = data
        elif isinstance(data, dict):
            res = data.get("result")
            if isinstance(res, dict):
                postings = res.get("postings") or []
            elif isinstance(res, list):
                postings = res
            else:
                postings = data.get("postings") or []
        else:
            postings = []

        if doc.doc_type == "fbo_postings":
            ftype = FulfillmentType.FBO
        elif doc.doc_type == "fbp_postings":
            ftype = FulfillmentType.FBP
        else:
            ftype = FulfillmentType.FBS
        for raw_posting in postings:
            if not isinstance(raw_posting, dict):
                continue
            posting_num = str(raw_posting.get("posting_number") or "").strip()
            if not posting_num:
                continue
            order = upsert_posting(db, store, raw_posting, ftype)
            touched_order_ids.add(order.id)
            postings_reparsed += 1
        db.commit()
        docs_processed += 1

    ordered_ids = sorted(touched_order_ids)
    for start in range(0, len(ordered_ids), 500):
        chunk_ids = ordered_ids[start : start + 500]
        orders = db.scalars(select(Order).where(Order.id.in_(chunk_ids))).all()
        for order in orders:
            compute_order_profit(db, order)
        db.commit()

    return {
        "docs_processed": docs_processed,
        "postings_reparsed": postings_reparsed,
        "orders_recomputed": len(touched_order_ids),
    }
