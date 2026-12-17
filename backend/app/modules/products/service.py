import json
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.decimal_utils import dec_str, q_money, to_decimal
from app.core.exceptions import AppError
from app.core.time_utils import business_today, utcnow
from app.modules.auth.deps import Actor
from app.modules.costs.models import SkuCostVersion
from app.modules.pricing.calculator import calculate_pricing, default_include_import_vat
from app.modules.pricing.models import PricingLogisticsTariff
from app.modules.pricing.schemas import PricingCalculateRequest
from app.modules.pricing.seed import ensure_default_pricing_tariffs
from app.modules.pricing.service import get_store_pricing_defaults
from app.modules.stores.models import Store
from app.platform.client import PlatformApiError
from app.platform.seller_api import LotmiSellerApi

from .models import StoreProduct
from .schemas import ProductActionItem, StoreProductItem


def _extract_sku(info: dict) -> str | None:
    if info.get("sku"):
        return str(info["sku"]).strip()
    for src in info.get("sources") or []:
        if isinstance(src, dict) and src.get("sku"):
            return str(src["sku"]).strip()
    for key in ("fbs_sku", "fbo_sku"):
        if info.get(key):
            return str(info[key]).strip()
    return None


def _extract_image(info: dict) -> str | None:
    img = info.get("primary_image")
    if isinstance(img, list):
        for item in img:
            if isinstance(item, str) and item.strip():
                return item.strip()
        return None
    if isinstance(img, str) and img.strip():
        return img.strip()
    imgs = info.get("images")
    if isinstance(imgs, list) and imgs and isinstance(imgs[0], str):
        return imgs[0].strip()
    return None


def _extract_stocks(info: dict) -> tuple[int, int]:
    stocks = info.get("stocks")
    if isinstance(stocks, dict):
        if isinstance(stocks.get("stocks"), list):
            present = sum(int(s.get("present") or 0) for s in stocks["stocks"] if isinstance(s, dict))
            reserved = sum(int(s.get("reserved") or 0) for s in stocks["stocks"] if isinstance(s, dict))
            return present, reserved
        return int(stocks.get("present") or 0), int(stocks.get("reserved") or 0)
    return 0, 0


def _resolve_status(info: dict, is_archived: bool, visible: bool, stock_present: int) -> str:
    if is_archived:
        return "archived"
    statuses = info.get("statuses") if isinstance(info.get("statuses"), dict) else {}
    raw_status = str(statuses.get("status") or "").strip().lower()
    status_name = str(statuses.get("status_name") or "").strip()
    status_desc = str(statuses.get("status_description") or "").strip()
    validation_status = str(statuses.get("validation_status") or "").strip().lower()
    moderate_status = str(statuses.get("moderate_status") or "").strip().lower()

    if (
        raw_status in {"failed", "validation_failed", "declined"}
        or validation_status == "fail"
        or moderate_status == "declined"
    ):
        return "error"

    if status_name == "Продаётся":
        return "selling"
    if status_name == "Не продаётся":
        if "Убран из продажи" in status_desc or not visible or raw_status == "disabled":
            return "disabled"
        if stock_present <= 0 or raw_status in {"new", "variant_wait", "ready_to_sell"} or moderate_status in {
            "in_progress",
            "awaiting",
        }:
            return "ready"
        return "disabled"

    if not visible:
        return "disabled"
    if stock_present > 0 or raw_status in {"price_sent", "processed", "on_sale"}:
        return "selling"
    return "ready"


