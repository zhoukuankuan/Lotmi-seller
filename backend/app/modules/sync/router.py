import asyncio

from fastapi import APIRouter, Depends, File, Query, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.audit import record_audit
from app.core.database import SessionLocal, get_db
from app.core.exceptions import AppError
from app.modules.auth.deps import Actor, require_roles, require_store_access, resolve_store_scope
from app.modules.auth.models import UserRole
from app.modules.stores.models import Store

from .models import SyncDayState, SyncDayStatus, SyncRun
from .schemas import SyncDayStateResponse, SyncRunResponse, SyncTriggerRequest
from .service import create_queued_sync_run, execute_sync_run, import_delivery_evidence

router = APIRouter(prefix="/api/sync", tags=["sync"])
_bg_tasks: set[asyncio.Task] = set()


def _serialize_run(r: SyncRun) -> SyncRunResponse:
    return SyncRunResponse(
        id=r.id,
        store_id=r.store_id,
        mode=r.mode,
        status=r.status,
        triggered_by=r.triggered_by,
        date_from=r.date_from,
        date_to=r.date_to,
        orders_upserted=r.orders_upserted,
        transactions_upserted=r.transactions_upserted,
        orders_recomputed=r.orders_recomputed,
        progress_stage=r.progress_stage,
        progress_message=r.progress_message,
        progress_percent=r.progress_percent,
        error_message=r.error_message,
        started_at=r.started_at,
        finished_at=r.finished_at,
    )


@router.get("/runs", response_model=list[SyncRunResponse])
def list_sync_runs(
    store_id: str | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> list[SyncRunResponse]:
    store_ids = resolve_store_scope(actor, store_id)
    stmt = select(SyncRun)
    if store_ids is not None:
        stmt = stmt.where(SyncRun.store_id.in_(store_ids))
    rows = db.scalars(stmt.order_by(SyncRun.started_at.desc()).limit(limit)).all()
    return [_serialize_run(r) for r in rows]


@router.get("/stores/{store_id}/failed-days", response_model=list[SyncDayStateResponse])
def list_failed_days(
    store_id: str,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> list[SyncDayStateResponse]:
    require_store_access(actor, store_id)
    rows = db.scalars(
        select(SyncDayState)
        .where(SyncDayState.store_id == store_id, SyncDayState.status == SyncDayStatus.failed)
        .order_by(SyncDayState.business_date.desc())
        .limit(60)
    ).all()
    return [
        SyncDayStateResponse(
            domain=r.domain,
            business_date=r.business_date,
            status=r.status,
            error_message=r.error_message,
            updated_at=r.updated_at,
        )
        for r in rows
    ]


@router.get("/runs/{run_id}", response_model=SyncRunResponse)
def get_sync_run(
    run_id: str,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> SyncRunResponse:
    run = db.get(SyncRun, run_id)
    if not run:
        raise AppError("同步任务不存在", status_code=404, code="SYNC_RUN_NOT_FOUND")
    require_store_access(actor, run.store_id)
    return _serialize_run(run)


@router.post("/stores/{store_id}/run", response_model=SyncRunResponse, status_code=202)
async def trigger_store_sync(
    store_id: str,
    body: SyncTriggerRequest,
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> SyncRunResponse:
    require_store_access(actor, store_id)
    store = db.get(Store, store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    if not store.is_active:
        raise AppError("该店铺已停用同步，请先启用后再同步", status_code=400, code="STORE_INACTIVE")

    run = create_queued_sync_run(
        db,
        store,
        mode=body.mode,
        date_from=body.date_from,
        date_to=body.date_to,
        triggered_by=actor.username,
    )
    record_audit(
        db,
        actor=actor,
        action="sync.trigger",
        resource_type="store",
        resource_id=store.id,
        detail={"run_id": run.id, "mode": body.mode},
    )
    db.commit()

    task = asyncio.create_task(execute_sync_run(SessionLocal, run.id))
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)
    return _serialize_run(run)


@router.post("/stores/{store_id}/delivery-evidence", response_model=SyncRunResponse)
async def upload_delivery_evidence(
    store_id: str,
    file: UploadFile = File(...),
    actor: Actor = Depends(require_roles(UserRole.admin, UserRole.operator)),
    db: Session = Depends(get_db),
) -> SyncRunResponse:
    require_store_access(actor, store_id)
    store = db.get(Store, store_id)
    if not store:
        raise AppError("店铺不存在", status_code=404, code="STORE_NOT_FOUND")
    content = await file.read()
    try:
        run = import_delivery_evidence(db, store, content, triggered_by=actor.username)
    except ValueError as exc:
        raise AppError(str(exc), status_code=422, code="INVALID_DELIVERY_CSV") from exc
    return _serialize_run(run)
