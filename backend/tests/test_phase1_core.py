import json
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.main import create_app
from app.modules.orders.models import FinanceTransaction, FulfillmentType, Order, OrderItem
from app.modules.orders.profit_engine import compute_order_profit
from app.modules.rates.service import parse_cbr_dynamic_xml
from app.modules.stores.models import Store
from app.modules.sync.service import (
    archive_raw_document,
    backfill_delivered_dates_from_accruals,
    import_delivery_evidence,
    reparse_orders_from_raw_documents,
    upsert_posting,
)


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


def test_auth_setup_rbac_and_store_expiry(client_and_db):
    client, _ = client_and_db

    # 1. Needs initial admin setup
    st = client.get("/api/auth/status").json()
    assert st["needs_setup"] is True
    assert st["authenticated"] is False

    # 2. Setup initial admin
    res = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "系统管理员", "password": "password123"},
    )
    assert res.status_code == 200
    admin_token = res.json()["access_token"]
    admin_headers = {"Authorization": f"Bearer {admin_token}"}

    # 3. Create viewer user
    v_res = client.post(
        "/api/users",
        headers=admin_headers,
        json={"username": "viewer1", "display_name": "只读成员", "password": "password123", "role": "viewer"},
    )
    assert v_res.status_code == 201

    # 4. Login as viewer and verify write is blocked (403)
    v_login = client.post("/api/auth/login", json={"username": "viewer1", "password": "password123"})
    assert v_login.status_code == 200
    viewer_headers = {"Authorization": f"Bearer {v_login.json()['access_token']}"}

    # Viewer cannot create store
    soon = (datetime.now(UTC) + timedelta(days=5)).isoformat()
    blocked = client.post(
        "/api/stores",
        headers=viewer_headers,
        json={"name": "旗舰店", "client_id": "10001", "api_key": "secret-key", "api_key_expires_at": soon},
    )
    assert blocked.status_code == 403

    # Admin creates store with expiring API key -> expiring_soon badge
    created = client.post(
        "/api/stores",
        headers=admin_headers,
        json={"name": "Lotmi 欧亚旗舰店", "client_id": "10001", "api_key": "secret-key", "api_key_expires_at": soon},
    )
    assert created.status_code == 201
    store_data = created.json()
    assert store_data["api_key_expiry_status"] == "expiring_soon"
    assert store_data["has_api_key"] is True
    assert "secret-key" not in str(store_data)


def test_unified_order_profit_invariants_and_cost_recompute(client_and_db):
    client, SessionMaker = client_and_db

    # Setup admin
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": "password123"},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Create store
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "主店铺", "client_id": "20001", "api_key": "k-123", "default_market_country": "KZ"},
    ).json()["id"]

    # Insert an in-transit order directly into Layer 2
    with SessionMaker() as db:
        order = Order(
            store_id=store_id,
            posting_number="20001-0001-1",
            fulfillment_type=FulfillmentType.FBS,
            platform_status="delivering",
            market_country="KZ",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
            shipped_at=datetime(2026, 12, 2, 10, 0, tzinfo=UTC),
            ordered_date=date(2026, 12, 1),
            shipped_date=date(2026, 12, 2),
            gross_sales_original=Decimal("1000.00"),
        )
        order.items.append(
            OrderItem(
                sku="SKU-A01",
                offer_id="OFFER-A01",
                product_name="无线耳机",
                quantity=2,
                unit_price_original=Decimal("500.00"),
                line_total_original=Decimal("1000.00"),
                commission_percent=Decimal("10.0"),
            )
        )
        db.add(order)
        db.flush()
        compute_order_profit(db, order)
        db.commit()
        order_id = order.id

    # 1. Before rates and cost -> missing_goods_rate, missing_services_rate, missing_cost; net_profit_cny is None (NEVER 0!)
    detail = client.get(f"/api/orders/{order_id}", headers=headers).json()
    assert detail["completeness_status"] == "incomplete"
    assert detail["net_profit_cny"] is None
    assert detail["purchase_cost_cny"] is None
    assert "missing_cost" in detail["missing_reasons"]
    assert "missing_goods_rate" in detail["missing_reasons"]

    # 2. Import CNY/RUB rates for GOODS and SERVICES (1 CNY = 10 RUB for easy mental math)
    for purpose in ("GOODS", "SERVICES"):
        r = client.post(
            "/api/exchange-rates",
            headers=headers,
            json={"rate_date": "2026-12-01", "currency": "CNY", "purpose": purpose, "rate_to_rub": "10.0"},
        )
        assert r.status_code == 201

    # 3. Add SKU cost version (unit_cost_cny = 20.00 => qty 2 => 40.00 CNY), omitting effective_from so it defaults to earliest ship date
    cost_receipt = client.post(
        "/api/costs/versions",
        headers=headers,
        json={"store_id": store_id, "sku": "SKU-A01", "unit_cost_cny": "20.00"},
    )
    assert cost_receipt.status_code == 201
    assert cost_receipt.json()["recalculated_orders"] == 1
    assert cost_receipt.json()["version"]["effective_from"] == "2026-12-02"

    # 4. Now order is estimated (commission 10% = 100 RUB, acquiring 1.5% = 15 RUB, electronic 2% clamped 15-200 => 15*2=30 RUB, contract 0.33% = 3.30 RUB => total fees 148.30 RUB = 14.83 CNY)
    # Gross sales = 1000 RUB / 10 = 100.00 CNY; Cost = 40.00 CNY; Net profit = 100 - 14.83 - 40 = 45.17 CNY
    detail2 = client.get(f"/api/orders/{order_id}", headers=headers).json()
    assert detail2["completeness_status"] == "estimated"
    assert detail2["lifecycle_stage"] == "in_transit"
    assert detail2["gross_sales_cny"] == "100.00"
    assert detail2["platform_fees_cny"] == "14.83"
    assert detail2["purchase_cost_cny"] == "40.00"
    assert detail2["net_profit_cny"] == "45.17"

    # 5. Actual finance transaction overrides rule estimate + delivery CSV updates lifecycle to fulfilled
    with SessionMaker() as db:
        db.add(
            FinanceTransaction(
                store_id=store_id,
                external_id="tx-comm-1",
                posting_number="20001-0001-1",
                accrual_date=date(2026, 12, 5),
                operation_type="MarketplaceCommission",
                operation_name="Комиссия",
                category="commission",
                is_store_level=False,
                currency="RUB",
                amount_original=Decimal("-120.00"),
            )
        )
        db.commit()

        store = db.get(Store, store_id)
        csv_bytes = (
            b"posting_number,status,delivered_at,shipped_at\n"
            b"20001-0001-1,delivered,2026-12-05T12:00:00Z,2026-12-02T10:00:00Z\n"
        )
        run = import_delivery_evidence(db, store, csv_bytes, triggered_by="admin")
        assert run.orders_recomputed == 1

    detail3 = client.get(f"/api/orders/{order_id}", headers=headers).json()
    assert detail3["lifecycle_stage"] == "fulfilled"
    assert detail3["delivered_date"] == "2026-12-05"
    # Commission actual 120 RUB instead of 100 RUB => fees = 168.30 RUB = 16.83 CNY => profit = 100 - 16.83 - 40 = 43.17 CNY
    assert detail3["platform_fees_cny"] == "16.83"
    assert detail3["net_profit_cny"] == "43.17"

    # 6. CSV export returns valid UTF-8 CSV
    csv_res = client.get("/api/orders/export.csv", headers=headers)
    assert csv_res.status_code == 200
    assert "20001-0001-1" in csv_res.text