async def sync_store_products(
    db: Session,
    store: Store,
    *,
    actor: Actor | None = None,
    api: LotmiSellerApi | None = None,
) -> dict:
    """Pull product catalog, prices, price indexes, and active actions from Ozon Seller API."""
    client = api or LotmiSellerApi(store)
    own_client = api is None
    try:
        id_rows = await client.list_product_ids("ALL")
        product_ids = [int(r["product_id"]) for r in id_rows if r.get("product_id")]
        archived_map = {int(r["product_id"]): bool(r.get("archived")) for r in id_rows if r.get("product_id")}

        info_rows = await client.get_product_info_list(product_ids) if product_ids else []
        info_map = {int(r["id"]): r for r in info_rows if r.get("id")}
        for r in info_rows:
            if r.get("product_id"):
                info_map[int(r["product_id"])] = r

        price_rows = await client.list_product_prices("ALL")
        price_map = {int(r["product_id"]): r for r in price_rows if r.get("product_id")}

        actions_by_pid: dict[int, list[dict]] = {}
        actions_checked = 0
        try:
            actions = await client.list_actions()
            for act in actions:
                act_id = act.get("id")
                if not act_id:
                    continue
                if act.get("participating_products_count") == 0:
                    continue
                actions_checked += 1
                act_title = str(act.get("title") or f"活动 #{act_id}")
                try:
                    act_prods = await client.list_action_products(int(act_id))
                except PlatformApiError:
                    continue
                for ap in act_prods:
                    pid = ap.get("id") or ap.get("product_id")
                    if not pid:
                        continue
                    act_price = to_decimal(ap.get("action_price"))
                    base_p = to_decimal(ap.get("price"))
                    disc = None
                    if act_price is not None and base_p is not None and base_p > 0:
                        disc = q_money((Decimal("1") - act_price / base_p) * Decimal("100"))
                    actions_by_pid.setdefault(int(pid), []).append(
                        {
                            "action_id": int(act_id),
                            "title": act_title,
                            "action_price": dec_str(act_price),
                            "discount_pct": dec_str(disc),
                        }
                    )
        except PlatformApiError:
            # Gracefully continue if token lacks promo permissions
            pass
    finally:
        if own_client:
            await client.client.aclose()

    now = utcnow()
    existing_rows = db.scalars(select(StoreProduct).where(StoreProduct.store_id == store.id)).all()
    existing_map = {row.product_id: row for row in existing_rows}

    all_pids = sorted(set(product_ids) | set(price_map.keys()))
    synced_count = 0
    for pid in all_pids:
        id_meta = next((r for r in id_rows if int(r.get("product_id") or 0) == pid), {})
        info = info_map.get(pid, {})
        pinfo = price_map.get(pid, {})
        price_obj = pinfo.get("price") if isinstance(pinfo.get("price"), dict) else {}
        indexes_obj = pinfo.get("price_indexes") if isinstance(pinfo.get("price_indexes"), dict) else {}
        comm_obj = pinfo.get("commissions") if isinstance(pinfo.get("commissions"), dict) else {}

        offer_id = str(
            info.get("offer_id") or pinfo.get("offer_id") or id_meta.get("offer_id") or pid
        ).strip()
        sku = _extract_sku(info)
        name = str(info.get("name") or offer_id).strip()[:255]
        primary_image = _extract_image(info)
        is_archived = archived_map.get(pid, bool(info.get("is_archived")))
        visible = bool(info.get("visible", True))
        stock_present, stock_reserved = _extract_stocks(info)
        status = _resolve_status(info, is_archived, visible, stock_present)

        currency_code = str(price_obj.get("currency_code") or store.contract_currency or "CNY").upper()
        price_val = to_decimal(price_obj.get("price"))
        old_price_val = to_decimal(price_obj.get("old_price"))
        min_price_val = to_decimal(price_obj.get("min_price"))
        mkt_price_val = to_decimal(
            price_obj.get("marketing_seller_price") or price_obj.get("marketing_price")
        )
        idx_color = str(indexes_obj.get("color_index") or "WITHOUT_INDEX").upper()
        idx_val = None
        for idx_key in ("ozon_index_data", "external_index_data", "self_marketplaces_index_data"):
            sub = indexes_obj.get(idx_key)
            if isinstance(sub, dict) and sub.get("price_index_value") is not None:
                idx_val = to_decimal(sub.get("price_index_value"))
                if idx_val is not None:
                    break

        comm_pct = None
        for ckey in ("sales_percent_rfbs", "sales_percent_fbs", "sales_percent_fbo", "sales_percent_fbp"):
            if comm_obj.get(ckey) is not None:
                cand = to_decimal(comm_obj.get(ckey))
                if cand is not None and cand >= 0:
                    comm_pct = cand
                    break

        vol_weight = to_decimal(pinfo.get("volume_weight"))
        acquiring_amt = to_decimal(pinfo.get("acquiring"))
        auto_action_enabled = bool(price_obj.get("auto_action_enabled", False))

        pid_actions = actions_by_pid.get(pid, [])
        row = existing_map.get(pid)
        if not row:
            row = StoreProduct(store_id=store.id, product_id=pid, offer_id=offer_id)
            db.add(row)

        row.sku = sku
        row.offer_id = offer_id
        row.name = name
        row.primary_image = primary_image
        row.currency_code = currency_code
        row.price = price_val
        row.old_price = old_price_val
        row.min_price = min_price_val
        row.marketing_seller_price = mkt_price_val
        row.price_index_color = idx_color
        row.price_index_value = idx_val
        row.auto_action_enabled = auto_action_enabled
        row.commission_pct = comm_pct
        row.acquiring_amt = acquiring_amt
        row.volume_weight_kg = vol_weight
        row.stock_present = stock_present
        row.stock_reserved = stock_reserved
        row.status = status
        row.visible = visible
        row.is_archived = is_archived
        row.in_actions_count = len(pid_actions)
        row.actions_json = json.dumps(pid_actions, ensure_ascii=False)
        row.raw_payload_json = json.dumps({"info": info, "price": pinfo}, ensure_ascii=False)
        row.synced_at = now
        synced_count += 1

    db.flush()
    record_audit(
        db,
        actor=actor,
        action="products.sync",
        resource_type="store",
        resource_id=store.id,
        detail={"synced_count": synced_count, "actions_checked": actions_checked},
    )
    db.commit()
    return {
        "store_id": store.id,
        "synced_count": synced_count,
        "actions_checked": actions_checked,
        "synced_at": now,
    }


