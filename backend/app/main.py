from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.core.config import get_settings
from app.core.database import Base, SessionLocal, engine
from app.core.exceptions import register_exception_handlers

# Import all models so SQLAlchemy metadata registers them cleanly
from app.modules.auth import models as _auth_models  # noqa: F401
from app.modules.auth.router import auth_router, users_router
from app.modules.costs import models as _cost_models  # noqa: F401
from app.modules.costs.router import router as costs_router
from app.modules.dashboard.router import router as dashboard_router
from app.modules.fee_rules import models as _fee_rule_models  # noqa: F401
from app.modules.fee_rules.router import router as fee_rules_router
from app.modules.fee_rules.service import ensure_default_fee_rules
from app.modules.ledger import models as _ledger_models  # noqa: F401
from app.modules.ledger.router import router as ledger_router
from app.modules.orders import models as _order_models  # noqa: F401
from app.modules.orders.router import router as orders_router
from app.modules.pricing import models as _pricing_models  # noqa: F401
from app.modules.pricing.router import router as pricing_router
from app.modules.pricing.seed import ensure_default_pricing_tariffs
from app.modules.products import models as _product_models  # noqa: F401
from app.modules.products.router import router as products_router
from app.modules.rates import models as _rate_models  # noqa: F401
from app.modules.rates.router import router as rates_router
from app.modules.settlement import models as _settlement_models  # noqa: F401
from app.modules.settlement.router import router as settlement_router
from app.modules.stores import models as _store_models  # noqa: F401
from app.modules.stores.router import router as stores_router
from app.modules.sync import models as _sync_models  # noqa: F401
from app.modules.sync.router import router as sync_router
from app.modules.sync.service import recover_stale_sync_runs


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        ensure_default_fee_rules(db)
        ensure_default_pricing_tariffs(db)
        recover_stale_sync_runs(db)
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title=settings.app_name, version="0.1.0", lifespan=lifespan)

    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def add_static_cache_headers(request: Request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/assets/") and response.status_code == 200:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    register_exception_handlers(app)

    @app.get("/api/health")
    def health() -> dict:
        return {"status": "ok", "app": settings.app_name}

    # Register modular domain routers
    app.include_router(auth_router)
    app.include_router(users_router)
    app.include_router(stores_router)
    app.include_router(sync_router)
    app.include_router(rates_router)
    app.include_router(costs_router)
    app.include_router(fee_rules_router)
    app.include_router(orders_router)
    app.include_router(settlement_router)
    app.include_router(ledger_router)
    app.include_router(dashboard_router)
    app.include_router(pricing_router)
    app.include_router(products_router)

    # Serve built frontend dist if present (for LAN single-server deployment)
    dist_dir = Path(settings.frontend_dist_dir)
    if dist_dir.exists() and (dist_dir / "index.html").exists():
        assets_dir = dist_dir / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        def spa_fallback(full_path: str):
            candidate = dist_dir / full_path
            if full_path and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(dist_dir / "index.html"))

    return app


app = create_app()