def test_real_nested_accrual_parsing(client_and_db):
    client, SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": "password123"},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "解析测试店", "client_id": "30001", "api_key": "k-30001"},
    ).json()["id"]

    from app.modules.sync.service import upsert_accrual_record

    nested_raw = {
        "accrual_id": "998877",
        "unit_number": "30001-0009-1",
        "posting": {
            "products": [
                {
                    "commission": {
                        "sale_amount": {"amount": "1500.00", "currency": "RUB"},
                        "commission": {"amount": "-180.00", "currency": "RUB"},
                    },
                    "delivery": {
                        "services": [
                            {"type_id": 101, "accrued": {"amount": "-95.00", "currency": "RUB"}},
                        ]
                    },
                }
            ]
        },
        "non_item_fee": {"type_id": 202, "accrued": {"amount": "-300.00", "currency": "RUB"}},
    }
    type_map = {
        101: {"name": "MarketplaceDeliveryToCustomer", "description": "Доставка"},
        202: {"name": "AdvertisingCampaignCPC", "description": "Продвижение"},
    }

    with SessionMaker() as db:
        store = db.get(Store, store_id)
        cnt, postings = upsert_accrual_record(db, store, nested_raw, date(2026, 12, 10), type_map)
        db.commit()
        assert cnt == 4
        assert postings == {"30001-0009-1"}

        # Idempotent re-run produces 0 duplicates
        cnt2, _ = upsert_accrual_record(db, store, nested_raw, date(2026, 12, 10), type_map)
        assert cnt2 == 0

        txs = db.query(FinanceTransaction).filter_by(store_id=store_id).all()
        by_cat = {t.category: (t.amount_original, t.is_store_level) for t in txs}
        assert by_cat["sale"] == (Decimal("1500.0000"), False)
        assert by_cat["commission"] == (Decimal("-180.0000"), False)
        assert by_cat["logistics"] == (Decimal("-95.0000"), False)
        assert by_cat["advertising"] == (Decimal("-300.0000"), True)


def test_empty_password_audit_logs_cost_excel_and_stale_sync_recovery(client_and_db):
    client, SessionMaker = client_and_db

    # 1. Setup initial admin with empty password
    res = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "系统管理员", "password": ""},
    )
    assert res.status_code == 200

    # Login with empty password succeeds
    login_res = client.post("/api/auth/login", json={"username": "admin", "password": ""})
    assert login_res.status_code == 200
    headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    # 2. Create store + cost version -> audit logs written & Excel export returns XLSX
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "审计测试店", "client_id": "40001", "api_key": "secret-40001"},
    ).json()["id"]

    cost_res = client.post(
        "/api/costs/versions",
        headers=headers,
        json={"store_id": store_id, "sku": "SKU-X1", "unit_cost_cny": "18.50"},
    )
    assert cost_res.status_code == 201

    xlsx_res = client.get("/api/costs/export.xlsx", headers=headers)
    assert xlsx_res.status_code == 200
    assert xlsx_res.content.startswith(b"PK")

    # 3. Verify audit logs recorded without leaking api_key
    from app.modules.auth.models import AuditLog
    from app.modules.sync.models import SyncRun, SyncStatus
    from app.modules.sync.service import recover_stale_sync_runs

    with SessionMaker() as db:
        logs = db.query(AuditLog).all()
        actions = {log.action for log in logs}
        assert "store.create" in actions
        assert "cost.create" in actions
        for log in logs:
            assert "secret-40001" not in (log.detail_json or "")

        # 4. Simulate leftover running sync run from crashed process -> recover marks failed
        stale = SyncRun(store_id=store_id, mode="quick", status=SyncStatus.running, triggered_by="admin")
        db.add(stale)
        db.commit()
        stale_id = stale.id

        recovered = recover_stale_sync_runs(db)
        assert recovered == 1
        refreshed = db.get(SyncRun, stale_id)
        assert refreshed is not None
        assert refreshed.status == SyncStatus.failed


def test_new_store_auto_backfill_365_days_and_window_chunking(client_and_db):
    client, SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "新店建账测试", "client_id": "60001", "api_key": "k-60001"},
    ).json()["id"]

    from app.modules.sync.models import SyncDayState, SyncDayStatus
    from app.modules.sync.service import _chunk_date_windows, create_queued_sync_run

    with SessionMaker() as db:
        store = db.get(Store, store_id)
        assert store is not None
        # Brand new store -> 365-day backfill
        run1 = create_queued_sync_run(db, store, mode="quick", triggered_by="admin")
        assert run1.date_from is not None and run1.date_to is not None
        assert (run1.date_to - run1.date_from).days == 365

        # After having history -> 7-day incremental quick sync
        db.add(
            SyncDayState(
                store_id=store.id,
                domain="orders",
                business_date=run1.date_to,
                status=SyncDayStatus.success,
            )
        )
        db.commit()
        run2 = create_queued_sync_run(db, store, mode="quick", triggered_by="admin")
        assert run2.date_from is not None and run2.date_to is not None
        assert (run2.date_to - run2.date_from).days == 7

    # 30 contiguous days split into 3 windows (14 + 14 + 2)
    days = [date(2026, 11, 1) + timedelta(days=i) for i in range(30)]
    windows = _chunk_date_windows(days, max_window_days=14)
    assert len(windows) == 3
    assert len(windows[0][2]) == 14
    assert len(windows[1][2]) == 14
    assert len(windows[2][2]) == 2

    # Stale >7d failed SyncRun and SyncDayState are auto-pruned while recent ones remain
    from app.modules.sync.models import SyncRun, SyncStatus
    from app.modules.sync.service import cleanup_stale_error_states

    old_ts = datetime.now(UTC) - timedelta(days=10)
    with SessionMaker() as db:
        db.add_all([
            SyncRun(store_id=store_id, mode="quick", status=SyncStatus.failed, triggered_by="admin", started_at=old_ts),
            SyncRun(store_id=store_id, mode="quick", status=SyncStatus.failed, triggered_by="admin"),
            SyncDayState(store_id=store_id, domain="orders", business_date=date(2026, 11, 1), status=SyncDayStatus.failed, updated_at=old_ts),
        ])
        db.commit()
        pruned = cleanup_stale_error_states(db, keep_days=7)
        assert pruned["deleted_runs"] == 1
        assert pruned["deleted_failed_days"] == 1


