from datetime import timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.time_utils import business_today
from app.main import create_app
from app.modules.auth.models import AuditLog
from app.modules.orders.models import FulfillmentType, Order, OrderItem
from app.modules.orders.profit_engine import compute_order_profit


@pytest.fixture()
def client_and_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    app = create_app()

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client, TestingSessionLocal


def _setup_admin(client: TestClient) -> dict[str, str]:
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "管理员", "password": ""},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_pricing_tariffs_seed_crud_and_audit(client_and_db):
    client, SessionMaker = client_and_db
    headers = _setup_admin(client)

    tariffs = client.get("/api/pricing/tariffs", headers=headers).json()
    assert len(tariffs) == 6
    assert any(t["code"] == "gls-extra-small" for t in tariffs)

    # Create custom tariff
    create_res = client.post(
        "/api/pricing/tariffs",
        headers=headers,
        json={
            "provider_name": "自定义专线",
            "transport_type": "Standard",
            "tier_key": "Custom",
            "tier_label": "Custom 自定义渠道",
            "name": "陆空测试专线",
            "delivery_days": "8-12天",
            "base_fee_cny": "15",
            "per_gram_fee_cny": "0.032",
            "min_weight_kg": "0.1",
            "max_weight_kg": "20",
            "min_goods_value_rub": "1",
            "max_goods_value_rub": "100000",
            "is_active": True,
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    assert created["code"].startswith("custom-")

    # Update custom tariff
    upd_res = client.put(
        f"/api/pricing/tariffs/{created['id']}",
        headers=headers,
        json={"delivery_days": "7-10天", "is_active": False},
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["delivery_days"] == "7-10天"
    assert upd_res.json()["is_active"] is False

    # Delete a default tariff, then restore via reset-defaults
    es_tariff = next(t for t in tariffs if t["code"] == "gls-extra-small")
    del_es = client.delete(f"/api/pricing/tariffs/{es_tariff['id']}", headers=headers)
    assert del_es.status_code == 200

    del_custom = client.delete(f"/api/pricing/tariffs/{created['id']}", headers=headers)
    assert del_custom.status_code == 200

    restored = client.post("/api/pricing/tariffs/reset-defaults", headers=headers)
    assert restored.status_code == 200
    assert restored.json()["restored_count"] == 1

    with SessionMaker() as db:
        actions = set(db.scalars(select(AuditLog.action)).all())
        assert {"tariff.create", "tariff.update", "tariff.delete", "tariff.reset_defaults"}.issubset(actions)


def test_pricing_forward_volumetric_hongkong_and_reverse_solve(client_and_db):
    client, _ = client_and_db
    headers = _setup_admin(client)

    client.get("/api/pricing/tariffs", headers=headers).json()

    # 1. GLS 4 official examples + 22% VAT + cliff tip
    ex_small = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "forward",
            "price_currency": "CNY",
            "selling_price": "80",
            "purchase_cost_cny": "20",
            "sticker_fee_cny": "0",
            "exchange_rate": "12.5",
            "actual_weight_kg": "0.1",
            "include_import_vat": True,
        },
    )
    assert ex_small.status_code == 200
    assert ex_small.json()["selected_tariff"]["code"] == "gls-extra-small"
    assert ex_small.json()["shipping_cny"] == "5.37"
    assert Decimal(ex_small.json()["vat_cny"]) == Decimal("14.43")

    small_res = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "forward",
            "price_currency": "CNY",
            "selling_price": "200",
            "purchase_cost_cny": "30",
            "sticker_fee_cny": "0",
            "exchange_rate": "12.5",
            "actual_weight_kg": "0.3",
            "commission_pct": "12",
            "ad_pct": "8",
            "include_import_vat": False,
        },
    )
    assert small_res.status_code == 200
    small = small_res.json()
    assert small["selected_tariff"]["code"] == "gls-small"
    assert small["shipping_cny"] == "22.74"
    assert small["vat_cny"] == "0.00"
    assert small["warnings"] == []
    assert small["weight_basis"] == "actual"

    # Price cliff tip: 300g at ¥150 vs ¥135 Extra Small
    cliff_res = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "forward",
            "price_currency": "CNY",
            "selling_price": "150",
            "purchase_cost_cny": "30",
            "exchange_rate": "12.5",
            "actual_weight_kg": "0.3",
            "commission_pct": "12",
            "ad_pct": "8",
            "include_import_vat": True,
        },
    )
    assert cliff_res.status_code == 200
    assert len(cliff_res.json()["cliff_tips"]) == 1

    # 2. Big tier volumetric weight trigger (100x60x6 / 12000 = 3 kg)
    big_res = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "forward",
            "price_currency": "CNY",
            "selling_price": "435",
            "purchase_cost_cny": "90",
            "sticker_fee_cny": "0",
            "exchange_rate": "12.5",
            "actual_weight_kg": "2.2",
            "length_cm": "100",
            "width_cm": "60",
            "height_cm": "6",
        },
    )
    assert big_res.status_code == 200
    big = big_res.json()
    assert big["selected_tariff"]["code"] == "gls-big"
    assert big["weight_basis"] == "volumetric"
    assert big["volumetric_weight_kg"] == "3"
    assert big["shipping_cny"] == "84.02"

    # 3. Custom volumetric-threshold + 100g rounding rule
    custom_vol = client.post(
        "/api/pricing/tariffs",
        headers=headers,
        json={
            "provider_name": "测试专线",
            "transport_type": "Express",
            "tier_key": "Custom",
            "tier_label": "Custom 自定义专线",
            "name": "免抛阈值测试空运",
            "delivery_days": "7-12天",
            "base_fee_cny": "19",
            "per_gram_fee_cny": "0.096",
            "min_weight_kg": "0.001",
            "max_weight_kg": "25",
            "min_goods_value_rub": "1",
            "max_goods_value_rub": "500000",
            "max_side_sum_cm": "310",
            "max_longest_side_cm": "150",
            "max_volume_weight_kg": "25",
            "volume_divisor": "6000",
            "volume_threshold_side_sum_cm": "60",
            "weight_rounding_grams": 100,
            "is_active": True,
        },
    ).json()

    hk_exempt = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "forward",
            "price_currency": "RUB",
            "selling_price": "4000",
            "purchase_cost_cny": "80",
            "exchange_rate": "12.5",
            "actual_weight_kg": "1.24",
            "length_cm": "25",
            "width_cm": "20",
            "height_cm": "15",
            "tariff_id": custom_vol["id"],
        },
    )
    assert hk_exempt.status_code == 200
    assert hk_exempt.json()["weight_basis"] == "actual"
    assert hk_exempt.json()["chargeable_weight_kg"] == "1.3"

    # 4. Exceeding side sum 60 cm activates /6000 volumetric + 100g rounding
    hk_vol = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "forward",
            "price_currency": "RUB",
            "selling_price": "4000",
            "purchase_cost_cny": "80",
            "exchange_rate": "12.5",
            "actual_weight_kg": "1.0",
            "length_cm": "35",
            "width_cm": "25",
            "height_cm": "15",
            "tariff_id": custom_vol["id"],
        },
    )
    assert hk_vol.status_code == 200
    # 35*25*15 / 6000 = 2.1875 kg -> rounded to 100g ceiling = 2.2 kg
    assert hk_vol.json()["weight_basis"] == "volumetric"
    assert hk_vol.json()["chargeable_weight_kg"] == "2.2"
    assert client.delete(f"/api/pricing/tariffs/{custom_vol['id']}", headers=headers).status_code == 200

    # 5. Reverse solve for 18% net margin
    rev_res = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "reverse",
            "target_net_margin_pct": "18",
            "purchase_cost_cny": "85",
            "sticker_fee_cny": "2",
            "exchange_rate": "12.5",
            "actual_weight_kg": "0.6",
            "commission_pct": "14",
            "acquiring_pct": "1.5",
            "electronic_service_pct": "2",
            "electronic_service_min_rub": "15",
            "electronic_service_max_rub": "200",
            "contract_conclusion_pct": "0.33",
            "withdrawal_pct": "1.2",
            "ad_pct": "5",
            "promo_discount_pct": "35",
        },
    )
    assert rev_res.status_code == 200
    rev = rev_res.json()
    assert Decimal(rev["net_margin_pct"]) >= Decimal("18.00")
    assert Decimal(rev["net_margin_pct"]) <= Decimal("18.20")
    assert rev["promo_analysis"]["is_below_floor"] is True

    # 6. Unreachable target margin (85% when fixed % fees exceed remaining room)
    bad_rev = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "reverse",
            "target_net_margin_pct": "85",
            "purchase_cost_cny": "50",
            "exchange_rate": "12.5",
            "actual_weight_kg": "0.3",
            "commission_pct": "18",
            "ad_pct": "10",
        },
    )
    assert bad_rev.status_code == 422


