from datetime import UTC, date, datetime
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.main import create_app
from app.modules.orders.models import (
    FinanceTransaction,
    FulfillmentType,
    Order,
    OrderItem,
)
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

    # 8. Dashboard Overview: Cash Ledger is independent petty cash, so comprehensive_net_profit == settlement_profit
    ov = client.get(f"/api/dashboard/overview?period_month=2026-12&store_id={store_id}", headers=headers).json()
    assert ov["settlement_profit_cny"] == "74.00"
    assert ov["operating_expense_cny"] == "0.00"
    assert ov["comprehensive_net_profit_cny"] == "74.00"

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


def test_settlement_and_orders_exports(client_and_db):
    import csv
    import io

    from openpyxl import load_workbook

    client, SessionMaker = client_and_db

    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "password": "", "display_name": "管理员"},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "ExportStore", "client_id": "cid-exp", "api_key": "key-exp"},
    ).json()["id"]

    # Add FX rate (1 CNY = 10 RUB) and SKU-FBP, SKU-RFBS, SKU-FBO costs (leave SKU-NOCOST missing)
    for purpose in ("GOODS", "SERVICES"):
        r_res = client.post(
            "/api/exchange-rates",
            headers=headers,
            json={"rate_date": "2026-10-01", "currency": "CNY", "purpose": purpose, "rate_to_rub": "10.0"},
        )
        assert r_res.status_code in (200, 201)
    for sku, cost in (("SKU-FBP", "40.00"), ("SKU-RFBS", "30.00"), ("SKU-FBO", "20.00")):
        c_res = client.post(
            "/api/costs/versions",
            headers=headers,
            json={
                "store_id": store_id,
                "sku": sku,
                "unit_cost_cny": cost,
                "effective_from": "2026-10-01",
            },
        )
        assert c_res.status_code in (200, 201)

    with SessionMaker() as db:
        # FBP order with sale + all fee categories
        o_fbp = Order(
            store_id=store_id,
            posting_number="EXP-FBP-1",
            order_number="EXP-FBP",
            fulfillment_type=FulfillmentType.FBP,
            platform_status="delivered",
            ordered_date=date(2026, 11, 1),
            shipped_date=date(2026, 11, 2),
            delivered_date=date(2026, 11, 5),
            gross_sales_original=Decimal("1000.00"),
        )
        o_fbp.items.append(OrderItem(sku="SKU-FBP", product_name="P1", quantity=1, unit_price_original=Decimal("1000.00"), line_total_original=Decimal("1000.00")))
        # rFBS order
        o_rfbs = Order(
            store_id=store_id,
            posting_number="EXP-RFBS-1",
            order_number="EXP-RFBS",
            fulfillment_type=FulfillmentType.rFBS,
            platform_status="delivered",
            ordered_date=date(2026, 11, 1),
            shipped_date=date(2026, 11, 2),
            delivered_date=date(2026, 11, 6),
            gross_sales_original=Decimal("800.00"),
        )
        o_rfbs.items.append(OrderItem(sku="SKU-RFBS", product_name="P2", quantity=1, unit_price_original=Decimal("800.00"), line_total_original=Decimal("800.00")))
        # FBO order missing SKU cost
        o_fbo_missing = Order(
            store_id=store_id,
            posting_number="EXP-FBO-MISS",
            order_number="EXP-FBO-MISS",
            fulfillment_type=FulfillmentType.FBO,
            platform_status="delivered",
            ordered_date=date(2026, 11, 1),
            shipped_date=date(2026, 11, 2),
            delivered_date=date(2026, 11, 7),
            gross_sales_original=Decimal("500.00"),
        )
        o_fbo_missing.items.append(OrderItem(sku="SKU-NOCOST", product_name="P3", quantity=1, unit_price_original=Decimal("500.00"), line_total_original=Decimal("500.00")))
        # Earlier month order for 售后调整
        o_prev = Order(
            store_id=store_id,
            posting_number="EXP-PREV-1",
            order_number="EXP-PREV",
            fulfillment_type=FulfillmentType.rFBS,
            platform_status="delivered",
            ordered_date=date(2026, 10, 10),
            shipped_date=date(2026, 10, 11),
            delivered_date=date(2026, 10, 20),
            gross_sales_original=Decimal("600.00"),
        )
        o_prev.items.append(OrderItem(sku="SKU-RFBS", product_name="P2", quantity=1, unit_price_original=Decimal("600.00"), line_total_original=Decimal("600.00")))
        db.add_all([o_fbp, o_rfbs, o_fbo_missing, o_prev])
        db.flush()

        txs = [
            # EXP-FBP-1 accruals in 2026-11
            FinanceTransaction(store_id=store_id, external_id="e1", posting_number="EXP-FBP-1", accrual_date=date(2026, 11, 5), operation_type="OperationAgentDeliveredToCustomer", category="sale", is_store_level=False, currency="RUB", amount_original=Decimal("1000.00")),
            FinanceTransaction(store_id=store_id, external_id="e2", posting_number="EXP-FBP-1", accrual_date=date(2026, 11, 5), operation_type="type:commission", category="commission", is_store_level=False, currency="RUB", amount_original=Decimal("-150.00")),
            FinanceTransaction(store_id=store_id, external_id="e3", posting_number="EXP-FBP-1", accrual_date=date(2026, 11, 5), operation_type="Acquiring", category="acquiring", is_store_level=False, currency="RUB", amount_original=Decimal("-20.00")),
            FinanceTransaction(store_id=store_id, external_id="e4", posting_number="EXP-FBP-1", accrual_date=date(2026, 11, 5), operation_type="RfbsGlobalDelivery", category="logistics", is_store_level=False, currency="RUB", amount_original=Decimal("-100.00")),
            FinanceTransaction(store_id=store_id, external_id="e5", posting_number="EXP-FBP-1", accrual_date=date(2026, 11, 5), operation_type="RfbsGlobalPlatformConnectionService", category="electronic_service", is_store_level=False, currency="RUB", amount_original=Decimal("-15.00")),
            FinanceTransaction(store_id=store_id, external_id="e6", posting_number="EXP-FBP-1", accrual_date=date(2026, 11, 5), operation_type="RfbsGlobalIntermediaryService", category="contract_conclusion", is_store_level=False, currency="RUB", amount_original=Decimal("-5.00")),
            # EXP-RFBS-1 in 2026-11
            FinanceTransaction(store_id=store_id, external_id="e7", posting_number="EXP-RFBS-1", accrual_date=date(2026, 11, 6), operation_type="OperationAgentDeliveredToCustomer", category="sale", is_store_level=False, currency="RUB", amount_original=Decimal("800.00")),
            FinanceTransaction(store_id=store_id, external_id="e8", posting_number="EXP-RFBS-1", accrual_date=date(2026, 11, 6), operation_type="type:commission", category="commission", is_store_level=False, currency="RUB", amount_original=Decimal("-100.00")),
            # EXP-FBO-MISS in 2026-11 (missing cost)
            FinanceTransaction(store_id=store_id, external_id="e9", posting_number="EXP-FBO-MISS", accrual_date=date(2026, 11, 7), operation_type="OperationAgentDeliveredToCustomer", category="sale", is_store_level=False, currency="RUB", amount_original=Decimal("500.00")),
            # Pre-sale fee (销售前置费用)
            FinanceTransaction(store_id=store_id, external_id="e10", posting_number="EXP-PRESALE-1", accrual_date=date(2026, 11, 8), operation_type="Acquiring", category="acquiring", is_store_level=False, currency="RUB", amount_original=Decimal("-12.00")),
            # Cancel/return flow (取消退回流水)
            FinanceTransaction(store_id=store_id, external_id="e11", posting_number="EXP-RET-1", accrual_date=date(2026, 11, 9), operation_type="ReturnFlowLogistic", category="return_or_cancel", is_store_level=False, currency="RUB", amount_original=Decimal("-90.00")),
            # Post-sale adjustment (售后调整): had sale in 2026-10, compensation in 2026-11
            FinanceTransaction(store_id=store_id, external_id="e12", posting_number="EXP-PREV-1", accrual_date=date(2026, 10, 20), operation_type="OperationAgentDeliveredToCustomer", category="sale", is_store_level=False, currency="RUB", amount_original=Decimal("600.00")),
            FinanceTransaction(store_id=store_id, external_id="e13", posting_number="EXP-PREV-1", accrual_date=date(2026, 11, 10), operation_type="ItemCompensation", category="other", is_store_level=False, currency="RUB", amount_original=Decimal("50.00")),
            # Store-level ad fee (must NOT appear in 订单费用明细)
            FinanceTransaction(store_id=store_id, external_id="e14", posting_number=None, accrual_date=date(2026, 11, 11), operation_type="PayPerClick", category="advertising", is_store_level=True, currency="RUB", amount_original=Decimal("-300.00")),
        ]
        db.add_all(txs)
        db.flush()
        for o in (o_fbp, o_rfbs, o_fbo_missing, o_prev):
            compute_order_profit(db, o)
        db.commit()

    # Sync COGS for 2026-11
    cogs_res = client.post(
        "/api/settlement/cogs/sync",
        headers=headers,
        json={"store_id": store_id, "period_month": "2026-11"},
    )
    assert cogs_res.status_code == 200

    # 1. Verify 5-sheet Settlement Excel export
    from urllib.parse import unquote

    xlsx_res = client.get(
        f"/api/settlement/export.xlsx?period_month=2026-11&store_id={store_id}",
        headers=headers,
    )
    assert xlsx_res.status_code == 200
    assert "Lotmi_月度结算_ExportStore_2026-11.xlsx" in unquote(xlsx_res.headers["content-disposition"])
    wb = load_workbook(io.BytesIO(xlsx_res.content))
    assert wb.sheetnames == ["月度结算汇总", "订单费用明细", "应计分类汇总", "应计收支流水", "COGS成本凭证"]

    ws_cogs = wb["COGS成本凭证"]
    cogs_rows = list(ws_cogs.iter_rows(min_row=2, values_only=True))
    assert cogs_rows
    assert all(r[2] in {"销售扣减", "退货冲回", "成本调整"} for r in cogs_rows)
    assert all(r[6] in {"已锁定", "待补成本"} for r in cogs_rows)

    ws_main = wb["月度结算汇总"]
    main_rows = list(ws_main.iter_rows(min_row=1, values_only=True))
    assert main_rows[0] == ("指标", "数值", "币种 / 单位", "说明")
    assert "2026-11-01 至 2026-11-30" in str(main_rows[1][1])
    assert isinstance(main_rows[4][1], (int, float))

    ws_sum = wb["应计分类汇总"]
    sum_headers = list(ws_sum.iter_rows(min_row=1, max_row=1, values_only=True))[0]
    assert sum_headers == ("大类", "费用 / 收入项目", "笔数", "原币金额", "折算人民币")
    sum_rows = list(ws_sum.iter_rows(min_row=2, values_only=True))
    assert sum_rows[-1][0] == "合计（平台净结算）"
    assert any(r[0] == "销售收入" for r in sum_rows)
    assert any(r[0] == "平台佣金" for r in sum_rows)
    assert any(r[1] == "平台销售佣金" for r in sum_rows)
    assert any(r[0] == "推广和广告" for r in sum_rows)

    ws_tx = wb["应计收支流水"]
    tx_headers = list(ws_tx.iter_rows(min_row=1, max_row=1, values_only=True))[0]
    assert tx_headers == ("应计日期", "店铺", "订单号", "所属大类", "应计项目(中文)", "层级", "币种", "原币金额")
    tx_rows = list(ws_tx.iter_rows(min_row=2, values_only=True))
    assert len(tx_rows) == sum_rows[-1][2]
    assert all(r[3] in {"销售收入", "平台佣金", "配送服务", "推广和广告", "合作伙伴服务", "罚款", "其他应计项目"} for r in tx_rows)
    assert all(r[4] != "type:commission" for r in tx_rows)
    assert all(r[5] in {"订单级", "店铺级"} for r in tx_rows)

    ws = wb["订单费用明细"]
    rows_by_pnum = {}
    for r in ws.iter_rows(min_row=2, values_only=True):
        rows_by_pnum[r[0]] = r

    # 6 order-level postings, store-level ad NOT included
    assert len(rows_by_pnum) == 6
    fbp_row = rows_by_pnum["EXP-FBP-1"]
    assert fbp_row[1] == "销售已入账"
    assert fbp_row[3] == "FBP"
    assert fbp_row[4] == 1000.0   # 销售额
    assert fbp_row[5] == -150.0   # 佣金
    assert fbp_row[6] == -20.0    # 收单
    assert fbp_row[7] == -100.0   # 物流
    assert fbp_row[8] == -20.0    # 电子服务(-15) + 合同订立(-5)
    assert fbp_row[10] == -290.0  # 费用合计
    assert fbp_row[11] == 710.0   # 订单净额 RUB
    assert fbp_row[12] == 71.0    # 订单净额 CNY (10.0 rate)
    assert fbp_row[13] == 40.0    # FBP 采购成本 CNY
    assert fbp_row[14] == 31.0    # 直接利润 CNY

    assert rows_by_pnum["EXP-RFBS-1"][13] == 30.0  # rFBS COGS included
    # Missing cost must be blank (None), never 0
    fbo_miss_row = rows_by_pnum["EXP-FBO-MISS"]
    assert fbo_miss_row[3] == "FBO"
    assert fbo_miss_row[13] is None
    assert fbo_miss_row[14] is None
    assert "缺SKU成本" in fbo_miss_row[15]

    assert rows_by_pnum["EXP-PRESALE-1"][1] == "销售前置费用"
    assert rows_by_pnum["EXP-PRESALE-1"][13] is None
    assert rows_by_pnum["EXP-PRESALE-1"][14] == -1.2

    assert rows_by_pnum["EXP-RET-1"][1] == "取消退回流水"
    assert rows_by_pnum["EXP-PREV-1"][1] == "售后调整"
    assert rows_by_pnum["EXP-PREV-1"][14] == 5.0

    # 2. Verify Orders CSV export has fee breakdown, FX rates, and SKU details
    csv_res = client.get(
        f"/api/orders/export.csv?store_id={store_id}&date_axis=delivered&date_from=2026-11-01&date_to=2026-11-30",
        headers=headers,
    )
    assert csv_res.status_code == 200
    reader = csv.DictReader(io.StringIO(csv_res.content.decode("utf-8-sig")))
    csv_rows = {r["订单号"]: r for r in reader}
    assert "EXP-FBP-1" in csv_rows
    r_fbp = csv_rows["EXP-FBP-1"]
    assert r_fbp["SKU明细"] == "SKU-FBP x1"
    assert r_fbp["生命周期"] == "已签收"
    assert r_fbp["汇率(1CNY=RUB)"] == "10"
    assert "数据完整度" not in r_fbp
    assert "SERVICES汇率(1CNY=RUB)" not in r_fbp
    assert r_fbp["平台费用合计(原币)"] == "290.00"
    assert r_fbp["销售佣金(原币)"] == "150.00"
    assert r_fbp["收单业务(原币)"] == "20.00"
    assert r_fbp["物流配送(原币)"] == "100.00"
    assert r_fbp["电子服务(原币)"] == "15.00"
    assert r_fbp["合同订立(原币)"] == "5.00"
    assert r_fbp["取消/退货(原币)"] == "0.00"
    assert r_fbp["其他费用(原币)"] == "0.00"
    assert r_fbp["平台费用(CNY)"] == "29.00"
    assert r_fbp["订单毛利(CNY)"] == "31.00"

    # 3. Verify Orders Excel (.xlsx) export styling & gross profit columns
    orders_xlsx_res = client.get(
        f"/api/orders/export.xlsx?store_id={store_id}&date_axis=delivered&date_from=2026-11-01&date_to=2026-11-30",
        headers=headers,
    )
    assert orders_xlsx_res.status_code == 200
    assert "Lotmi_订单毛利_ExportStore_签收日_2026-11-01_至_2026-11-30_全部订单.xlsx" in unquote(
        orders_xlsx_res.headers["content-disposition"]
    )
    orders_wb = load_workbook(io.BytesIO(orders_xlsx_res.content))
    assert orders_wb.sheetnames == ["订单毛利明细"]
    ows = orders_wb["订单毛利明细"]
    assert ows.freeze_panes == "C2"
    assert ows.auto_filter.ref is not None
    assert ows.cell(row=1, column=1).fill.start_color.rgb == "000B2A3A"
    o_headers = [ows.cell(row=1, column=c).value for c in range(1, ows.max_column + 1)]
    assert "订单毛利(CNY)" in o_headers
    assert "订单毛利率(%)" in o_headers
    assert "净利润(CNY)" not in o_headers
    assert "销售额(原币)" not in o_headers
    o_rows = {
        ows.cell(row=r, column=2).value: [ows.cell(row=r, column=c).value for c in range(1, ows.max_column + 1)]
        for r in range(2, ows.max_row + 1)
    }
    assert o_rows["EXP-FBP-1"][o_headers.index("订单毛利(CNY)")] == 31.0
    assert o_rows["EXP-FBP-1"][o_headers.index("订单毛利率(%)")] == 31.0
    assert o_rows["EXP-FBO-MISS"][o_headers.index("订单毛利(CNY)")] is None