def test_official_fx_dates_order_date_goods_and_accrual_date_services(client_and_db):
    """Verify official Ozon Global / Lotmi FX rules:
    - Sales & commission use GOODS rate on ordered_date (NOT delivered_date).
    - Acquiring uses SERVICES rate on ordered_date.
    - Actual logistics accrual uses SERVICES rate on tx.accrual_date.
    """
    client, SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "汇率口径测试店", "client_id": "60001", "api_key": "k-60001"},
    ).json()["id"]

    # Order date 2026-12-01: GOODS=10.0, SERVICES=12.0
    # Accrual/delivery date 2026-12-10: GOODS=20.0 (must NOT be used for sales/commission!), SERVICES=15.0
    for dt, purpose, val in [
        ("2026-12-01", "GOODS", "10.0"),
        ("2026-12-01", "SERVICES", "12.0"),
        ("2026-12-10", "GOODS", "20.0"),
        ("2026-12-10", "SERVICES", "15.0"),
    ]:
        assert client.post(
            "/api/exchange-rates",
            headers=headers,
            json={"rate_date": dt, "currency": "CNY", "purpose": purpose, "rate_to_rub": val},
        ).status_code == 201

    client.post(
        "/api/costs/versions",
        headers=headers,
        json={"store_id": store_id, "sku": "SKU-FX", "unit_cost_cny": "20.00", "effective_from": "2026-12-01"},
    )

    with SessionMaker() as db:
        o = Order(
            store_id=store_id,
            posting_number="60001-001",
            fulfillment_type=FulfillmentType.FBS,
            platform_status="delivered",
            market_country="RU",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
            shipped_at=datetime(2026, 12, 2, 10, 0, tzinfo=UTC),
            delivered_at=datetime(2026, 12, 10, 10, 0, tzinfo=UTC),
            ordered_date=date(2026, 12, 1),
            shipped_date=date(2026, 12, 2),
            delivered_date=date(2026, 12, 10),
            gross_sales_original=Decimal("1000.00"),
        )
        o.items.append(
            OrderItem(
                sku="SKU-FX",
                product_name="汇率测试款",
                quantity=1,
                unit_price_original=Decimal("1000.00"),
                line_total_original=Decimal("1000.00"),
            )
        )
        db.add(o)
        db.flush()

        # Actual commission -100 RUB (uses 12-01 GOODS=10 => 10.00 CNY)
        # Actual acquiring -12 RUB (uses 12-01 SERVICES=12 => 1.00 CNY)
        # Actual electronic_service -24 RUB (uses 12-10 SERVICES=15 => 1.60 CNY)
        # Actual contract_conclusion -15 RUB (uses 12-10 SERVICES=15 => 1.00 CNY)
        # Actual logistics -30 RUB on 12-10 (uses 12-10 SERVICES=15 => 2.00 CNY)
        # Total fees CNY = 10 + 1 + 1.6 + 1 + 2 = 15.60 CNY
        # Sales CNY = 1000 / 10 = 100.00 CNY; Cost = 20.00 CNY; Net profit = 100 - 15.60 - 20 = 64.40 CNY
        db.add_all([
            FinanceTransaction(
                store_id=store_id, external_id="fx1", posting_number="60001-001",
                accrual_date=date(2026, 12, 10), operation_type="comm", operation_name="Commission",
                category="commission", is_store_level=False, currency="RUB", amount_original=Decimal("-100.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="fx2", posting_number="60001-001",
                accrual_date=date(2026, 12, 10), operation_type="acq", operation_name="Acquiring",
                category="acquiring", is_store_level=False, currency="RUB", amount_original=Decimal("-12.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="fx3", posting_number="60001-001",
                accrual_date=date(2026, 12, 10), operation_type="elec", operation_name="Electronic",
                category="electronic_service", is_store_level=False, currency="RUB", amount_original=Decimal("-24.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="fx4", posting_number="60001-001",
                accrual_date=date(2026, 12, 10), operation_type="cont", operation_name="Contract",
                category="contract_conclusion", is_store_level=False, currency="RUB", amount_original=Decimal("-15.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="fx5", posting_number="60001-001",
                accrual_date=date(2026, 12, 10), operation_type="logi", operation_name="Logistics",
                category="logistics", is_store_level=False, currency="RUB", amount_original=Decimal("-30.00"),
            ),
        ])
        db.flush()
        compute_order_profit(db, o)
        db.commit()
        oid = o.id

    detail = client.get(f"/api/orders/{oid}", headers=headers).json()
    assert detail["goods_rate_to_rub"] == "10"
    assert detail["services_rate_to_rub"] == "12"
    assert detail["gross_sales_cny"] == "100.00"
    assert detail["platform_fees_cny"] == "15.60"
    assert detail["net_profit_cny"] == "64.40"


def test_orders_multi_stage_filtering_and_axis_sorting(client_and_db):
    client, SessionMaker = client_and_db

    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "口径测试店", "client_id": "70001", "api_key": "k-70001"},
    ).json()["id"]

    with SessionMaker() as db:
        specs = [
            # (posting, status, ordered_day, shipped_day, delivered_day, gross)
            ("70001-PEND", "awaiting_packaging", date(2026, 12, 5), None, None, Decimal("100.00")),
            ("70001-TRAN", "delivering", date(2026, 12, 1), date(2026, 12, 8), None, Decimal("200.00")),
            ("70001-FUL1", "delivered", date(2026, 12, 2), date(2026, 12, 4), date(2026, 12, 9), Decimal("300.00")),
            ("70001-FUL2", "delivered", date(2026, 12, 3), date(2026, 12, 5), date(2026, 12, 12), Decimal("400.00")),
            ("70001-CANC", "cancelled", date(2026, 12, 4), date(2026, 12, 6), None, Decimal("500.00")),
        ]
        for idx, (posting, status, o_day, s_day, d_day, gross) in enumerate(specs, start=1):
            order = Order(
                store_id=store_id,
                posting_number=posting,
                fulfillment_type=FulfillmentType.FBS,
                platform_status=status,
                market_country="RU",
                original_currency="CNY",
                contract_currency="CNY",
                ordered_at=datetime(o_day.year, o_day.month, o_day.day, 10, idx, tzinfo=UTC),
                shipped_at=datetime(s_day.year, s_day.month, s_day.day, 10, idx, tzinfo=UTC) if s_day else None,
                delivered_at=datetime(d_day.year, d_day.month, d_day.day, 10, idx, tzinfo=UTC) if d_day else None,
                ordered_date=o_day,
                shipped_date=s_day,
                delivered_date=d_day,
                gross_sales_original=gross,
            )
            order.items.append(
                OrderItem(
                    sku="SKU-AXIS",
                    product_name="口径款",
                    quantity=1,
                    unit_price_original=gross,
                    line_total_original=gross,
                )
            )
            db.add(order)
            db.flush()
            compute_order_profit(db, order)
        db.commit()

    # 1. Shipped active (in_transit + fulfilled): excludes pending_shipment and cancelled_or_returned
    res_shipped = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "shipped",
            "lifecycle_stages": ["in_transit", "fulfilled"],
        },
    )
    assert res_shipped.status_code == 200
    body_shipped = res_shipped.json()
    assert [i["posting_number"] for i in body_shipped["items"]] == ["70001-TRAN", "70001-FUL2", "70001-FUL1"]
    assert body_shipped["summary"]["order_count"] == 3
    # Net profit is None for these because SKU cost is missing, so accounted sum is 0.00
    assert body_shipped["summary"]["incomplete_count"] == 3

    # 2. Delivered profit (delivered_date axis + fulfilled): sorted by delivered_at desc
    res_deliv = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "delivered",
            "lifecycle_stage": "fulfilled",
        },
    )
    assert res_deliv.status_code == 200
    body_deliv = res_deliv.json()
    assert [i["posting_number"] for i in body_deliv["items"]] == ["70001-FUL2", "70001-FUL1"]
    assert body_deliv["summary"]["order_count"] == 2

    # 3. Export CSV with multi-stage filter matches the exact 3 rows
    res_csv = client.get(
        "/api/orders/export.csv",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "shipped",
            "lifecycle_stages": ["in_transit", "fulfilled"],
        },
    )
    assert res_csv.status_code == 200
    csv_lines = [line for line in res_csv.text.strip().splitlines() if line]
    assert len(csv_lines) == 4  # header + 3 active shipped rows
    assert "70001-PEND" not in res_csv.text
    assert "70001-CANC" not in res_csv.text


