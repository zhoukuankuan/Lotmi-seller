from datetime import date as _date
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
from app.modules.pricing.calculator import default_include_import_vat
from app.modules.products import router as products_router_mod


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


class _FakeSellerApi:
    class _DummyClient:
        async def aclose(self) -> None:
            return None

    def __init__(self, _store) -> None:
        self.client = self._DummyClient()

    async def list_product_ids(self, visibility: str = "ALL") -> list[dict]:
        return [
            {"product_id": 1001, "offer_id": "OFF-1001", "archived": False},
            {"product_id": 1002, "offer_id": "OFF-1002", "archived": False},
        ]

    async def get_product_info_list(self, product_ids: list[int]) -> list[dict]:
        return [
            {
                "id": 1001,
                "offer_id": "OFF-1001",
                "name": "测试商品A（有成本+促销超底价）",
                "primary_image": ["https://cdn.example.com/a.jpg"],
                "sources": [{"sku": "SKU-1001", "source": "fbs"}],
                "stocks": {"present": 18, "reserved": 2},
                "visible": True,
                "statuses": {"status": "price_sent", "status_name": "Продаётся", "status_description": ""},
            },
            {
                "id": 1002,
                "offer_id": "OFF-1002",
                "name": "测试商品B（无成本且已下架）",
                "primary_image": "https://cdn.example.com/b.jpg",
                "sku": "SKU-1002",
                "stocks": {"present": 5, "reserved": 0},
                "visible": True,
                "statuses": {
                    "status": "price_sent",
                    "status_name": "Не продаётся",
                    "status_description": "Убран из продажи",
                },
            },
        ]

    async def list_product_prices(self, visibility: str = "ALL") -> list[dict]:
        return [
            {
                "product_id": 1001,
                "offer_id": "OFF-1001",
                "price": {
                    "price": "180.00",
                    "old_price": "260.00",
                    "min_price": "150.00",
                    "marketing_seller_price": "110.00",
                    "currency_code": "CNY",
                    "auto_action_enabled": True,
                },
                "price_indexes": {
                    "color_index": "YELLOW",
                    "ozon_index_data": {
                        "price_index_value": "1.06",
                        "min_price": "2122.63",
                        "min_price_currency": "RUB",
                        "min_price_in_seller": "169.81",
                        "min_price_in_seller_currency": "CNY",
                    },
                },
                "commissions": {"sales_percent_rfbs": "15.0"},
                "volume_weight": "0.40",
            },
            {
                "product_id": 1002,
                "offer_id": "OFF-1002",
                "price": {
                    "price": "220.00",
                    "currency_code": "CNY",
                    "auto_action_enabled": False,
                },
                "price_indexes": {
                    "color_index": "GREEN",
                    "ozon_index_data": {
                        "price_index_value": "0.95",
                        "min_price": "2894.74",
                        "min_price_currency": "RUB",
                        "min_price_in_seller": "231.58",
                        "min_price_in_seller_currency": "CNY",
                    },
                },
                "commissions": {"sales_percent_rfbs": "14.0"},
                "volume_weight": "0.50",
            },
        ]

    async def list_actions(self) -> list[dict]:
        return [{"id": 9001, "title": "双12平台自动大促"}]

    async def list_action_products(self, action_id: int) -> list[dict]:
        return [{"id": 1001, "price": "180.00", "action_price": "110.00"}]


