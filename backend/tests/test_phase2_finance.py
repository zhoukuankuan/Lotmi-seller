from datetime import UTC, date, datetime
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


def test_phase2_settlement_cogs_period_lock_ledger_and_dashboard(client_and_db):
    client, SessionMaker = client_and_db

    # 1. Setup admin & store
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "管理员", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "结算测试店", "client_id": "50001", "api_key": "k-50001"},
    ).json()["id"]

    # Add reference rates & SKU cost for SKU-1 (leave SKU-2 missing cost to test coverage badge)
    for purpose in ("GOODS", "SERVICES"):
        client.post(
            "/api/exchange-rates",
            headers=headers,
            json={"rate_date": "2026-12-01", "currency": "CNY", "purpose": purpose, "rate_to_rub": "10.0"},
        )
    client.post(
        "/api/costs/versions",
        headers=headers,
        json={"store_id": store_id, "sku": "SKU-1", "unit_cost_cny": "30.00", "effective_from": "2026-12-01"},
    )

    # Seed 2 orders & accrual transactions in 2026-12
    with SessionMaker() as db:
        o1 = Order(
            store_id=store_id,
            posting_number="50001-001",
            fulfillment_type=FulfillmentType.FBS,
            platform_status="delivered",
            market_country="RU",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_at=datetime(2026, 12, 3, 10, 0, tzinfo=UTC),
            shipped_at=datetime(2026, 12, 4, 10, 0, tzinfo=UTC),
            delivered_at=datetime(2026, 12, 8, 10, 0, tzinfo=UTC),
            ordered_date=date(2026, 12, 3),
            shipped_date=date(2026, 12, 4),
            delivered_date=date(2026, 12, 8),
            gross_sales_original=Decimal("1000.00"),
        )
        o1.items.append(
            OrderItem(
                sku="SKU-1",
                product_name="盈利爆款",
                quantity=1,
                unit_price_original=Decimal("1000.00"),
                line_total_original=Decimal("1000.00"),
            )
        )
        o2 = Order(
            store_id=store_id,
            posting_number="50001-002",
            fulfillment_type=FulfillmentType.FBS,
            platform_status="returned",
            market_country="RU",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_at=datetime(2026, 12, 5, 10, 0, tzinfo=UTC),
            shipped_at=datetime(2026, 12, 6, 10, 0, tzinfo=UTC),
            ordered_date=date(2026, 12, 5),
            shipped_date=date(2026, 12, 6),
            gross_sales_original=Decimal("500.00"),
        )
        o2.items.append(
            OrderItem(
                sku="SKU-2",
                product_name="缺成本退货款",
                quantity=1,
                unit_price_original=Decimal("500.00"),
                line_total_original=Decimal("500.00"),
            )
        )
        db.add_all([o1, o2])
        db.flush()

        # Accruals: o1 sale +1000 RUB, commission -150 RUB; store-level ad -50 RUB; o2 sale +500 RUB
        db.add_all([
            FinanceTransaction(
                store_id=store_id, external_id="t1", posting_number="50001-001",
                accrual_date=date(2026, 12, 8), operation_type="sale", operation_name="Sale",
                category="sale", is_store_level=False, currency="RUB", amount_original=Decimal("1000.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="t2", posting_number="50001-001",
                accrual_date=date(2026, 12, 8), operation_type="comm", operation_name="Commission",
                category="commission", is_store_level=False, currency="RUB", amount_original=Decimal("-150.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="t3", posting_number=None,
                accrual_date=date(2026, 12, 10), operation_type="ads", operation_name="CPC Ads",
                category="advertising", is_store_level=True, currency="RUB", amount_original=Decimal("-50.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="t4", posting_number="50001-002",
                accrual_date=date(2026, 12, 11), operation_type="sale", operation_name="Sale",
                category="sale", is_store_level=False, currency="RUB", amount_original=Decimal("500.00"),
            ),
        ])
        db.flush()
        compute_order_profit(db, o1)
        compute_order_profit(db, o2)
        db.commit()

    # 2. Sync COGS vouchers for 2026-12 -> 1 locked (SKU-1 = 30 CNY) + 1 pending_cost (SKU-2)
    cogs_res = client.post(
        "/api/settlement/cogs/sync",
        headers=headers,
        json={"store_id": store_id, "period_month": "2026-12"},
    )
    assert cogs_res.status_code == 200
    assert cogs_res.json()["created"] == 2

    # 3. Record actual payout with idempotency_key (1000 RUB -> 80 CNY => weighted rate 12.5)
    p1 = client.post(
        "/api/settlement/payouts",
        headers=headers,
        json={
            "store_id": store_id,
            "payout_date": "2026-12-15",
            "currency": "RUB",
            "amount_original": "1000.00",
            "confirmed_cny": "80.00",
            "idempotency_key": "idem-payout-1",
        },
    )
    assert p1.status_code == 201
    assert p1.json()["comparison_rate"] == "12.5"
    # Duplicate idempotency_key returns existing record cleanly
    p1_dup = client.post(
        "/api/settlement/payouts",
        headers=headers,
        json={
            "store_id": store_id,
            "payout_date": "2026-12-15",
            "currency": "RUB",
            "amount_original": "1000.00",
            "confirmed_cny": "80.00",
            "idempotency_key": "idem-payout-1",
        },
    )
    assert p1_dup.json()["id"] == p1.json()["id"]

    # 4. Cash-flow statement identity check: 0 + 1300 - 1000 = 300 => balanced!
    st_res = client.post(
        "/api/settlement/statements",
        headers=headers,
        json={
            "store_id": store_id,
            "period_begin": "2026-12-01",
            "period_end": "2026-12-15",
            "currency": "RUB",
            "begin_balance": "0",
            "accrued_amount": "1300",
            "payout_amount": "1000",
            "end_balance": "300",
        },
    )
    assert st_res.status_code == 201
    assert st_res.json()["is_balanced"] is True

    # 5. Monthly settlement summary uses weighted payout rate 12.5
    # Net accrual = 1500 - 150 - 50 = 1300 RUB / 12.5 = 104.00 CNY; Accounted COGS = 30.00 CNY => Settlement Net Profit = 74.00 CNY
    m_res = client.get(f"/api/settlement/monthly?period_month=2026-12&store_id={store_id}", headers=headers).json()
    assert m_res["fx_rate_source"] == "weighted_payout"
    assert m_res["fx_rate_used"] == "12.5"
    assert m_res["net_accrual_cny"] == "104.00"
    assert m_res["accounted_cogs_cny"] == "30.00"
    assert m_res["settlement_net_profit_cny"] == "74.00"
    assert m_res["pending_cost_entries"] == 1
    assert m_res["order_coverage_pct"] == "50.0"

    # 6. Period Lock protects COGS sync from rewriting closed month
    lock_res = client.post(
        "/api/settlement/lock",
        headers=headers,
        json={"store_id": store_id, "period_month": "2026-12"},
    )
    assert lock_res.status_code == 200
    assert lock_res.json()["is_locked"] is True
    blocked_sync = client.post(
        "/api/settlement/cogs/sync",
        headers=headers,
        json={"store_id": store_id, "period_month": "2026-12"},
    ).json()
    assert blocked_sync["skipped_locked"] == 1

    # Settlement 3-sheet Excel export
    xlsx_res = client.get(f"/api/settlement/export.xlsx?period_month=2026-12&store_id={store_id}", headers=headers)
    assert xlsx_res.status_code == 200
    assert xlsx_res.content.startswith(b"PK")

    # 7. Cash Ledger: operating_expense 10 CNY + purchase_payment 500 CNY + reversal test
    op_entry = client.post(
        "/api/ledger",
        headers=headers,
        json={
            "store_id": store_id,
            "business_date": "2026-12-12",
            "direction": "outflow",
            "entry_type": "operating_expense",
            "category": "办公软件订阅",
            "amount_cny": "10.00",
        },
    )
    assert op_entry.status_code == 201
    pur_entry = client.post(
        "/api/ledger",
        headers=headers,
        json={
            "store_id": store_id,
            "business_date": "2026-12-12",
            "direction": "outflow",
            "entry_type": "purchase_payment",
            "category": "1688 采购货款",
            "amount_cny": "500.00",
        },
    )
    assert pur_entry.status_code == 201

    # Reverse purchase_payment -> net balance adjusts cleanly
    rev_res = client.post(f"/api/ledger/{pur_entry.json()['id']}/reverse", headers=headers)
    assert rev_res.status_code == 201

    # 8. Dashboard Overview: comprehensive_net_profit = 74.00 - 10.00 = 64.00 (purchase_payment NEVER deducted!)
    ov = client.get(f"/api/dashboard/overview?period_month=2026-12&store_id={store_id}", headers=headers).json()
    assert ov["settlement_profit_cny"] == "74.00"
    assert ov["operating_expense_cny"] == "10.00"
    assert ov["comprehensive_net_profit_cny"] == "64.00"

    # 9. SKU Unit Economics detects high-return SKU-2
    sku_res = client.get(f"/api/dashboard/sku-economics?store_id={store_id}", headers=headers).json()
    assert sku_res["total_skus"] == 2
    assert sku_res["high_return_sku_count"] == 1

    # 10. Ledger SQL summary properly nets reversed purchase_payment to 0.00
    ledger_sum = client.get(f"/api/ledger?store_id={store_id}", headers=headers).json()["summary"]
    assert ledger_sum["purchase_payment_cny"] == "0.00"
    assert ledger_sum["operating_expense_cny"] == "10.00"
    assert ledger_sum["net_balance_cny"] == "-10.00"

    # 11. Layer 1 raw document gzip compression + SHA-256 deduplication
    from app.modules.sync.service import archive_raw_document, read_raw_document_text

    with SessionMaker() as db:
        big_payload = '{"postings": [' + ','.join(['{"id": 1, "name": "Lotmi Item"}'] * 100) + ']}'
        d1 = archive_raw_document(
            db,
            store_id=store_id,
            sync_run_id=None,
            doc_type="fbs_postings",
            source_endpoint="/v4/posting/fbs/list",
            payload_text=big_payload,
            business_day=date(2026, 12, 10),
        )
        db.flush()
        d2 = archive_raw_document(
            db,
            store_id=store_id,
            sync_run_id=None,
            doc_type="fbs_postings",
            source_endpoint="/v4/posting/fbs/list",
            payload_text=big_payload,
            business_day=date(2026, 12, 10),
        )
        assert d1.id == d2.id
        assert d1.is_compressed is True
        assert len(d1.payload_text) < len(big_payload) * 0.3
        assert read_raw_document_text(d1) == big_payload