def test_nested_price_commission_parsing_and_layer1_replay(client_and_db):
    client, SessionMaker = client_and_db

    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "嵌套字段测试店", "client_id": "80001", "api_key": "k-80001"},
    ).json()["id"]

    # Seed rates for 2026-12-01 (GOODS=10.0, SERVICES=10.0) and cost
    for purpose in ("GOODS", "SERVICES"):
        assert client.post(
            "/api/exchange-rates",
            headers=headers,
            json={"rate_date": "2026-12-01", "currency": "CNY", "purpose": purpose, "rate_to_rub": "10.0"},
        ).status_code == 201
    assert client.post(
        "/api/costs/versions",
        headers=headers,
        json={"store_id": store_id, "sku": "80001-SKU", "unit_cost_cny": "30.00", "effective_from": "2026-12-01"},
    ).status_code == 201

    nested_posting = {
        "posting_number": "80001-0001-1",
        "status": "delivered",
        "in_process_at": "2026-12-01T08:00:00Z",
        "shipment_date": "2026-12-02T08:00:00Z",
        "delivered_at": "2026-12-05T08:00:00Z",
        "analytics_data": {"country": "RU"},
        "products": [
            {
                "sku": 80001,
                "offer_id": "OFF-80001",
                "name": "测试商品",
                "quantity": 1,
                "price": {"amount": "146", "currency": "CNY"},
            }
        ],
        "financial_data": {
            "products": [
                {
                    "product_id": 80001,
                    "price": 146,
                    "commission": {"amount": -238.8, "percent": 15, "currency": "RUB"},
                }
            ]
        },
    }
    # Use matching SKU string in products/financial_data vs cost
    nested_posting["products"][0]["sku"] = "80001-SKU"
    nested_posting["financial_data"]["products"][0]["product_id"] = "80001-SKU"

    with SessionMaker() as db:
        store = db.get(Store, store_id)
        assert store is not None
        order = upsert_posting(db, store, nested_posting, FulfillmentType.FBS)
        assert order.gross_sales_original == Decimal("146")
        assert order.original_currency == "CNY"
        assert order.items[0].commission_percent == Decimal("15")
        assert order.items[0].commission_amount_original is None

        # Add actual RUB logistics transaction (-50 RUB => 5.00 CNY at SERVICES=10)
        db.add(
            FinanceTransaction(
                store_id=store_id,
                external_id="80001-logi",
                posting_number="80001-0001-1",
                accrual_date=date(2026, 12, 1),
                operation_type="logi",
                operation_name="Logistics",
                category="logistics",
                is_store_level=False,
                currency="RUB",
                amount_original=Decimal("-50.00"),
            )
        )
        db.flush()
        snap = compute_order_profit(db, order)
        assert snap.gross_sales_cny == Decimal("146.00")
        bd = json.loads(snap.breakdown_json)
        logi_line = next(line for line in bd if line["category"] == "logistics")
        assert logi_line["currency"] == "RUB"
        # Acquiring 1.5% rule evaluates directly in CNY (146 * 1.5% = 2.19 CNY)
        acq_line = next(line for line in bd if line["category"] == "acquiring")
        assert acq_line["currency"] == "CNY"
        assert acq_line["amount_original"] == "2.19"
        db.commit()

    # Now simulate a legacy corrupted 0.00 RUB order repaired via Layer 1 replay
    with SessionMaker() as db:
        store = db.get(Store, store_id)
        assert store is not None
        broken = Order(
            store_id=store_id,
            posting_number="80001-0002-1",
            fulfillment_type=FulfillmentType.FBS,
            platform_status="delivering",
            market_country="RU",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_date=date(2026, 12, 1),
            gross_sales_original=Decimal("0.00"),
        )
        db.add(broken)
        db.flush()
        compute_order_profit(db, broken)
        replay_payload = {
            "result": {
                "postings": [
                    {
                        "posting_number": "80001-0002-1",
                        "status": "delivering",
                        "in_process_at": "2026-12-01T10:00:00Z",
                        "shipment_date": "2026-12-02T10:00:00Z",
                        "analytics_data": {"country": "RU"},
                        "products": [
                            {
                                "sku": "80001-SKU",
                                "name": "修复款",
                                "quantity": 2,
                                "price": {"amount": "88", "currency": "CNY"},
                            }
                        ],
                    }
                ]
            }
        }
        archive_raw_document(
            db,
            store_id=store_id,
            sync_run_id=None,
            doc_type="fbs_postings",
            source_endpoint="/v3/posting/fbs/list",
            payload_text=json.dumps(replay_payload, ensure_ascii=False),
            business_day=date(2026, 12, 1),
        )
        db.commit()

        summary = reparse_orders_from_raw_documents(db, store_id=store_id)
        assert summary["docs_processed"] == 1
        assert summary["postings_reparsed"] == 1
        repaired = db.query(Order).filter_by(store_id=store_id, posting_number="80001-0002-1").one()
        assert repaired.original_currency == "CNY"
        assert repaired.gross_sales_original == Decimal("176")
        assert repaired.profit_snapshot is not None
        assert repaired.profit_snapshot.gross_sales_cny == Decimal("176.00")