def _load_cost_maps(db: Session, store_ids: list[str], target_date: date):
    rows = db.scalars(
        select(SkuCostVersion)
        .where(
            SkuCostVersion.store_id.in_(store_ids),
            SkuCostVersion.is_active.is_(True),
            SkuCostVersion.effective_from <= target_date,
        )
        .order_by(SkuCostVersion.effective_from.desc(), SkuCostVersion.created_at.desc())
    ).all()
    by_sku: dict[tuple[str, str], Decimal] = {}
    by_offer: dict[tuple[str, str], Decimal] = {}
    for r in rows:
        if (r.store_id, r.sku) not in by_sku:
            by_sku[(r.store_id, r.sku)] = Decimal(r.unit_cost_cny)
        if r.offer_id and (r.store_id, r.offer_id) not in by_offer:
            by_offer[(r.store_id, r.offer_id)] = Decimal(r.unit_cost_cny)
    return by_sku, by_offer


def _resolve_effective_vat(
    *,
    include_import_vat: bool | None,
    store_tz: str | None,
    override_pct: Decimal | None,
) -> tuple[bool, Decimal]:
    if override_pct is not None:
        pct = Decimal(override_pct)
        return pct > 0, pct
    use_vat = include_import_vat if include_import_vat is not None else default_include_import_vat(
        business_today(store_tz)
    )
    return use_vat, (Decimal("22") if use_vat else Decimal("0"))


