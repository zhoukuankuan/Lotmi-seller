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
from app.modules.sync.service import import_delivery_evidence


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

        from app.modules.stores.models import Store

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

    from app.modules.stores.models import Store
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

    from app.modules.stores.models import Store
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