def test_cbr_rate_parser_and_sync_endpoint(client_and_db, monkeypatch):
    client, SessionMaker = client_and_db

    # 1. Verify XML parser with windows-1251 encoding, comma decimals, and Nominal=100 (e.g. KZT)
    xml_sample = (
        '<?xml version="1.0" encoding="windows-1251"?>'
        '<ValCurs ID="R01335" DateRange1="01.12.2026" DateRange2="02.12.2026">'
        '<Record Date="02.12.2026" Id="R01335"><Nominal>100</Nominal><Value>18,5000</Value></Record>'
        '<Record Date="01.12.2026" Id="R01335"><Nominal>100</Nominal><Value>18,2500</Value></Record>'
        "</ValCurs>"
    ).encode("windows-1251")
    parsed = parse_cbr_dynamic_xml(xml_sample)
    assert parsed == [
        (date(2026, 12, 1), Decimal("0.18250000")),
        (date(2026, 12, 2), Decimal("0.18500000")),
    ]

    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "CBR 测试店", "client_id": "90001", "api_key": "k-90001"},
    ).json()["id"]
    assert client.post(
        "/api/costs/versions",
        headers=headers,
        json={"store_id": store_id, "sku": "90001-SKU", "unit_cost_cny": "20.00", "effective_from": "2026-12-01"},
    ).status_code == 201

    # Seed one manual GOODS rate on 2026-12-01 (must be protected when overwrite_manual=False)
    assert client.post(
        "/api/exchange-rates",
        headers=headers,
        json={"rate_date": "2026-12-01", "currency": "CNY", "purpose": "GOODS", "rate_to_rub": "13.1000"},
    ).status_code == 201

    # Seed an order on 2026-12-02 without rates yet
    with SessionMaker() as db:
        order = Order(
            store_id=store_id,
            posting_number="90001-0001-1",
            fulfillment_type=FulfillmentType.FBS,
            platform_status="delivering",
            market_country="RU",
            original_currency="CNY",
            contract_currency="CNY",
            ordered_at=datetime(2026, 12, 2, 10, 0, tzinfo=UTC),
            ordered_date=date(2026, 12, 2),
            shipped_date=date(2026, 12, 2),
            gross_sales_original=Decimal("100.00"),
        )
        order.items.append(
            OrderItem(
                sku="90001-SKU",
                product_name="CBR 款",
                quantity=1,
                unit_price_original=Decimal("100.00"),
                line_total_original=Decimal("100.00"),
            )
        )
        db.add(order)
        db.flush()
        compute_order_profit(db, order)
        db.commit()

    async def fake_fetch_cbr(currency: str, date_from: date, date_to: date):
        assert currency == "CNY"
        return [
            (date(2026, 12, 1), Decimal("12.3651")),
            (date(2026, 12, 2), Decimal("12.4195")),
        ]

    monkeypatch.setattr("app.modules.rates.router.fetch_cbr_dynamic_rates", fake_fetch_cbr)

    # 2. First sync protects manual GOODS rate on 2026-12-01, writes remaining 3 rows
    res1 = client.post(
        "/api/exchange-rates/sync-cbr",
        headers=headers,
        json={
            "currency": "CNY",
            "purpose_mode": "BOTH",
            "date_from": "2026-12-01",
            "date_to": "2026-12-02",
            "overwrite_manual": False,
            "recompute_orders": True,
        },
    )
    assert res1.status_code == 200
    body1 = res1.json()
    assert body1["fetched_days"] == 2
    assert body1["inserted"] == 3
    assert body1["updated"] == 0
    assert body1["skipped"] == 1
    assert body1["orders_recomputed"] == 1

    # Verify manual rate on 12-01 remained 13.1 and order recomputed cleanly
    rates_list = client.get("/api/exchange-rates?currency=CNY", headers=headers).json()["items"]
    manual_row = next(r for r in rates_list if r["rate_date"] == "2026-12-01" and r["purpose"] == "GOODS")
    assert manual_row["source"] == "manual"
    assert manual_row["rate_to_rub"] == "13.1"

    order_row = client.get(f"/api/orders?store_id={store_id}", headers=headers).json()["items"][0]
    assert order_row["completeness_status"] == "estimated"
    assert order_row["net_profit_cny"] is not None

    # 3. Second sync with overwrite_manual=True overwrites the manual 12-01 GOODS rate
    res2 = client.post(
        "/api/exchange-rates/sync-cbr",
        headers=headers,
        json={
            "currency": "CNY",
            "purpose_mode": "BOTH",
            "date_from": "2026-12-01",
            "date_to": "2026-12-02",
            "overwrite_manual": True,
            "recompute_orders": False,
        },
    )
    assert res2.status_code == 200
    body2 = res2.json()
    assert body2["inserted"] == 0
    assert body2["updated"] == 4
    assert body2["skipped"] == 0
    assert body2["orders_recomputed"] == 0


def test_settled_order_uses_actual_accruals_and_backfills_delivery_date(client_and_db):
    client, SessionMaker = client_and_db

    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "FBP测试店", "client_id": "30001", "api_key": "k-fbp"},
    ).json()["id"]

    for purpose in ("GOODS", "SERVICES"):
        r = client.post(
            "/api/exchange-rates",
            headers=headers,
            json={"rate_date": "2026-10-01", "currency": "CNY", "purpose": purpose, "rate_to_rub": "10.0"},
        )
        assert r.status_code == 201

    with SessionMaker() as db:
        store = db.get(Store, store_id)
        # 1. FBP order without delivered_at + cancelled order
        fbp_order = upsert_posting(
            db,
            store,
            {
                "posting_number": "30001-0001-1",
                "status": "delivering",
                "delivery_schema": "fbp",
                "fbp_order_date": "2026-10-05T08:00:00Z",
                "shipment_date": "2026-10-06T08:00:00Z",
                "products": [{"sku": "SKU-FBP-1", "name": "测试件", "quantity": 1, "price": "120.00", "currency_code": "CNY"}],
            },
            FulfillmentType.FBS,
        )
        assert fbp_order.fulfillment_type == FulfillmentType.FBP

        cancelled_order = upsert_posting(
            db,
            store,
            {
                "posting_number": "30001-0002-1",
                "status": "cancelled",
                "delivery_schema": "rfbs",
                "in_process_at": "2026-10-05T09:00:00Z",
                "products": [{"sku": "SKU-FBP-1", "name": "取消件", "quantity": 1, "price": "200.00", "currency_code": "CNY"}],
            },
            FulfillmentType.FBS,
        )
        assert cancelled_order.fulfillment_type == FulfillmentType.rFBS

        # Positive sale accrual (1000 RUB = 100 CNY, differs from catalog 120 CNY) + actual commission & logistics ONLY
        db.add_all(
            [
                FinanceTransaction(
                    store_id=store_id,
                    external_id="fbp-sale-1",
                    posting_number="30001-0001-1",
                    accrual_date=date(2026, 11, 3),
                    operation_type="type:sale",
                    operation_name="销售",
                    category="sale",
                    is_store_level=False,
                    currency="RUB",
                    amount_original=Decimal("1000.00"),
                ),
                FinanceTransaction(
                    store_id=store_id,
                    external_id="fbp-comm-1",
                    posting_number="30001-0001-1",
                    accrual_date=date(2026, 11, 3),
                    operation_type="type:comm",
                    operation_name="佣金",
                    category="commission",
                    is_store_level=False,
                    currency="RUB",
                    amount_original=Decimal("-150.00"),
                ),
                FinanceTransaction(
                    store_id=store_id,
                    external_id="fbp-log-1",
                    posting_number="30001-0001-1",
                    accrual_date=date(2026, 11, 3),
                    operation_type="type:log",
                    operation_name="物流",
                    category="logistics",
                    is_store_level=False,
                    currency="RUB",
                    amount_original=Decimal("-100.00"),
                ),
            ]
        )
        db.commit()

    # Add SKU cost = 30.00 CNY
    c_res = client.post(
        "/api/costs/versions",
        headers=headers,
        json={"store_id": store_id, "sku": "SKU-FBP-1", "unit_cost_cny": "30.00", "effective_from": "2026-10-01"},
    )
    assert c_res.status_code == 201

    # Backfill delivered_date from sale accrual -> 2026-11-03
    with SessionMaker() as db:
        bf = backfill_delivered_dates_from_accruals(db, store_id=store_id, recompute=True)
        db.commit()
        assert bf == 1

    # Filter by delivered_date in 2026-11 -> finds the FBP order, strictly actual (no extra rule estimates!)
    nov_res = client.get(
        f"/api/orders?store_id={store_id}&date_axis=delivered&date_from=2026-11-01&date_to=2026-11-30&lifecycle_stage=fulfilled",
        headers=headers,
    ).json()
    assert nov_res["total"] == 1
    row = nov_res["items"][0]
    assert row["fulfillment_type"] == "FBP"
    assert row["delivered_date"] == "2026-11-03"
    assert row["delivery_evidence_source"] == "finance_accrual"
    assert row["completeness_status"] == "complete_actual"
    assert row["gross_sales_cny"] == "100.00"  # actual sale accrual 1000 RUB / 10
    assert row["platform_fees_cny"] == "25.00"  # ONLY actual 150 + 100 RUB / 10 (no overlaid estimates!)
    assert row["purchase_cost_cny"] == "30.00"
    assert row["net_profit_cny"] == "45.00"

    # All orders summary must NOT include cancelled order's 200 CNY in gross_sales_cny
    all_res = client.get(f"/api/orders?store_id={store_id}", headers=headers).json()
    assert all_res["total"] == 2
    assert all_res["summary"]["gross_sales_cny"] == "100.00"