def _evaluate_product_economics(
    product: StoreProduct,
    *,
    unit_cost_cny: Decimal | None,
    defaults,
    tariffs: list[PricingLogisticsTariff],
    include_import_vat: bool | None = None,
    store_tz: str | None = None,
    override_price: Decimal | None = None,
) -> dict:
    eff_price = override_price if override_price is not None else (product.marketing_seller_price or product.price)
    ex_rate = to_decimal(defaults.exchange_rate) if defaults.exchange_rate else None
    missing_cost = unit_cost_cny is None
    missing_rate = ex_rate is None or ex_rate <= 0
    weight_est = not (product.volume_weight_kg is not None and Decimal(product.volume_weight_kg) > 0)
    weight_kg = Decimal(product.volume_weight_kg) if not weight_est else Decimal("0.5")
    use_vat, vat_pct = _resolve_effective_vat(
        include_import_vat=include_import_vat,
        store_tz=store_tz,
        override_pct=product.import_vat_pct_override,
    )

    if eff_price is None or eff_price <= 0 or missing_cost or missing_rate:
        return {
            "effective_price": dec_str(eff_price),
            "break_even_price": None,
            "estimated_net_profit_cny": None,
            "estimated_margin_pct": None,
            "weight_is_estimated": weight_est,
            "include_import_vat": use_vat,
            "effective_import_vat_pct": f"{vat_pct:.2f}".rstrip("0").rstrip(".") or "0",
            "missing_cost": missing_cost,
            "missing_rate": missing_rate,
            "is_loss": False,
        }

    curr = "CNY" if product.currency_code.upper() == "CNY" else "RUB"
    comm_pct = Decimal(product.commission_pct) if product.commission_pct is not None else Decimal(defaults.commission_pct)
    req = PricingCalculateRequest(
        store_id=product.store_id,
        sku=product.sku,
        input_mode="forward",
        price_currency=curr,
        selling_price=eff_price,
        purchase_cost_cny=unit_cost_cny,
        sticker_fee_cny=Decimal("0"),
        exchange_rate=ex_rate,
        actual_weight_kg=weight_kg,
        commission_pct=comm_pct,
        return_rate_pct=Decimal("0"),
        acquiring_pct=Decimal(defaults.acquiring_pct),
        electronic_service_pct=Decimal(defaults.electronic_service_pct),
        electronic_service_min_rub=Decimal(defaults.electronic_service_min_rub),
        electronic_service_max_rub=Decimal(defaults.electronic_service_max_rub),
        contract_conclusion_pct=Decimal(defaults.contract_conclusion_pct),
        withdrawal_pct=Decimal(defaults.withdrawal_pct),
        ad_pct=Decimal("0"),
        promo_discount_pct=Decimal("0"),
        include_import_vat=use_vat,
        import_vat_pct=vat_pct,
    )
    try:
        res = calculate_pricing(tariffs, req)
    except AppError:
        return {
            "effective_price": dec_str(eff_price),
            "break_even_price": None,
            "estimated_net_profit_cny": None,
            "estimated_margin_pct": None,
            "weight_is_estimated": weight_est,
            "include_import_vat": use_vat,
            "effective_import_vat_pct": f"{vat_pct:.2f}".rstrip("0").rstrip(".") or "0",
            "missing_cost": missing_cost,
            "missing_rate": missing_rate,
            "is_loss": False,
        }

    be_price = res["break_even_price_cny"] if curr == "CNY" else res["break_even_price_rub"]
    net_cny = Decimal(res["net_profit_cny"])
    return {
        "effective_price": dec_str(eff_price),
        "break_even_price": be_price,
        "estimated_net_profit_cny": res["net_profit_cny"],
        "estimated_margin_pct": res["net_margin_pct"],
        "weight_is_estimated": weight_est,
        "include_import_vat": use_vat,
        "effective_import_vat_pct": f"{vat_pct:.2f}".rstrip("0").rstrip(".") or "0",
        "missing_cost": False,
        "missing_rate": False,
        "is_loss": net_cny < 0,
    }


def _extract_price_index_detail(
    raw_payload_json: str,
    idx_val: Decimal | None,
) -> tuple[str | None, str | None, str | None, str | None]:
    """Extract reference min price and % diff from stored Ozon price_indexes payload."""
    diff_pct: str | None = None
    if idx_val is not None and idx_val > 0:
        pct = ((Decimal(idx_val) - Decimal("1")) * Decimal("100")).quantize(
            Decimal("0.1"), rounding=ROUND_HALF_UP
        )
        diff_pct = f"{pct:.1f}"

    ref_price: str | None = None
    ref_curr: str | None = None
    ref_rub: str | None = None
    try:
        payload = json.loads(raw_payload_json or "{}")
    except Exception:
        return ref_price, ref_curr, ref_rub, diff_pct

    price_wrap = payload.get("price") if isinstance(payload, dict) else None
    indexes_obj = price_wrap.get("price_indexes") if isinstance(price_wrap, dict) else None
    if not isinstance(indexes_obj, dict):
        return ref_price, ref_curr, ref_rub, diff_pct

    for idx_key in ("ozon_index_data", "external_index_data", "self_marketplaces_index_data"):
        sub = indexes_obj.get(idx_key)
        if not isinstance(sub, dict):
            continue
        sub_val = to_decimal(sub.get("price_index_value"))
        if sub_val is None or sub_val <= 0:
            continue
        seller_min = to_decimal(sub.get("min_price_in_seller"))
        seller_curr = str(sub.get("min_price_in_seller_currency") or "").strip().upper()
        rub_min = to_decimal(sub.get("min_price"))
        rub_curr = str(sub.get("min_price_currency") or "").strip().upper()
        if seller_min is not None and seller_min > 0:
            ref_price = dec_str(seller_min)
            ref_curr = seller_curr or None
        if rub_min is not None and rub_min > 0 and (rub_curr == "RUB" or not ref_price):
            ref_rub = dec_str(rub_min)
        if ref_price or ref_rub:
            break

    return ref_price, ref_curr, ref_rub, diff_pct