def test_pricing_store_sku_benchmark_scenarios_and_permissions(client_and_db):
    client, SessionMaker = client_and_db
    headers = _setup_admin(client)

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "定价测试店", "client_id": "88001", "api_key": "k-88001"},
    ).json()["id"]

    other_store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "隔离店铺", "client_id": "88002", "api_key": "k-88002"},
    ).json()["id"]

    today = business_today("Europe/Moscow")
    # Seed exchange rate, SKU cost, store fee rule, and a recent delivered order
    rate_date_str = (today - timedelta(days=30)).isoformat()
    r1 = client.post(
        "/api/exchange-rates",
        headers=headers,
        json={"rate_date": rate_date_str, "currency": "CNY", "purpose": "GOODS", "rate_to_rub": "12.5"},
    )
    assert r1.status_code == 201
    r2 = client.post(
        "/api/exchange-rates",
        headers=headers,
        json={"rate_date": rate_date_str, "currency": "CNY", "purpose": "SERVICES", "rate_to_rub": "12.5"},
    )
    assert r2.status_code == 201
    c1 = client.post(
        "/api/costs/versions",
        headers=headers,
        json={
            "store_id": store_id,
            "sku": "SKU-BENCH-1",
            "product_name": "测试无线耳机",
            "effective_from": (today - timedelta(days=20)).isoformat(),
            "unit_cost_cny": "60.00",
        },
    )
    assert c1.status_code == 201
    f1 = client.post(
        "/api/fee-rules",
        headers=headers,
        json={
            "store_id": store_id,
            "name": "店铺专属佣金",
            "fee_type": "commission",
            "calc_mode": "percent",
            "rate_value": "16.5",
            "effective_from": (today - timedelta(days=30)).isoformat(),
        },
    )
    assert f1.status_code == 201

    with SessionMaker() as db:
        o = Order(
            store_id=store_id,
            posting_number="88001-0001-1",
            fulfillment_type=FulfillmentType.rFBS,
            platform_status="delivered",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_date=today - timedelta(days=3),
            shipped_date=today - timedelta(days=2),
            delivered_date=today - timedelta(days=1),
            gross_sales_original=Decimal("3000.00"),
        )
        o.items.append(
            OrderItem(
                sku="SKU-BENCH-1",
                product_name="测试无线耳机",
                quantity=1,
                unit_price_original=Decimal("3000.00"),
                line_total_original=Decimal("3000.00"),
                commission_percent=Decimal("16.50"),
            )
        )
        db.add(o)
        db.flush()
        compute_order_profit(db, o)
        db.commit()

    # Check store defaults
    defaults = client.get(f"/api/pricing/defaults?store_id={store_id}", headers=headers).json()
    assert defaults["exchange_rate"] == "12.5"
    assert defaults["commission_pct"] == "16.5"

    # Check SKU list & benchmark
    skus = client.get(f"/api/pricing/skus?store_id={store_id}", headers=headers).json()
    assert any(s["sku"] == "SKU-BENCH-1" for s in skus)

    bench = client.get(
        f"/api/pricing/sku-context?store_id={store_id}&sku=SKU-BENCH-1", headers=headers
    ).json()
    assert bench["order_count"] == 1
    assert bench["accounted_order_count"] == 1
    assert bench["actual_margin_pct"] is not None
    assert bench["avg_selling_price_rub"] == "3000.00"
    assert bench["latest_cost_cny"] == "60.00"

    # Non-RUB (CNY) original order currency must convert avg_selling_price_rub via goods_rate_to_rub
    c2 = client.post(
        "/api/costs/versions",
        headers=headers,
        json={
            "store_id": store_id,
            "sku": "SKU-CNY-1",
            "product_name": "CNY原币测试品",
            "effective_from": (today - timedelta(days=20)).isoformat(),
            "unit_cost_cny": "50.00",
        },
    )
    assert c2.status_code == 201
    with SessionMaker() as db:
        o_cny = Order(
            store_id=store_id,
            posting_number="88001-0002-1",
            fulfillment_type=FulfillmentType.rFBS,
            platform_status="delivered",
            original_currency="CNY",
            contract_currency="CNY",
            ordered_date=today - timedelta(days=2),
            shipped_date=today - timedelta(days=1),
            delivered_date=today,
            gross_sales_original=Decimal("150.00"),
        )
        o_cny.items.append(
            OrderItem(
                sku="SKU-CNY-1",
                product_name="CNY原币测试品",
                quantity=1,
                unit_price_original=Decimal("150.00"),
                line_total_original=Decimal("150.00"),
            )
        )
        db.add(o_cny)
        db.flush()
        compute_order_profit(db, o_cny)
        db.commit()

    cny_bench = client.get(
        f"/api/pricing/sku-context?store_id={store_id}&sku=SKU-CNY-1", headers=headers
    ).json()
    assert cny_bench["avg_selling_price_rub"] == "1875.00"
    assert cny_bench["avg_selling_price_cny"] == "150.00"

    # Non-ordered SKU must return null for actual_margin_pct (never fake 0)
    empty_bench = client.get(
        f"/api/pricing/sku-context?store_id={store_id}&sku=SKU-NO-ORDERS", headers=headers
    ).json()
    assert empty_bench["order_count"] == 0
    assert empty_bench["actual_margin_pct"] is None
    assert empty_bench["avg_selling_price_rub"] is None

    # Calculate with SKU benchmark + save scenario
    calc_payload = {
        "store_id": store_id,
        "sku": "SKU-BENCH-1",
        "input_mode": "forward",
        "price_currency": "RUB",
        "selling_price": "3200",
        "purchase_cost_cny": "60",
        "exchange_rate": "12.5",
        "actual_weight_kg": "0.35",
        "commission_pct": "16.5",
    }
    calc_res = client.post("/api/pricing/calculate", headers=headers, json=calc_payload).json()
    assert calc_res["sku_benchmark"] is not None
    assert calc_res["margin_delta_pct"] is not None

    sc_res = client.post(
        "/api/pricing/scenarios",
        headers=headers,
        json={
            "store_id": store_id,
            "sku": "SKU-BENCH-1",
            "product_name": "测试无线耳机常规价",
            "note": "对比实测",
            "calculation": calc_payload,
        },
    )
    assert sc_res.status_code == 201
    sc_id = sc_res.json()["id"]

    list_res = client.get(f"/api/pricing/scenarios?store_id={store_id}", headers=headers).json()
    assert list_res["total"] == 1
    assert list_res["items"][0]["id"] == sc_id

    # Create a finance user & scoped operator to check permissions
    client.post(
        "/api/users",
        headers=headers,
        json={"username": "fin1", "display_name": "财务", "password": "", "role": "finance"},
    )
    fin_token = client.post("/api/auth/login", json={"username": "fin1", "password": ""}).json()[
        "access_token"
    ]
    fin_headers = {"Authorization": f"Bearer {fin_token}"}
    assert client.get("/api/pricing/tariffs", headers=fin_headers).status_code == 200
    assert client.post(
        "/api/pricing/scenarios",
        headers=fin_headers,
        json={"store_id": store_id, "product_name": "禁止写入", "calculation": calc_payload},
    ).status_code == 403

    client.post(
        "/api/users",
        headers=headers,
        json={
            "username": "op1",
            "display_name": "运营",
            "password": "",
            "role": "operator",
            "store_ids": [store_id],
        },
    )
    op_token = client.post("/api/auth/login", json={"username": "op1", "password": ""}).json()[
        "access_token"
    ]
    op_headers = {"Authorization": f"Bearer {op_token}"}
    assert client.get(f"/api/pricing/defaults?store_id={other_store_id}", headers=op_headers).status_code == 403
    assert client.post("/api/pricing/tariffs/reset-defaults", headers=op_headers).status_code == 403

    # Cross-provider Auto should pick cheaper custom provider when active, and respect explicit provider_name
    guoo_res = client.post(
        "/api/pricing/tariffs",
        headers=headers,
        json={
            "provider_name": "GUOO",
            "transport_type": "Standard",
            "tier_key": "Small",
            "tier_label": "Small 轻小件",
            "name": "GUOO 陆空标准",
            "delivery_days": "10-15天",
            "base_fee_cny": "12",
            "per_gram_fee_cny": "0.025",
            "min_weight_kg": "0.001",
            "max_weight_kg": "2",
            "min_goods_value_rub": "1501",
            "max_goods_value_rub": "7000",
            "is_active": True,
        },
    )
    assert guoo_res.status_code == 201
    guoo_id = guoo_res.json()["id"]

    auto_cross = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "forward",
            "price_currency": "RUB",
            "selling_price": "3200",
            "purchase_cost_cny": "65",
            "exchange_rate": "12.5",
            "actual_weight_kg": "0.45",
            "length_cm": "20",
            "width_cm": "15",
            "height_cm": "10",
            "provider_name": "Auto",
        },
    )
    assert auto_cross.status_code == 200
    assert auto_cross.json()["selected_tariff"]["provider_name"] == "GUOO"

    cel_only = client.post(
        "/api/pricing/calculate",
        headers=headers,
        json={
            "input_mode": "forward",
            "price_currency": "RUB",
            "selling_price": "3200",
            "purchase_cost_cny": "65",
            "exchange_rate": "12.5",
            "actual_weight_kg": "0.45",
            "length_cm": "20",
            "width_cm": "15",
            "height_cm": "10",
            "provider_name": "GLS (原 OGL)",
        },
    )
    assert cel_only.status_code == 200
    assert cel_only.json()["selected_tariff"]["provider_name"] == "GLS (原 OGL)"

    assert client.delete(f"/api/pricing/tariffs/{guoo_id}", headers=headers).status_code == 200

    # Delete scenario as admin
    assert client.delete(f"/api/pricing/scenarios/{sc_id}", headers=headers).status_code == 200