def test_two_part_order_number_acquiring_and_fbp_order_date(client_and_db):
    """Verify:
    1) FBP list payload with `order_date` sets FulfillmentType.FBP and authentic ordered_date.
    2) 2-part order_number Acquiring accruals link to matching posting(s) via order_number + item_sku
       for single-posting, multi-posting distinct-SKU, and multi-posting same-SKU weighted splits.
    """
    client, SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "收单归属测试店", "client_id": "99002", "api_key": "k-99002"},
    ).json()["id"]

    from app.modules.orders.models import FinanceTransaction, FulfillmentType
    from app.modules.orders.profit_engine import compute_order_profit
    from app.modules.rates.models import ExchangeRate, RatePurpose
    from app.modules.sync.service import upsert_accrual_record, upsert_posting

    # Rate 10.0 RUB/CNY for both GOODS & SERVICES
    with SessionMaker() as db:
        for purpose in (RatePurpose.GOODS, RatePurpose.SERVICES):
            db.add(
                ExchangeRate(
                    rate_date=date(2026, 12, 1),
                    currency="CNY",
                    purpose=purpose,
                    rate_to_rub=Decimal("10.00000000"),
                    source="test",
                )
            )
        db.commit()

    for sku in ("SKU-A", "SKU-B"):
        assert (
            client.post(
                "/api/costs/versions",
                headers=headers,
                json={"store_id": store_id, "sku": sku, "unit_cost_cny": "10.00", "effective_from": "2026-11-01"},
            ).status_code
            == 201
        )

    with SessionMaker() as db:
        store = db.get(Store, store_id)
        assert store is not None

        # 1. Single-posting FBP order directly from /v1/posting/fbp/list payload
        o_single = upsert_posting(
            db,
            store,
            {
                "posting_number": "89028437-0017-1",
                "order_number": "89028437-0017",
                "status": "delivered",
                "order_date": "2026-12-01T03:28:39Z",
                "in_process_at": "2026-12-02T05:00:00Z",
                "products": [{"sku": "SKU-A", "name": "Item A", "quantity": 1, "price": {"amount": "100", "currency": "CNY"}}],
            },
            FulfillmentType.FBP,
        )
        assert o_single.fulfillment_type == FulfillmentType.FBP
        assert o_single.ordered_date == date(2026, 12, 1)  # Uses order_date, NOT in_process_at

        # 2. Multi-posting order with distinct SKUs (SKU-A vs SKU-B)
        o_split_a = upsert_posting(
            db,
            store,
            {
                "posting_number": "77001122-0001-1",
                "order_number": "77001122-0001",
                "status": "delivered",
                "order_date": "2026-12-01T08:00:00Z",
                "products": [{"sku": "SKU-A", "name": "Item A", "quantity": 1, "price": "500.00", "currency_code": "RUB"}],
            },
            FulfillmentType.FBS,
        )
        o_split_b = upsert_posting(
            db,
            store,
            {
                "posting_number": "77001122-0001-2",
                "order_number": "77001122-0001",
                "status": "delivered",
                "order_date": "2026-12-01T08:00:00Z",
                "products": [{"sku": "SKU-B", "name": "Item B", "quantity": 1, "price": "1500.00", "currency_code": "RUB"}],
            },
            FulfillmentType.FBS,
        )

        # Ingest real-shape Acquiring records via upsert_accrual_record (with 2-part unit_number + item_fees.sku)
        tmap = {1: {"id": 1, "name": "Acquiring", "description": "Эквайринг"}}
        upsert_accrual_record(
            db,
            store,
            {
                "accrual_id": 90001,
                "unit_number": "89028437-0017",
                "item_fees": {"fees": [{"sku": "SKU-A", "quantity": 1, "fees": [{"type_id": 1, "accrued": {"amount": "-20.00", "currency": "RUB"}}]}]},
            },
            date(2026, 12, 1),
            tmap,
        )
        upsert_accrual_record(
            db,
            store,
            {
                "accrual_id": 90002,
                "unit_number": "77001122-0001",
                "item_fees": {
                    "fees": [
                        {"sku": "SKU-A", "quantity": 1, "fees": [{"type_id": 1, "accrued": {"amount": "-10.00", "currency": "RUB"}}]},
                        {"sku": "SKU-B", "quantity": 1, "fees": [{"type_id": 1, "accrued": {"amount": "-30.00", "currency": "RUB"}}]},
                    ]
                },
            },
            date(2026, 12, 1),
            tmap,
        )
        # Add positive sale accruals so orders are in settled actual-only mode
        for pnum, sale_rub in [("89028437-0017-1", "1000.00"), ("77001122-0001-1", "500.00"), ("77001122-0001-2", "1500.00")]:
            db.add(
                FinanceTransaction(
                    store_id=store_id,
                    external_id=f"sale:{pnum}",
                    posting_number=pnum,
                    accrual_date=date(2026, 12, 5),
                    operation_type="sale",
                    operation_name="销售",
                    category="sale",
                    is_store_level=False,
                    currency="RUB",
                    amount_original=Decimal(sale_rub),
                )
            )
        db.flush()

        snap_single = compute_order_profit(db, o_single)
        snap_a = compute_order_profit(db, o_split_a)
        snap_b = compute_order_profit(db, o_split_b)
        db.commit()

        # Single posting receives 20 RUB acquiring = 2.00 CNY
        assert snap_single.platform_fees_cny == Decimal("2.00")
        assert snap_single.net_profit_cny == Decimal("88.00")  # 100 - 2 - 10

        # Split postings receive exact SKU-matched acquiring: 10 RUB (1.00 CNY) & 30 RUB (3.00 CNY)
        assert snap_a.platform_fees_cny == Decimal("1.00")
        assert snap_b.platform_fees_cny == Decimal("3.00")
        assert snap_a.net_profit_cny == Decimal("39.00")  # 50 - 1 - 10
        assert snap_b.net_profit_cny == Decimal("137.00")  # 150 - 3 - 10