def build_enriched_products(
    db: Session,
    rows: list[StoreProduct],
    *,
    include_import_vat: bool | None = None,
) -> list[StoreProductItem]:
    if not rows:
        return []
    ensure_default_pricing_tariffs(db)
    tariffs = db.scalars(select(PricingLogisticsTariff).where(PricingLogisticsTariff.is_active.is_(True))).all()
    store_ids = sorted({r.store_id for r in rows})
    stores = {s.id: s for s in db.scalars(select(Store).where(Store.id.in_(store_ids))).all()}
    defaults_map = {sid: get_store_pricing_defaults(db, sid) for sid in store_ids}
    today = business_today()
    cost_by_sku, cost_by_offer = _load_cost_maps(db, store_ids, today)

    items: list[StoreProductItem] = []
    for p in rows:
        store_obj = stores.get(p.store_id)
        cost_val = (
            cost_by_sku.get((p.store_id, p.sku)) if p.sku else None
        ) or cost_by_offer.get((p.store_id, p.offer_id))
        econ = _evaluate_product_economics(
            p,
            unit_cost_cny=cost_val,
            defaults=defaults_map[p.store_id],
            tariffs=tariffs,
            include_import_vat=include_import_vat,
            store_tz=store_obj.timezone if store_obj else None,
        )
        be_dec = to_decimal(econ["break_even_price"])

        raw_actions: list[dict] = []
        try:
            raw_actions = json.loads(p.actions_json or "[]")
        except Exception:
            raw_actions = []

        parsed_actions: list[ProductActionItem] = []
        promo_risk = False
        for act in raw_actions:
            act_price = to_decimal(act.get("action_price"))
            below_floor = bool(be_dec is not None and act_price is not None and act_price < be_dec)
            if below_floor:
                promo_risk = True
            parsed_actions.append(
                ProductActionItem(
                    action_id=int(act.get("action_id") or 0),
                    title=str(act.get("title") or ""),
                    action_price=act.get("action_price"),
                    discount_pct=act.get("discount_pct"),
                    is_below_floor=below_floor,
                )
            )

        ref_price, ref_curr, ref_rub, diff_pct = _extract_price_index_detail(
            p.raw_payload_json, p.price_index_value
        )
        items.append(
            StoreProductItem(
                id=p.id,
                store_id=p.store_id,
                store_name=store_obj.name if store_obj else p.store_id,
                product_id=p.product_id,
                sku=p.sku,
                offer_id=p.offer_id,
                name=p.name,
                primary_image=p.primary_image,
                currency_code=p.currency_code,
                price=dec_str(p.price),
                old_price=dec_str(p.old_price),
                min_price=dec_str(p.min_price),
                marketing_seller_price=dec_str(p.marketing_seller_price),
                price_index_color=p.price_index_color,
                price_index_value=(
                    f"{Decimal(p.price_index_value):.2f}" if p.price_index_value is not None else None
                ),
                price_index_ref_price=ref_price,
                price_index_ref_currency=ref_curr,
                price_index_ref_rub=ref_rub,
                price_index_diff_pct=diff_pct,
                auto_action_enabled=p.auto_action_enabled,
                commission_pct=(
                    f"{Decimal(p.commission_pct):.2f}".rstrip("0").rstrip(".")
                    if p.commission_pct is not None
                    else None
                ),
                volume_weight_kg=(
                    f"{Decimal(p.volume_weight_kg):.3f}".rstrip("0").rstrip(".")
                    if p.volume_weight_kg is not None
                    else None
                ),
                stock_present=p.stock_present,
                stock_reserved=p.stock_reserved,
                status=p.status,
                visible=p.visible,
                is_archived=p.is_archived,
                in_actions_count=p.in_actions_count,
                actions=parsed_actions,
                synced_at=p.synced_at,
                unit_cost_cny=dec_str(cost_val),
                effective_price=econ["effective_price"],
                break_even_price=econ["break_even_price"],
                estimated_net_profit_cny=econ["estimated_net_profit_cny"],
                estimated_margin_pct=econ["estimated_margin_pct"],
                weight_is_estimated=econ["weight_is_estimated"],
                include_import_vat=econ["include_import_vat"],
                effective_import_vat_pct=econ["effective_import_vat_pct"],
                import_vat_pct_override=(
                    f"{Decimal(p.import_vat_pct_override):.2f}".rstrip("0").rstrip(".")
                    if p.import_vat_pct_override is not None
                    else None
                ),
                missing_cost=econ["missing_cost"],
                missing_rate=econ["missing_rate"],
                is_loss=econ["is_loss"],
                is_promo_risk=promo_risk,
            )
        )
    return items