def test_in_transit_order_estimates_logistics_from_pricing_scenario(client_and_db):
    client, SessionMaker = client_and_db
    headers = _setup_admin(client)

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "在途物流预估店", "client_id": "88009", "api_key": "k-88009"},
    ).json()["id"]

    today = business_today("Europe/Moscow")
    rate_date_str = (today - timedelta(days=10)).isoformat()
    client.post(
        "/api/exchange-rates",
        headers=headers,
        json={"rate_date": rate_date_str, "currency": "CNY", "purpose": "GOODS", "rate_to_rub": "12.5"},
    )
    client.post(
        "/api/exchange-rates",
        headers=headers,
        json={"rate_date": rate_date_str, "currency": "CNY", "purpose": "SERVICES", "rate_to_rub": "12.5"},
    )
    client.post(
        "/api/costs/versions",
        headers=headers,
        json={
            "store_id": store_id,
            "sku": "SKU-LOG-1",
            "product_name": "测试物流预估商品",
            "effective_from": (today - timedelta(days=10)).isoformat(),
            "unit_cost_cny": "42.00",
        },
    )

    with SessionMaker() as db:
        o = Order(
            store_id=store_id,
            posting_number="88009-0001-1",
            fulfillment_type=FulfillmentType.rFBS,
            platform_status="delivering",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_date=today - timedelta(days=2),
            shipped_date=today - timedelta(days=1),
            gross_sales_original=Decimal("3200.00"),
        )
        o.items.append(
            OrderItem(
                sku="SKU-LOG-1",
                product_name="测试物流预估商品",
                quantity=1,
                unit_price_original=Decimal("3200.00"),
                line_total_original=Decimal("3200.00"),
            )
        )
        db.add(o)
        db.flush()
        compute_order_profit(db, o)
        db.commit()
        order_id = o.id

    # Before saving a PricingScenario: logistics line is transparently marked missing
    detail_before = client.get(f"/api/orders/{order_id}", headers=headers).json()
    log_before = next(b for b in detail_before["breakdown"] if b["category"] == "logistics")
    assert log_before["source"] == "missing"
    assert log_before["amount_original"] is None
    fees_before = Decimal(detail_before["platform_fees_cny"])

    # Save a PricingScenario for (store_id, SKU-LOG-1) -> auto-recomputes in-transit order
    sc_res = client.post(
        "/api/pricing/scenarios",
        headers=headers,
        json={
            "store_id": store_id,
            "sku": "SKU-LOG-1",
            "product_name": "测试物流预估商品",
            "calculation": {
                "store_id": store_id,
                "sku": "SKU-LOG-1",
                "input_mode": "forward",
                "price_currency": "RUB",
                "selling_price": "3200",
                "purchase_cost_cny": "42",
                "exchange_rate": "12.5",
                "actual_weight_kg": "0.45",
                "length_cm": "20",
                "width_cm": "15",
                "height_cm": "10",
            },
        },
    )
    assert sc_res.status_code == 201
    sc_id = sc_res.json()["id"]

    expected_ship = Decimal(sc_res.json()["computed_logistics_cny"])
    detail_after = client.get(f"/api/orders/{order_id}", headers=headers).json()
    log_after = next(b for b in detail_after["breakdown"] if b["category"] == "logistics")
    assert log_after["source"] == "rule_estimate"
    assert log_after["currency"] == "CNY"
    assert log_after["amount_original"] == str(expected_ship)
    assert "价格计算器预估" in log_after["formula"]
    assert Decimal(detail_after["platform_fees_cny"]) == fees_before + expected_ship

    # Deleting scenario removes the estimate on recompute
    assert client.delete(f"/api/pricing/scenarios/{sc_id}", headers=headers).status_code == 200
    detail_del = client.get(f"/api/orders/{order_id}", headers=headers).json()
    log_del = next(b for b in detail_del["breakdown"] if b["category"] == "logistics")
    assert log_del["source"] == "missing"