def test_post_delivery_return_and_actual_shipment_date_detection(client_and_db):
    client, SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "退货发货测试店", "client_id": "55001", "api_key": "k-55001"},
    ).json()["id"]

    from app.modules.rates.models import ExchangeRate, RatePurpose

    with SessionMaker() as db:
        for purpose in (RatePurpose.GOODS, RatePurpose.SERVICES):
            db.add(
                ExchangeRate(
                    rate_date=date(2026, 9, 1),
                    currency="CNY",
                    purpose=purpose,
                    rate_to_rub=Decimal("10.00000000"),
                    source="test",
                )
            )
        db.commit()
    client.post(
        "/api/costs/versions",
        headers=headers,
        json={"store_id": store_id, "sku": "SKU-RET", "unit_cost_cny": "30.00", "effective_from": "2026-09-01"},
    )

    from app.modules.orders.models import FulfillmentType
    from app.modules.orders.profit_engine import compute_order_profit
    from app.modules.sync.service import upsert_posting

    with SessionMaker() as db:
        store = db.get(Store, store_id)
        # 1. Pre-shipment cancelled order with planned shipment_date deadline -> shipped_date must stay None
        o_unshipped = upsert_posting(
            db,
            store,
            {
                "posting_number": "55001-0001-1",
                "status": "cancelled",
                "tpl_integration_type": "aggregator",
                "in_process_at": "2026-09-02T08:00:00Z",
                "shipment_date": "2026-09-06T08:00:00Z",
                "cancellation": {"cancelled_after_ship": False},
                "products": [{"sku": "SKU-RET", "quantity": 1, "price": "1000.00", "currency_code": "RUB"}],
            },
            FulfillmentType.FBS,
        )
        assert o_unshipped.shipped_date is None

        # 2. Shipped-then-cancelled order (cancelled_after_ship=True / delivering_date) -> shipped_date populated
        o_in_transit_cancel = upsert_posting(
            db,
            store,
            {
                "posting_number": "55001-0002-1",
                "status": "cancelled",
                "tpl_integration_type": "aggregator",
                "in_process_at": "2026-09-02T08:00:00Z",
                "shipment_date": "2026-09-06T08:00:00Z",
                "delivering_date": "2026-09-04T10:00:00Z",
                "cancellation": {"cancelled_after_ship": True},
                "products": [{"sku": "SKU-RET", "quantity": 1, "price": "1000.00", "currency_code": "RUB"}],
            },
            FulfillmentType.FBS,
        )
        assert o_in_transit_cancel.shipped_date == date(2026, 9, 4)

        # 3. Delivered then returned order (platform_status stays 'delivered', negative sale in finance_transactions)
        o_post_ret = upsert_posting(
            db,
            store,
            {
                "posting_number": "55001-0003-1",
                "status": "delivered",
                "tpl_integration_type": "aggregator",
                "in_process_at": "2026-09-01T08:00:00Z",
                "delivering_date": "2026-09-03T10:00:00Z",
                "delivered_at": "2026-09-10T12:00:00Z",
                "products": [{"sku": "SKU-RET", "quantity": 1, "price": "1000.00", "currency_code": "RUB"}],
            },
            FulfillmentType.FBS,
        )
        # 4. Normal delivered order (no return)
        o_clean = upsert_posting(
            db,
            store,
            {
                "posting_number": "55001-0004-1",
                "status": "delivered",
                "tpl_integration_type": "aggregator",
                "in_process_at": "2026-09-01T08:00:00Z",
                "delivering_date": "2026-09-03T10:00:00Z",
                "delivered_at": "2026-09-12T12:00:00Z",
                "products": [{"sku": "SKU-RET", "quantity": 1, "price": "1000.00", "currency_code": "RUB"}],
            },
            FulfillmentType.FBS,
        )
        db.add_all(
            [
                FinanceTransaction(
                    store_id=store_id,
                    external_id="sale-pos-3",
                    posting_number="55001-0003-1",
                    accrual_date=date(2026, 9, 10),
                    operation_type="type:sale",
                    operation_name="销售",
                    category="sale",
                    is_store_level=False,
                    currency="RUB",
                    amount_original=Decimal("1000.00"),
                ),
                FinanceTransaction(
                    store_id=store_id,
                    external_id="sale-neg-3",
                    posting_number="55001-0003-1",
                    accrual_date=date(2026, 9, 11),
                    operation_type="type:sale",
                    operation_name="退货冲回",
                    category="sale",
                    is_store_level=False,
                    currency="RUB",
                    amount_original=Decimal("-1000.00"),
                ),
                FinanceTransaction(
                    store_id=store_id,
                    external_id="logi-3",
                    posting_number="55001-0003-1",
                    accrual_date=date(2026, 9, 10),
                    operation_type="RfbsGlobalDelivery",
                    operation_name="物流",
                    category="logistics",
                    is_store_level=False,
                    currency="RUB",
                    amount_original=Decimal("-100.00"),
                ),
                FinanceTransaction(
                    store_id=store_id,
                    external_id="sale-pos-4",
                    posting_number="55001-0004-1",
                    accrual_date=date(2026, 9, 12),
                    operation_type="type:sale",
                    operation_name="销售",
                    category="sale",
                    is_store_level=False,
                    currency="RUB",
                    amount_original=Decimal("1000.00"),
                ),
            ]
        )
        db.flush()
        for o in (o_unshipped, o_in_transit_cancel, o_post_ret, o_clean):
            compute_order_profit(db, o)
        db.commit()

        assert o_post_ret.profit_snapshot.is_returned_after_delivery is True
        assert o_post_ret.profit_snapshot.lifecycle_stage.value == "fulfilled"
        assert o_post_ret.profit_snapshot.purchase_cost_cny == Decimal("30.00")
        assert o_post_ret.profit_snapshot.net_profit_cny == Decimal("-40.00")
        assert o_clean.profit_snapshot.is_returned_after_delivery is False

    # Delivered axis + cancelled_or_returned now returns the post-delivery return!
    res_ret = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "delivered",
            "date_from": "2026-09-01",
            "date_to": "2026-09-30",
            "lifecycle_stage": "cancelled_or_returned",
        },
    ).json()
    assert res_ret["total"] == 1
    assert res_ret["items"][0]["posting_number"] == "55001-0003-1"
    assert res_ret["items"][0]["is_returned_after_delivery"] is True

    # Delivered axis + fulfilled still includes both clean & post-delivery return for accurate monthly P&L
    res_ful = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "delivered",
            "date_from": "2026-09-01",
            "date_to": "2026-09-30",
            "lifecycle_stage": "fulfilled",
        },
    ).json()
    assert res_ful["total"] == 2

    # Delivered axis + returned_after_delivery=false returns only clean delivered order
    res_clean = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "delivered",
            "date_from": "2026-09-01",
            "date_to": "2026-09-30",
            "lifecycle_stage": "fulfilled",
            "returned_after_delivery": "false",
        },
    ).json()
    assert res_clean["total"] == 1
    assert res_clean["items"][0]["posting_number"] == "55001-0004-1"

    # Ordered axis + unshipped_only=true returns ONLY pre-shipment cancelled order 55001-0001-1
    res_unshipped = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "ordered",
            "date_from": "2026-09-01",
            "date_to": "2026-09-30",
            "lifecycle_stage": "cancelled_or_returned",
            "unshipped_only": "true",
        },
    ).json()
    assert res_unshipped["total"] == 1
    assert res_unshipped["items"][0]["posting_number"] == "55001-0001-1"

    # Shipped axis: 已发货 (fulfilled_clean) + 在途中 (in_transit) + 已退货 (cancelled_or_returned) == 全部
    ship_all = client.get(
        "/api/orders",
        headers=headers,
        params={"store_id": store_id, "date_axis": "shipped", "date_from": "2026-09-01", "date_to": "2026-09-30"},
    ).json()
    ship_clean = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "shipped",
            "date_from": "2026-09-01",
            "date_to": "2026-09-30",
            "lifecycle_stage": "fulfilled",
            "returned_after_delivery": "false",
        },
    ).json()
    ship_transit = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "shipped",
            "date_from": "2026-09-01",
            "date_to": "2026-09-30",
            "lifecycle_stage": "in_transit",
        },
    ).json()
    ship_ret = client.get(
        "/api/orders",
        headers=headers,
        params={
            "store_id": store_id,
            "date_axis": "shipped",
            "date_from": "2026-09-01",
            "date_to": "2026-09-30",
            "lifecycle_stage": "cancelled_or_returned",
        },
    ).json()
    assert ship_all["total"] == 3  # 55001-0002-1, 55001-0003-1, 55001-0004-1
    assert ship_clean["total"] == 1
    assert ship_transit["total"] == 0
    assert ship_ret["total"] == 2
    assert ship_clean["total"] + ship_transit["total"] + ship_ret["total"] == ship_all["total"]

    # Clearing date range on shipped/delivered axis still excludes orders lacking that axis date
    ship_no_date = client.get(
        "/api/orders",
        headers=headers,
        params={"store_id": store_id, "date_axis": "shipped"},
    ).json()
    assert ship_no_date["total"] == 3  # Excludes unshipped cancelled 55001-0001-1

    deliv_no_date = client.get(
        "/api/orders",
        headers=headers,
        params={"store_id": store_id, "date_axis": "delivered"},
    ).json()
    assert deliv_no_date["total"] == 2  # Only 55001-0003-1 & 55001-0004-1