def _setup_admin(client: TestClient) -> dict[str, str]:
    token = client.post(
        "/api/auth/setup",
        json={"username": "admin", "display_name": "管理员", "password": ""},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_products_sync_economics_vat_and_permissions(client_and_db, monkeypatch):
    client, SessionMaker = client_and_db
    headers = _setup_admin(client)
    monkeypatch.setattr("app.modules.products.service.LotmiSellerApi", _FakeSellerApi)

    store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "商品中枢测试店", "client_id": "99001", "api_key": "k-99001"},
    ).json()["id"]
    other_store_id = client.post(
        "/api/stores",
        headers=headers,
        json={"name": "隔离测试店", "client_id": "99002", "api_key": "k-99002"},
    ).json()["id"]

    today = business_today("Europe/Moscow")
    rate_date = (today - timedelta(days=10)).isoformat()
    assert client.post(
        "/api/exchange-rates",
        headers=headers,
        json={"rate_date": rate_date, "currency": "CNY", "purpose": "GOODS", "rate_to_rub": "12.5"},
    ).status_code == 201
    assert client.post(
        "/api/costs/versions",
        headers=headers,
        json={
            "store_id": store_id,
            "sku": "SKU-1001",
            "product_name": "测试商品A",
            "effective_from": rate_date,
            "unit_cost_cny": "95.00",
        },
    ).status_code == 201

    # 1. Sync products
    sync_res = client.post("/api/products/sync", headers=headers, json={"store_id": store_id})
    assert sync_res.status_code == 200
    assert sync_res.json()["synced_count"] == 2
    assert sync_res.json()["actions_checked"] == 1

    # 2. List products and check live unit economics + missing cost null invariant
    prod_list = client.get(f"/api/products?store_id={store_id}", headers=headers).json()
    assert prod_list["total"] == 2
    assert prod_list["missing_cost_count"] == 1
    assert prod_list["loss_count"] == 1
    assert prod_list["promo_risk_count"] == 1

    # Status filter must separate Продаётся (selling) vs Не продаётся / Убран из продажи (disabled)
    selling_only = client.get(f"/api/products?store_id={store_id}&status=selling", headers=headers).json()
    disabled_only = client.get(f"/api/products?store_id={store_id}&status=disabled", headers=headers).json()
    assert selling_only["total"] == 1
    assert selling_only["items"][0]["offer_id"] == "OFF-1001"
    assert disabled_only["total"] == 1
    assert disabled_only["items"][0]["offer_id"] == "OFF-1002"

    p1 = next(x for x in prod_list["items"] if x["offer_id"] == "OFF-1001")
    p2 = next(x for x in prod_list["items"] if x["offer_id"] == "OFF-1002")

    assert p1["sku"] == "SKU-1001"
    assert p1["unit_cost_cny"] == "95.00"
    assert p1["break_even_price"] is not None
    assert Decimal(p1["break_even_price"]) > Decimal("110.00")
    assert p1["is_loss"] is True
    assert p1["is_promo_risk"] is True
    assert p1["price_index_ref_price"] == "169.81"
    assert p1["price_index_ref_currency"] == "CNY"
    assert p1["price_index_ref_rub"] == "2122.63"
    assert p1["price_index_diff_pct"] == "6.0"

    # Missing cost must return null, never fake 0
    assert p2["missing_cost"] is True
    assert p2["unit_cost_cny"] is None
    assert p2["estimated_net_profit_cny"] is None
    assert p2["break_even_price"] is None
    assert p2["price_index_ref_price"] == "231.58"
    assert p2["price_index_diff_pct"] == "-5.0"

    # 3. Permissions & audit check
    assert client.post(
        "/api/users",
        headers=headers,
        json={"username": "fin_prod", "display_name": "财务", "password": "", "role": "finance"},
    ).status_code == 201
    fin_token = client.post("/api/auth/login", json={"username": "fin_prod", "password": ""}).json()["access_token"]
    fin_headers = {"Authorization": f"Bearer {fin_token}"}
    assert client.get(f"/api/products?store_id={store_id}", headers=fin_headers).status_code == 200
    assert client.post(
        "/api/products/sync", headers=fin_headers, json={"store_id": store_id}
    ).status_code == 403

    assert client.post(
        "/api/users",
        headers=headers,
        json={
            "username": "op_prod",
            "display_name": "运营",
            "password": "",
            "role": "operator",
            "store_ids": [store_id],
        },
    ).status_code == 201
    op_token = client.post("/api/auth/login", json={"username": "op_prod", "password": ""}).json()["access_token"]
    op_headers = {"Authorization": f"Bearer {op_token}"}
    assert client.get(f"/api/products?store_id={other_store_id}", headers=op_headers).status_code == 403

    with SessionMaker() as db:
        actions = set(db.scalars(select(AuditLog.action)).all())
        assert "products.sync" in actions

    # 4. VAT effective date cutover (2027-01-01) & per-SKU override
    assert default_include_import_vat(_date(2026, 12, 31)) is False
    assert default_include_import_vat(_date(2027, 1, 1)) is True

    no_vat_list = client.get(f"/api/products?store_id={store_id}&include_import_vat=false", headers=headers).json()
    with_vat_list = client.get(f"/api/products?store_id={store_id}&include_import_vat=true", headers=headers).json()
    be_no_vat = Decimal(next(x for x in no_vat_list["items"] if x["id"] == p1["id"])["break_even_price"])
    be_with_vat = Decimal(next(x for x in with_vat_list["items"] if x["id"] == p1["id"])["break_even_price"])
    assert be_with_vat > be_no_vat

    # Per-SKU override to 0% exempts VAT even when 2027 preview is on
    ov_res = client.patch(
        f"/api/products/{p1['id']}/vat",
        headers=headers,
        json={"import_vat_pct_override": "0"},
    )
    assert ov_res.status_code == 200
    assert ov_res.json()["import_vat_pct_override"] == "0"

    exempt_list = client.get(f"/api/products?store_id={store_id}&include_import_vat=true", headers=headers).json()
    p1_exempt = next(x for x in exempt_list["items"] if x["id"] == p1["id"])
    assert Decimal(p1_exempt["break_even_price"]) == be_no_vat
    assert p1_exempt["effective_import_vat_pct"] == "0"

    assert products_router_mod is not None
