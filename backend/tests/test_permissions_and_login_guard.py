from datetime import date, timedelta
from decimal import Decimal

from app.core.time_utils import utcnow
from app.modules.auth.models import User
from app.modules.ledger.models import CashLedgerEntry, LedgerDirection, LedgerEntryType
from app.modules.orders.models import (
    CompletenessStatus,
    FulfillmentType,
    LifecycleStage,
    Order,
    OrderItem,
    OrderProfitSnapshot,
)
from tests.test_phase1_core import client_and_db  # noqa: F401


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_four_roles_matrix_store_scope_and_default_store(client_and_db):  # noqa: F811
    client, SessionMaker = client_and_db

    # 1. Setup initial admin
    setup = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "系统管理员", "password": ""},
    )
    assert setup.status_code == 200
    admin_h = _auth_headers(setup.json()["access_token"])

    # 2. Admin creates Store A & Store B
    store_a = client.post(
        "/api/stores",
        headers=admin_h,
        json={"name": "店铺A", "client_id": "10001", "api_key": "key-a"},
    ).json()["id"]
    store_b = client.post(
        "/api/stores",
        headers=admin_h,
        json={"name": "店铺B", "client_id": "10002", "api_key": "key-b"},
    ).json()["id"]

    # Seed one order per store + one company-wide ledger entry + one Store B ledger entry
    with SessionMaker() as db:
        oa = Order(
            store_id=store_a,
            posting_number="P-A-001",
            fulfillment_type=FulfillmentType.rFBS,
            platform_status="delivered",
            ordered_at=utcnow(),
            ordered_date=date(2026, 11, 5),
            delivered_date=date(2026, 11, 6),
            market_country="RU",
            original_currency="RUB",
            gross_sales_original=Decimal("1000.00"),
        )
        oa.items.append(OrderItem(sku="SKU-A", product_name="商品A", quantity=1, unit_price_original=Decimal("1000"), line_total_original=Decimal("1000")))
        ob = Order(
            store_id=store_b,
            posting_number="P-B-001",
            fulfillment_type=FulfillmentType.rFBS,
            platform_status="delivered",
            ordered_at=utcnow(),
            ordered_date=date(2026, 11, 5),
            delivered_date=date(2026, 11, 6),
            market_country="RU",
            original_currency="RUB",
            gross_sales_original=Decimal("2000.00"),
        )
        ob.items.append(OrderItem(sku="SKU-B", product_name="商品B", quantity=1, unit_price_original=Decimal("2000"), line_total_original=Decimal("2000")))
        db.add_all([oa, ob])
        db.flush()
        db.add_all([
            OrderProfitSnapshot(
                order_id=oa.id,
                lifecycle_stage=LifecycleStage.fulfilled,
                completeness_status=CompletenessStatus.complete_actual,
                gross_sales_cny=Decimal("100"),
                net_profit_cny=Decimal("30"),
            ),
            OrderProfitSnapshot(
                order_id=ob.id,
                lifecycle_stage=LifecycleStage.fulfilled,
                completeness_status=CompletenessStatus.complete_actual,
                gross_sales_cny=Decimal("200"),
                net_profit_cny=Decimal("60"),
            ),
            CashLedgerEntry(
                store_id=None,
                business_date=date(2026, 11, 5),
                direction=LedgerDirection.outflow,
                entry_type=LedgerEntryType.operating_expense,
                category="日常杂费",
                amount_cny=Decimal("88.00"),
                note="公司公共房租",
                created_by="admin",
            ),
            CashLedgerEntry(
                store_id=store_b,
                business_date=date(2026, 11, 5),
                direction=LedgerDirection.outflow,
                entry_type=LedgerEntryType.operating_expense,
                category="物流运费",
                amount_cny=Decimal("55.00"),
                note="店铺B运费",
                created_by="admin",
            ),
        ])
        db.commit()
        order_a_id = oa.id
        order_b_id = ob.id

    # 3. Validate default_store_id must be within scope when restricted
    bad_user = client.post(
        "/api/users",
        headers=admin_h,
        json={
            "username": "op_bad",
            "display_name": "越权默认店",
            "password": "",
            "role": "operator",
            "store_ids": [store_a],
            "default_store_id": store_b,
        },
    )
    assert bad_user.status_code == 400

    # 4. Create operator (bound to Store A, default_store_id=A), finance (all stores, default=B), viewer
    op_res = client.post(
        "/api/users",
        headers=admin_h,
        json={
            "username": "op1",
            "display_name": "运营小王",
            "password": "",
            "role": "operator",
            "store_ids": [store_a],
            "default_store_id": store_a,
        },
    )
    assert op_res.status_code == 201
    assert op_res.json()["scope_all_stores"] is False
    assert op_res.json()["store_ids"] == [store_a]
    assert op_res.json()["default_store_id"] == store_a

    fin_res = client.post(
        "/api/users",
        headers=admin_h,
        json={
            "username": "fin1",
            "display_name": "财务小李",
            "password": "",
            "role": "finance",
            "default_store_id": store_b,
        },
    )
    assert fin_res.status_code == 201
    assert fin_res.json()["scope_all_stores"] is True
    assert fin_res.json()["default_store_id"] == store_b

    view_res = client.post(
        "/api/users",
        headers=admin_h,
        json={"username": "view1", "display_name": "访客", "password": "", "role": "viewer"},
    )
    assert view_res.status_code == 201

    op_login = client.post("/api/auth/login", json={"username": "op1", "password": ""})
    assert op_login.status_code == 200
    assert op_login.json()["user"]["default_store_id"] == store_a
    op_h = _auth_headers(op_login.json()["access_token"])

    fin_h = _auth_headers(client.post("/api/auth/login", json={"username": "fin1", "password": ""}).json()["access_token"])
    view_h = _auth_headers(client.post("/api/auth/login", json={"username": "view1", "password": ""}).json()["access_token"])

    # 5. Operator checks: sees only Store A, operates Store A full lifecycle, blocked on Store B & system admin ops
    assert [s["id"] for s in client.get("/api/stores", headers=op_h).json()["items"]] == [store_a]
    assert [o["posting_number"] for o in client.get("/api/orders", headers=op_h).json()["items"]] == ["P-A-001"]
    assert client.get(f"/api/orders/{order_a_id}", headers=op_h).status_code == 200
    assert client.get(f"/api/orders/{order_b_id}", headers=op_h).status_code == 403
    assert client.get(f"/api/orders?store_id={store_b}", headers=op_h).status_code == 403

    # Operator ledger hides company-wide (None) and Store B entries, and blocks creating store_id=None
    assert client.get("/api/ledger", headers=op_h).json()["total"] == 0
    assert (
        client.post(
            "/api/ledger",
            headers=op_h,
            json={"business_date": "2026-11-05", "direction": "outflow", "category": "包装耗材", "amount_cny": "15"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/ledger",
            headers=op_h,
            json={
                "store_id": store_a,
                "business_date": "2026-11-05",
                "direction": "outflow",
                "category": "包装耗材",
                "amount_cny": "15",
            },
        ).status_code
        == 201
    )

    # Operator can mutate rates, Store A fee rules, Store A costs, Store A settlement lock; blocked on global fee rule & unlock
    assert (
        client.post(
            "/api/exchange-rates",
            headers=op_h,
            json={"rate_date": "2026-11-05", "currency": "CNY", "purpose": "GOODS", "rate_to_rub": "12.5"},
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/fee-rules",
            headers=op_h,
            json={"name": "全局禁改", "fee_type": "other", "calc_mode": "fixed_per_unit", "rate_value": "5", "currency": "RUB"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/fee-rules",
            headers=op_h,
            json={
                "store_id": store_a,
                "name": "店铺A规则",
                "fee_type": "other",
                "calc_mode": "fixed_per_unit",
                "rate_value": "5",
                "currency": "RUB",
            },
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/costs/versions",
            headers=op_h,
            json={"store_id": store_a, "sku": "SKU-A", "unit_cost_cny": "25.00"},
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/costs/versions",
            headers=op_h,
            json={"store_id": store_b, "sku": "SKU-B", "unit_cost_cny": "25.00"},
        ).status_code
        == 403
    )
    assert client.post("/api/settlement/lock", headers=op_h, json={"store_id": store_a, "period_month": "2026-11"}).status_code == 200
    assert client.post("/api/settlement/unlock", headers=op_h, json={"store_id": store_a, "period_month": "2026-11"}).status_code == 403
    assert client.post("/api/settlement/unlock", headers=admin_h, json={"store_id": store_a, "period_month": "2026-11"}).status_code == 200
    assert client.get("/api/users", headers=op_h).status_code == 403

    # Operator creates Store C -> automatically bound to operator's scope
    store_c_res = client.post(
        "/api/stores",
        headers=op_h,
        json={"name": "店铺C", "client_id": "10003", "api_key": "key-c"},
    )
    assert store_c_res.status_code == 201
    store_c = store_c_res.json()["id"]
    assert {s["id"] for s in client.get("/api/stores", headers=op_h).json()["items"]} == {store_a, store_c}
    assert set(client.get("/api/auth/me", headers=op_h).json()["store_ids"]) == {store_a, store_c}

    # 6. Finance checks: read & export allowed, ALL mutations blocked
    assert client.get("/api/orders", headers=fin_h).status_code == 200
    assert client.get("/api/orders/export.xlsx", headers=fin_h).status_code == 200
    assert client.get("/api/settlement/monthly?period_month=2026-11", headers=fin_h).status_code == 200
    assert client.get("/api/settlement/export.xlsx?period_month=2026-11", headers=fin_h).status_code == 200
    assert client.get("/api/ledger", headers=fin_h).status_code == 200
    assert client.get("/api/ledger/export.xlsx", headers=fin_h).status_code == 200
    assert client.get("/api/costs/export.xlsx", headers=fin_h).status_code == 200
    assert client.post("/api/costs/versions", headers=fin_h, json={"store_id": store_a, "sku": "SKU-A", "unit_cost_cny": "30"}).status_code == 403
    assert client.post("/api/ledger", headers=fin_h, json={"business_date": "2026-11-05", "direction": "outflow", "category": "杂费", "amount_cny": "10"}).status_code == 403
    assert client.post("/api/settlement/lock", headers=fin_h, json={"store_id": store_a, "period_month": "2026-11"}).status_code == 403
    assert client.post("/api/orders/recompute", headers=fin_h).status_code == 403
    assert client.post("/api/exchange-rates", headers=fin_h, json={"rate_date": "2026-11-05", "currency": "CNY", "purpose": "GOODS", "rate_to_rub": "12"}).status_code == 403

    # 7. Viewer checks: dashboard + orders read only, finance/costs/export blocked
    assert client.get("/api/dashboard/overview?period_month=2026-11", headers=view_h).status_code == 200
    assert client.get("/api/dashboard/sku-economics", headers=view_h).status_code == 200
    assert client.get("/api/orders", headers=view_h).status_code == 200
    assert client.get("/api/orders/export.csv", headers=view_h).status_code == 403
    assert client.get("/api/orders/export.xlsx", headers=view_h).status_code == 403
    assert client.get("/api/settlement/monthly?period_month=2026-11", headers=view_h).status_code == 403
    assert client.get("/api/ledger", headers=view_h).status_code == 403
    assert client.get("/api/costs/catalog", headers=view_h).status_code == 403
    assert client.get("/api/fee-rules", headers=view_h).status_code == 403
    assert client.get("/api/exchange-rates", headers=view_h).status_code == 403


def test_login_lockout_and_login_logs(client_and_db):  # noqa: F811
    client, SessionMaker = client_and_db

    setup = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "系统管理员", "password": "correct-password"},
    )
    assert setup.status_code == 200
    admin_h = _auth_headers(setup.json()["access_token"])

    # Create a staff user
    assert (
        client.post(
            "/api/users",
            headers=admin_h,
            json={"username": "staff", "display_name": "员工", "password": "good", "role": "viewer"},
        ).status_code
        == 201
    )

    # 4 failed attempts -> 401, 5th failed attempt -> 429 ACCOUNT_LOCKED
    for i in range(4):
        resp = client.post("/api/auth/login", json={"username": "staff", "password": "wrong"})
        assert resp.status_code == 401, f"attempt {i+1}"
    fifth = client.post("/api/auth/login", json={"username": "staff", "password": "wrong"})
    assert fifth.status_code == 429
    assert fifth.json()["code"] == "ACCOUNT_LOCKED"

    # Even with correct password while locked -> 429
    locked_ok = client.post("/api/auth/login", json={"username": "staff", "password": "good"})
    assert locked_ok.status_code == 429

    # Simulate lockout expiration in DB -> login succeeds, resets failed count, sets last_login_at
    with SessionMaker() as db:
        u = db.query(User).filter_by(username="staff").one()
        u.locked_until = utcnow() - timedelta(seconds=5)
        db.commit()

    ok = client.post("/api/auth/login", json={"username": "staff", "password": "good"})
    assert ok.status_code == 200
    staff_h = _auth_headers(ok.json()["access_token"])

    with SessionMaker() as db:
        u = db.query(User).filter_by(username="staff").one()
        assert u.failed_login_count == 0
        assert u.locked_until is None
        assert u.last_login_at is not None

    # Logout logs auth.logout
    assert client.post("/api/auth/logout", headers=staff_h).status_code == 200

    # Non-admin cannot view login logs
    assert client.get("/api/users/login-logs", headers=staff_h).status_code == 403

    # Admin sees all login logs and can filter by status
    all_logs = client.get("/api/users/login-logs?q=staff", headers=admin_h)
    assert all_logs.status_code == 200
    statuses = [item["status"] for item in all_logs.json()["items"]]
    assert "failed" in statuses
    assert "success" in statuses
    assert "logout" in statuses

    failed_only = client.get("/api/users/login-logs?q=staff&status=failed", headers=admin_h)
    assert failed_only.status_code == 200
    assert len(failed_only.json()["items"]) == 6
    assert all(item["status"] == "failed" for item in failed_only.json()["items"])