def test_fbp_fbo_dispatch_date_backfill_preserves_rfbs_rules(client_and_db):
    client, SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "FBP发货回填测试店", "client_id": "55002", "api_key": "k-55002"},
    ).json()["id"]

    from app.modules.orders.models import FulfillmentType
    from app.modules.sync.service import backfill_fbp_fbo_shipped_dates, upsert_posting

    with SessionMaker() as db:
        store = db.get(Store, store_id)
        # 1. FBP delivering without delivering_date/shipment_date -> falls back to in_process_at/order_date
        o_fbp_delivering = upsert_posting(
            db,
            store,
            {
                "posting_number": "55002-0001-1",
                "status": "delivering",
                "order_date": "2026-12-10T08:00:00Z",
                "in_process_at": "2026-12-10T09:00:00Z",
                "products": [{"sku": "SKU-1", "quantity": 1, "price": "100.00", "currency_code": "CNY"}],
            },
            FulfillmentType.FBP,
        )
        assert o_fbp_delivering.shipped_date == date(2026, 12, 10)

        # 2. FBP cancelled without cancellation.cancelled_after_ship -> shipped_date stays None
        o_fbp_cancelled = upsert_posting(
            db,
            store,
            {
                "posting_number": "55002-0002-1",
                "status": "cancelled",
                "order_date": "2026-12-10T08:00:00Z",
                "in_process_at": "2026-12-10T09:00:00Z",
                "products": [{"sku": "SKU-1", "quantity": 1, "price": "100.00", "currency_code": "CNY"}],
            },
            FulfillmentType.FBP,
        )
        assert o_fbp_cancelled.shipped_date is None

        # 3. Historical FBP/FBO delivered with missing shipped_date vs rFBS awaiting_deliver without delivering_date
        o_fbp_hist = upsert_posting(
            db,
            store,
            {
                "posting_number": "55002-0003-1",
                "status": "delivered",
                "order_date": "2026-11-15T08:00:00Z",
                "products": [{"sku": "SKU-1", "quantity": 1, "price": "100.00", "currency_code": "CNY"}],
            },
            FulfillmentType.FBP,
        )
        o_fbp_hist.shipped_at = None
        o_fbp_hist.shipped_date = None

        o_fbo_hist = upsert_posting(
            db,
            store,
            {
                "posting_number": "55002-0004-1",
                "status": "delivering",
                "in_process_at": "2026-11-16T08:00:00Z",
                "products": [{"sku": "SKU-1", "quantity": 1, "price": "100.00", "currency_code": "CNY"}],
            },
            FulfillmentType.FBO,
        )
        o_fbo_hist.shipped_at = None
        o_fbo_hist.shipped_date = None

        o_rfbs_awaiting = upsert_posting(
            db,
            store,
            {
                "posting_number": "55002-0005-1",
                "status": "awaiting_deliver",
                "tpl_integration_type": "aggregator",
                "in_process_at": "2026-12-11T08:00:00Z",
                "shipment_date": "2026-12-15T08:00:00Z",
                "products": [{"sku": "SKU-1", "quantity": 1, "price": "1000.00", "currency_code": "RUB"}],
            },
            FulfillmentType.FBS,
        )
        o_fbp_cancelled_logi = upsert_posting(
            db,
            store,
            {
                "posting_number": "55002-0006-1",
                "status": "cancelled",
                "order_date": "2026-11-18T08:00:00Z",
                "in_process_at": "2026-11-18T09:00:00Z",
                "products": [{"sku": "SKU-1", "quantity": 1, "price": "100.00", "currency_code": "CNY"}],
            },
            FulfillmentType.FBP,
        )
        assert o_fbp_cancelled_logi.shipped_date is None
        db.add(
            FinanceTransaction(
                store_id=store_id,
                external_id="fbp-logi-6",
                posting_number="55002-0006-1",
                accrual_date=date(2026, 11, 25),
                operation_type="ReturnFlowLogistic",
                operation_name="逆向物流",
                category="logistics",
                is_store_level=False,
                currency="RUB",
                amount_original=Decimal("-80.00"),
            )
        )
        assert o_rfbs_awaiting.shipped_date is None
        db.flush()

        filled = backfill_fbp_fbo_shipped_dates(db, store_id=store_id)
        db.commit()

        assert filled == 3
        assert o_fbp_hist.shipped_date == date(2026, 11, 15)
        assert o_fbo_hist.shipped_date == date(2026, 11, 16)
        assert o_fbp_cancelled_logi.shipped_date == date(2026, 11, 18)
        assert o_fbp_cancelled.shipped_date is None
        assert o_rfbs_awaiting.shipped_date is None


def test_update_fee_rule_preserves_calc_mode_enum_and_recomputes(client_and_db):
    client, SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "Admin", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "费率编辑测试店", "client_id": "55003", "api_key": "k-55003"},
    ).json()["id"]

    from app.modules.orders.models import FulfillmentType
    from app.modules.orders.profit_engine import compute_order_profit
    from app.modules.sync.service import upsert_posting

    with SessionMaker() as db:
        store = db.get(Store, store_id)
        order = upsert_posting(
            db,
            store,
            {
                "posting_number": "55003-0001-1",
                "status": "delivering",
                "order_date": "2026-11-10T08:00:00Z",
                "in_process_at": "2026-11-11T08:00:00Z",
                "products": [{"sku": "SKU-55003", "name": "测试商品", "quantity": 1, "price": "100.00", "currency_code": "RUB"}],
            },
            FulfillmentType.rFBS,
        )
        compute_order_profit(db, order)
        db.commit()

    rules = client.get("/api/fee-rules", headers=headers).json()
    comm_rule = next(r for r in rules if r["fee_type"] == "commission" and r["store_id"] is None)

    patch_res = client.patch(
        f"/api/fee-rules/{comm_rule['id']}",
        headers=headers,
        json={
            "name": comm_rule["name"],
            "calc_mode": comm_rule["calc_mode"],
            "rate_value": "15.5",
            "min_per_unit": None,
            "max_per_unit": None,
            "note": "更新佣金比例",
        },
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["rate_value"] == "15.5"

    orders_res = client.get("/api/orders", headers=headers, params={"store_id": store_id}).json()
    assert orders_res["total"] == 1
    detail = client.get(f"/api/orders/{orders_res['items'][0]['id']}", headers=headers).json()
    comm_line = next(b for b in detail["breakdown"] if b["category"] == "commission")
    assert comm_line["amount_original"] == "15.50"