def test_settlement_sync_cross_month_and_cogs_paging(client_and_db, monkeypatch) -> None:
    client, SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "管理员", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    store_res = client.post(
        "/api/stores",
        json={"name": "SettleSyncStore", "client_id": "cs-sync-1", "api_key": "k-sync"},
        headers=headers,
    )
    assert store_res.status_code == 201
    store_id = store_res.json()["id"]

    # Seed SKU cost + November accrual transaction + cross-month December payout
    cost_res = client.post(
        "/api/costs/versions",
        json={
            "store_id": store_id,
            "sku": "SKU-SYNC-1",
            "effective_from": "2026-10-01",
            "unit_cost_cny": "30.00",
        },
        headers=headers,
    )
    assert cost_res.status_code in (200, 201)
    with SessionMaker() as db:
        o_sync = Order(
            store_id=store_id,
            posting_number="SYNC-POST-1",
            fulfillment_type=FulfillmentType.rFBS,
            platform_status="delivered",
            market_country="RU",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_at=datetime(2026, 11, 20, 10, 0, tzinfo=UTC),
            shipped_at=datetime(2026, 11, 21, 10, 0, tzinfo=UTC),
            delivered_at=datetime(2026, 11, 25, 10, 0, tzinfo=UTC),
            ordered_date=date(2026, 11, 20),
            shipped_date=date(2026, 11, 21),
            delivered_date=date(2026, 11, 25),
            gross_sales_original=Decimal("1000.00"),
        )
        o_sync.items.append(
            OrderItem(
                sku="SKU-SYNC-1",
                product_name="同步测试品",
                quantity=1,
                unit_price_original=Decimal("1000.00"),
                line_total_original=Decimal("1000.00"),
            )
        )
        db.add(o_sync)
        db.flush()
        db.add_all([
            FinanceTransaction(
                store_id=store_id,
                external_id="sync-tx-sale",
                accrual_date=date(2026, 11, 25),
                posting_number="SYNC-POST-1",
                operation_type="OperationAgentDeliveredToCustomer",
                operation_name="销售收入",
                category="sale",
                is_store_level=False,
                currency="RUB",
                amount_original=Decimal("1000.00"),
            ),
            FinanceTransaction(
                store_id=store_id,
                external_id="sync-tx-comm",
                accrual_date=date(2026, 11, 25),
                posting_number="SYNC-POST-1",
                operation_type="type:commission",
                operation_name="平台佣金",
                category="commission",
                is_store_level=False,
                currency="RUB",
                amount_original=Decimal("-150.00"),
            ),
            FinanceTransaction(
                store_id=store_id,
                external_id="sync-tx-logi",
                accrual_date=date(2026, 11, 25),
                posting_number="SYNC-POST-1",
                operation_type="Logistic",
                operation_name="物流配送",
                category="logistics",
                is_store_level=False,
                currency="RUB",
                amount_original=Decimal("-100.00"),
            ),
            FinanceTransaction(
                store_id=store_id,
                external_id="sync-tx-ads",
                accrual_date=date(2026, 11, 28),
                posting_number=None,
                operation_type="PayPerClick",
                operation_name="点击付费推广",
                category="advertising",
                is_store_level=True,
                currency="RUB",
                amount_original=Decimal("-50.00"),
            ),
        ])
        db.commit()

    cogs_sync = client.post(
        "/api/settlement/cogs/sync",
        json={"store_id": store_id, "period_month": "2026-11"},
        headers=headers,
    )
    assert cogs_sync.status_code == 200

    # Mock LotmiSellerApi platform calls
    from app.platform.seller_api import LotmiSellerApi

    async def fake_cf(self, start, end):
        return {
            "cash_flows": [
                {
                    "period": {"begin": "2026-11-01T00:00:00Z", "end": "2026-11-30T23:59:59Z"},
                    "currency_code": "RUB",
                    "begin_balance_amount": "100.00",
                    "orders_amount": "1000.00",
                    "commission_amount": "-150.00",
                    "services_amount": "-50.00",
                    "money_transfer": "-800.00",
                    "end_balance_amount": "100.00",
                }
            ],
            "details": [],
        }

    async def fake_payout(self, start, end):
        return date(2026, 11, 29), Decimal("800.00"), {"total": {"payments": -800}}

    async def fake_realization(self, year, month, contract_currency="RUB"):
        return {
            "currency": "RUB",
            "rows": [
                {
                    "report_number": "RL-2026-11",
                    "posting_number": "SYNC-POST-1",
                    "sold_qty": 1,
                    "returned_qty": 0,
                    "seller_price": Decimal("1000.00"),
                    "net_accrual": Decimal("860.00"),
                }
            ],
        }

    monkeypatch.setattr(LotmiSellerApi, "list_cash_flow_statements", fake_cf)
    monkeypatch.setattr(LotmiSellerApi, "find_payout_in_window", fake_payout)
    monkeypatch.setattr(LotmiSellerApi, "fetch_realization_report", fake_realization)

    sync_res = client.post(
        "/api/settlement/sync",
        json={"store_id": store_id, "period_month": "2026-11"},
        headers=headers,
    )
    assert sync_res.status_code == 200
    assert sync_res.json()["statements_synced"] == 1
    assert sync_res.json()["payouts_synced"] == 1
    assert sync_res.json()["realization_lines_synced"] == 1

    # Confirm CNY on synced payout and also create a Dec 3 payout reassigned to 2026-11
    payouts = client.get(f"/api/settlement/payouts?store_id={store_id}&period_month=2026-11", headers=headers).json()
    assert len(payouts) == 1
    p_id = payouts[0]["id"]
    assert client.patch(f"/api/settlement/payouts/{p_id}", json={"confirmed_cny": "80.00"}, headers=headers).status_code == 200

    # Re-run sync -> must preserve confirmed_cny="80.00"
    assert client.post("/api/settlement/sync", json={"store_id": store_id, "period_month": "2026-11"}, headers=headers).status_code == 200
    payouts_after = client.get(f"/api/settlement/payouts?store_id={store_id}&period_month=2026-11", headers=headers).json()
    assert payouts_after[0]["confirmed_cny"] == "80.00"

    # Cross-month payout (Dec 3 -> reassigned to 2026-11)
    dec_payout = client.post(
        "/api/settlement/payouts",
        json={
            "store_id": store_id,
            "payout_date": "2026-12-03",
            "settlement_month": "2026-11",
            "currency": "RUB",
            "amount_original": "200.00",
            "confirmed_cny": "20.00",
        },
        headers=headers,
    )
    assert dec_payout.status_code == 201

    monthly = client.get(f"/api/settlement/monthly?store_id={store_id}&period_month=2026-11", headers=headers).json()
    # Weighted rate: (800 + 200) / (80 + 20) = 10
    assert monthly["fx_rate_used"] == "10"
    assert monthly["fx_rate_source"] == "weighted_payout"
    assert monthly["confirmed_payout_cny"] == "100.00"
    assert monthly["realization_diff"]["accrual_order_net_total"] == "850.00"
    assert monthly["realization_diff"]["diff_amount"] == "10.00"
    assert len(monthly["realization_diff"]["top_diffs"]) == 1
    assert len(monthly["accrual_drilldown"]) == 3
    assert len(monthly["checklist"]) == 5
    checklist_map = {item["key"]: item["status"] for item in monthly["checklist"]}
    assert checklist_map["cash_flow"] == "ok"
    assert checklist_map["realization"] == "ok"

    # COGS paged + filtered endpoint
    cogs_page = client.get(
        f"/api/settlement/cogs?store_id={store_id}&period_month=2026-11&search=SYNC-POST-1&status=locked&page=1&page_size=10",
        headers=headers,
    )
    assert cogs_page.status_code == 200
    assert cogs_page.json()["total"] == 1
    assert cogs_page.json()["items"][0]["sku"] == "SKU-SYNC-1"

    # Import Ozon Payments XLSX matching 2026-11-29 payout (update confirmed_cny from 80.00 -> 113.28)
    import io as _io

    from openpyxl import Workbook as _Wb

    wb = _Wb()
    ws = wb.active
    ws.title = "Payments"
    ws.append(["Period: 01.11.2026-30.11.2026"])
    ws.append(["Payment type", "Amount, CNY", "Payment status", "Planned payment date", "Date of payment transfer", "Additional"])
    ws.append(["Other payments", "113.28 ¥", "Paid", "30.11.2026", "29.11.2026", "LianLian"])
    ws.append(["Other payments", "99.00 ¥", "Paid", "05.12.2026", "05.12.2026", "LianLian"])
    buf = _io.BytesIO()
    wb.save(buf)

    async def fake_balance_single(self, start, end):
        if start == date(2026, 12, 5):
            return {"total": {"payments": [{"currency_code": "RUB", "value": -990.0}]}}
        return {"total": {"payments": [{"currency_code": "RUB", "value": 0}]}}

    monkeypatch.setattr(LotmiSellerApi, "get_finance_balance", fake_balance_single)

    imp = client.post(
        "/api/settlement/payouts/import-xlsx",
        data={"store_id": store_id},
        files={"file": ("payments.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=headers,
    )
    assert imp.status_code == 200
    assert imp.json()["matched_count"] == 2
    assert len(imp.json()["unmatched_items"]) == 0
    payouts_imported = client.get(f"/api/settlement/payouts?store_id={store_id}&period_month=2026-11", headers=headers).json()
    matched_p = next(p for p in payouts_imported if p["payout_date"] == "2026-11-29")
    assert matched_p["confirmed_cny"] == "113.28"
    dec_reassigned = next(p for p in payouts_imported if p["payout_date"] == "2026-12-05")
    assert dec_reassigned["confirmed_cny"] == "99.00"
    assert dec_reassigned["settlement_month"] == "2026-11"
    assert dec_reassigned["amount_original"] == "990.00"


def test_settlement_fee_ratios_and_accrual_transactions_drilldown(client_and_db):
    client, SessionMaker = client_and_db

    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "管理员", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "费率测试店", "client_id": "60001", "api_key": "k-60001"},
    ).json()["id"]

    with SessionMaker() as db:
        o1 = Order(
            store_id=store_id,
            posting_number="60001-001",
            fulfillment_type=FulfillmentType.FBS,
            platform_status="delivered",
            market_country="RU",
            original_currency="RUB",
            contract_currency="CNY",
            ordered_at=datetime(2026, 10, 5, 10, 0, tzinfo=UTC),
            ordered_date=date(2026, 10, 5),
            delivered_date=date(2026, 10, 8),
            gross_sales_original=Decimal("2000.00"),
        )
        o1.items.append(
            OrderItem(
                sku="SKU-FEE-1",
                product_name="费率测试商品",
                quantity=2,
                unit_price_original=Decimal("1000.00"),
                line_total_original=Decimal("2000.00"),
            )
        )
        db.add(o1)
        db.flush()

        # 2026-10: sales_and_returns = 2000.00; fees = -300 (comm) - 100 (ads store) - 50 (delivery) = -450 (22.50%)
        db.add_all([
            FinanceTransaction(
                store_id=store_id, external_id="f-s1", posting_number="60001-001",
                accrual_date=date(2026, 10, 8), operation_type="type:sale", operation_name="Sale",
                category="sale", is_store_level=False, currency="RUB", amount_original=Decimal("2000.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="f-c1", posting_number="60001-001",
                accrual_date=date(2026, 10, 8), operation_type="type:commission", operation_name="Commission",
                category="commission", is_store_level=False, currency="RUB", amount_original=Decimal("-300.00"),
                item_sku=None,
            ),
            FinanceTransaction(
                store_id=store_id, external_id="f-d1", posting_number="60001-001",
                accrual_date=date(2026, 10, 9), operation_type="Logistic", operation_name="Logistic",
                category="logistics", is_store_level=False, currency="RUB", amount_original=Decimal("-50.00"),
                item_sku="SKU-FEE-1", item_quantity=2,
            ),
            FinanceTransaction(
                store_id=store_id, external_id="f-a1", posting_number=None,
                accrual_date=date(2026, 10, 10), operation_type="PayPerClick", operation_name="PayPerClick",
                category="advertising", is_store_level=True, currency="RUB", amount_original=Decimal("-100.00"),
            ),
            # 2026-09: zero/negative revenue month -> fee_rate_pct must be None
            FinanceTransaction(
                store_id=store_id, external_id="f-s0", posting_number="60001-000",
                accrual_date=date(2026, 9, 15), operation_type="type:sale", operation_name="Return",
                category="sale", is_store_level=False, currency="RUB", amount_original=Decimal("-100.00"),
            ),
            FinanceTransaction(
                store_id=store_id, external_id="f-a0", posting_number=None,
                accrual_date=date(2026, 9, 16), operation_type="PayPerClick", operation_name="PayPerClick",
                category="advertising", is_store_level=True, currency="RUB", amount_original=Decimal("-80.00"),
            ),
        ])
        db.commit()

    # 1. Verify Decimal fee_rate_pct in 2026-10
    m10 = client.get(f"/api/settlement/monthly?period_month=2026-10&store_id={store_id}", headers=headers).json()
    pa10 = m10["platform_accrual"]
    assert pa10["total_fees"] == "-450.00"
    assert pa10["total_fee_rate_pct"] == "22.50"
    group_map = {g["key"]: g for g in pa10["fee_groups"]}
    assert group_map["commission"]["fee_rate_pct"] == "15.00"
    assert group_map["promotion_and_ads"]["fee_rate_pct"] == "5.00"
    assert group_map["delivery_services"]["fee_rate_pct"] == "2.50"
    assert group_map["partner_services"]["fee_rate_pct"] == "0.00"
    drill_map = {(d["group_key"], d["operation_type"], d["scope"]): d for d in m10["accrual_drilldown"]}
    assert drill_map[("commission", "type:commission", "order")]["fee_rate_pct"] == "15.00"
    assert drill_map[("promotion_and_ads", "PayPerClick", "store")]["fee_rate_pct"] == "5.00"

    # 2. Verify null when sales_and_returns <= 0 (2026-09)
    m09 = client.get(f"/api/settlement/monthly?period_month=2026-09&store_id={store_id}", headers=headers).json()
    pa09 = m09["platform_accrual"]
    assert pa09["sales_and_returns"] == "-100.00"
    assert pa09["total_fee_rate_pct"] is None
    assert all(g["fee_rate_pct"] is None for g in pa09["fee_groups"])
    assert all(d["fee_rate_pct"] is None for d in m09["accrual_drilldown"])

    # 3. Verify GET /api/settlement/accrual-transactions filtering, SKU search & pagination
    all_fees = client.get(
        f"/api/settlement/accrual-transactions?period_month=2026-10&store_id={store_id}&page=1&page_size=2",
        headers=headers,
    )
    assert all_fees.status_code == 200
    all_json = all_fees.json()
    assert all_json["total"] == 3
    assert all_json["total_amount_original"] == "-450.00"
    assert len(all_json["items"]) == 2

    # Filter by group_key + operation_type + scope
    ads_res = client.get(
        f"/api/settlement/accrual-transactions?period_month=2026-10&store_id={store_id}&group_key=promotion_and_ads&operation_type=PayPerClick&scope=store",
        headers=headers,
    ).json()
    assert ads_res["total"] == 1
    assert ads_res["total_amount_original"] == "-100.00"
    assert ads_res["items"][0]["operation_type_name"] == "按点击付费"

    # Search by SKU matches both Logistic (item_sku set) AND Commission (item_sku=None, linked via OrderItem.sku)
    sku_res = client.get(
        f"/api/settlement/accrual-transactions?period_month=2026-10&store_id={store_id}&search=SKU-FEE-1",
        headers=headers,
    ).json()
    assert sku_res["total"] == 2
    assert sku_res["total_amount_original"] == "-350.00"
    comm_row = next(it for it in sku_res["items"] if it["operation_type"] == "type:commission")
    assert comm_row["order_skus"] == ["SKU-FEE-1"]
    assert comm_row["operation_type_name"] == "平台销售佣金"

    # Search by posting_number
    post_res = client.get(
        f"/api/settlement/accrual-transactions?period_month=2026-10&store_id={store_id}&group_key=commission&search=60001-001",
        headers=headers,
    ).json()
    assert post_res["total"] == 1
    assert post_res["items"][0]["amount_original"] == "-300.00"


def test_ledger_excel_export_3_sheets_and_chinese_labels(client_and_db):
    import io

    from openpyxl import load_workbook

    client, _SessionMaker = client_and_db
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "管理员", "password": ""},
    ).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "STARXI测试店", "client_id": "70001", "api_key": "k-70001"},
    ).json()["id"]

    # Create inflow (reserve), operating expense, purchase payment, and one reversed entry
    assert (
        client.post(
            "/api/ledger",
            headers=headers,
            json={
                "store_id": store_id,
                "business_date": "2026-12-01",
                "direction": "inflow",
                "category": "备用金拨入",
                "amount_cny": "1000.00",
                "note": "初始备用金",
            },
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/ledger",
            headers=headers,
            json={
                "store_id": store_id,
                "business_date": "2026-12-02",
                "direction": "outflow",
                "category": "物流运费",
                "amount_cny": "120.50",
                "note": "头程物流",
            },
        ).status_code
        == 201
    )
    pur = client.post(
        "/api/ledger",
        headers=headers,
        json={
            "store_id": store_id,
            "business_date": "2026-12-03",
            "direction": "outflow",
            "category": "采购费用",
            "amount_cny": "300.00",
            "order_ref": "70001-001",
            "vendor_platform": "1688",
            "purchase_ref": "PO-998",
        },
    )
    assert pur.status_code == 201

    rev_target = client.post(
        "/api/ledger",
        headers=headers,
        json={
            "store_id": store_id,
            "business_date": "2026-12-04",
            "direction": "outflow",
            "category": "日常杂费",
            "amount_cny": "50.00",
        },
    )
    assert rev_target.status_code == 201
    assert client.post(f"/api/ledger/{rev_target.json()['id']}/reverse", headers=headers).status_code == 201

    # Export Excel
    res = client.get(
        f"/api/ledger/export.xlsx?store_id={store_id}&date_from=2026-12-01&date_to=2026-12-31",
        headers=headers,
    )
    assert res.status_code == 200
    assert "filename*=UTF-8''" in res.headers.get("content-disposition", "")
    assert res.content.startswith(b"PK")

    wb = load_workbook(io.BytesIO(res.content))
    assert wb.sheetnames == ["资金账本汇总", "分类收支汇总", "资金账本流水"]

    # Sheet 1 verification: summary totals
    ws1 = wb["资金账本汇总"]
    s1_map = {ws1.cell(row=r, column=1).value: ws1.cell(row=r, column=2).value for r in range(2, ws1.max_row + 1)}
    assert s1_map["统计店铺"] == "STARXI测试店"
    assert s1_map["资金总流入"] == pytest.approx(1050.0)  # 1000 reserve + 50 reversal inflow
    assert s1_map["其中：备用金拨入（净额）"] == pytest.approx(1000.0)
    assert s1_map["其中：其他收入与返还（净额）"] == pytest.approx(0.0)
    assert s1_map["资金总流出"] == pytest.approx(470.5)  # 120.5 + 300 + 50
    assert s1_map["其中：站外运营支出（净额）"] == pytest.approx(120.5)
    assert s1_map["其中：采购货款支出（净额）"] == pytest.approx(300.0)
    assert s1_map["当前资金净余额"] == pytest.approx(579.5)

    # Sheet 2 verification: category breakdown & collapsible outline
    ws2 = wb["分类收支汇总"]
    cat_vals = [ws2.cell(row=r, column=2).value for r in range(2, ws2.max_row + 1)]
    assert "备用金拨入" in cat_vals
    assert "采购费用" in cat_vals
    assert "物流运费" in cat_vals
    # Reversed 日常杂费 nets to 0 and is excluded from category summary
    assert "日常杂费" not in cat_vals

    # Sheet 3 verification: Chinese entry_type labels, currency format, strikethrough on reversed row
    ws3 = wb["资金账本流水"]
    entry_types_col = [ws3.cell(row=r, column=4).value for r in range(2, ws3.max_row)]
    assert "备用金拨入" in entry_types_col
    assert "运营支出" in entry_types_col
    assert "采购货款" in entry_types_col
    for raw_enum in ("operating_expense", "purchase_payment", "reserve_transfer", "other_income"):
        assert raw_enum not in entry_types_col

    assert ws3.cell(row=2, column=6).number_format == "¥#,##0.00;[RED]-¥#,##0.00;-"
    assert ws3.cell(row=ws3.max_row, column=1).value == "合计"
    assert ws3.cell(row=ws3.max_row, column=6).value == pytest.approx(579.5)

    reversed_rows = [r for r in range(2, ws3.max_row) if ws3.cell(row=r, column=10).value == "已冲销"]
    assert len(reversed_rows) == 1
    assert ws3.cell(row=reversed_rows[0], column=6).font.strike is True
