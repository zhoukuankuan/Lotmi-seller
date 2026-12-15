import enum
import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Enum, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.core.time_utils import utcnow


class SyncStatus(str, enum.Enum):
    queued = "queued"
    running = "running"
    succeeded = "succeeded"
    partial_failed = "partial_failed"
    failed = "failed"


class SyncDayStatus(str, enum.Enum):
    success = "success"
    empty = "empty"
    failed = "failed"


class SyncRun(Base):
    __tablename__ = "sync_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    mode: Mapped[str] = mapped_column(String(32), nullable=False, default="quick")  # quick | range | delivery_import
    status: Mapped[SyncStatus] = mapped_column(Enum(SyncStatus), nullable=False, default=SyncStatus.queued)
    triggered_by: Mapped[str] = mapped_column(String(64), nullable=False, default="manual")
    date_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    date_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    orders_upserted: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    transactions_upserted: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    orders_recomputed: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    progress_stage: Mapped[str | None] = mapped_column(String(64), nullable=True)
    progress_message: Mapped[str | None] = mapped_column(String(255), nullable=True)
    progress_percent: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class SyncDayState(Base):
    __tablename__ = "sync_day_states"
    __table_args__ = (UniqueConstraint("store_id", "domain", "business_date", name="uq_sync_day_state"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    domain: Mapped[str] = mapped_column(String(32), nullable=False)  # orders | accruals
    business_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[SyncDayStatus] = mapped_column(Enum(SyncDayStatus), nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class RawPlatformDocument(Base):
    """Layer 1: Append-only immutable raw platform evidence (postings, accruals, delivery CSV, statements)."""

    __tablename__ = "raw_platform_documents"
    __table_args__ = (
        Index("ix_raw_doc_dedup", "store_id", "doc_type", "business_date", "content_sha256"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    store_id: Mapped[str] = mapped_column(String(36), ForeignKey("stores.id"), nullable=False, index=True)
    sync_run_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("sync_runs.id"), nullable=True, index=True)
    doc_type: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    # e.g. fbs_postings | fbo_postings | daily_accruals | delivery_report_csv
    source_endpoint: Mapped[str] = mapped_column(String(160), nullable=False)
    business_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    content_sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    is_compressed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    payload_text: Mapped[str] = mapped_column(Text, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
