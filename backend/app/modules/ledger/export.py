"""Formatted multi-sheet Excel export builder for Cash Ledger."""

import io
from datetime import date
from decimal import Decimal

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from app.core.decimal_utils import q_money
from app.core.excel_utils import (
    FMT_MONEY_CNY,
    style_financial_sheet,
)

from .models import CashLedgerEntry, LedgerDirection, LedgerEntryType

ENTRY_TYPE_ZH: dict[LedgerEntryType, str] = {
    LedgerEntryType.operating_expense: "运营支出",
    LedgerEntryType.purchase_payment: "采购货款",
    LedgerEntryType.reserve_transfer: "备用金拨入",
    LedgerEntryType.other_income: "其他收入",
}

CREATOR_ZH: dict[str, str] = {
    "legacy_import": "历史导入",
    "system": "系统",
}

_BOLD_DARK = Font(name="Microsoft YaHei", size=10, bold=True, color="18181B")
_BOLD_POSITIVE = Font(name="Microsoft YaHei", size=10, bold=True, color="059669")
_BOLD_NEGATIVE = Font(name="Microsoft YaHei", size=10, bold=True, color="DC2626")
_MUTED_FONT = Font(name="Microsoft YaHei", size=10, color="71717A")
_MUTED_STRIKE_FONT = Font(name="Microsoft YaHei", size=10, color="71717A", strike=True)
_SUBTOTAL_FILL = PatternFill(start_color="F2F1EC", end_color="F2F1EC", fill_type="solid")
_TOTAL_FILL = PatternFill(start_color="E7E5DF", end_color="E7E5DF", fill_type="solid")
_MUTED_BADGE_FILL = PatternFill(start_color="F4F4F5", end_color="F4F4F5", fill_type="solid")


def _signed_amount(entry: CashLedgerEntry) -> Decimal:
    amt = Decimal(entry.amount_cny)
    return amt if entry.direction == LedgerDirection.inflow else -amt


def _format_period_label(date_from: date | None, date_to: date | None) -> str:
    if date_from and date_to:
        return f"{date_from.isoformat()} 至 {date_to.isoformat()}"
    if date_from:
        return f"自 {date_from.isoformat()} 起"
    if date_to:
        return f"截至 {date_to.isoformat()}"
    return "全部日期"


def build_ledger_export_filename(
    store_label: str,
    date_from: date | None,
    date_to: date | None,
) -> tuple[str, str]:
    """Return (chinese_filename, ascii_fallback_filename) for ledger export."""
    parts = ["资金账本", store_label]
    if date_from and date_to:
        parts.append(f"{date_from.isoformat()}_{date_to.isoformat()}")
    elif date_from:
        parts.append(f"from_{date_from.isoformat()}")
    elif date_to:
        parts.append(f"to_{date_to.isoformat()}")
    else:
        parts.append("全部日期")
    return "_".join(parts) + ".xlsx", "lotmi_cash_ledger.xlsx"


def build_ledger_workbook(
    rows: list[CashLedgerEntry],
    *,
    store_names: dict[str, str],
    store_label: str,
    date_from: date | None,
    date_to: date | None,
) -> bytes:
    """Build a 3-sheet styled Excel workbook (Summary / Category Breakdown / Detail Ledger)."""
    total_inflow = Decimal("0")
    total_outflow = Decimal("0")
    operating_expense = Decimal("0")
    purchase_payment = Decimal("0")
    reserve_inflow = Decimal("0")
    other_inflow = Decimal("0")
    active_count = 0
    reversed_count = 0

    category_agg: dict[tuple[str, LedgerEntryType], dict[str, object]] = {}

    for e in rows:
        amt = Decimal(e.amount_cny)
        signed = _signed_amount(e)
        if e.direction == LedgerDirection.inflow:
            total_inflow += amt
        else:
            total_outflow += amt

        if e.entry_type == LedgerEntryType.operating_expense:
            operating_expense += -signed
        elif e.entry_type == LedgerEntryType.purchase_payment:
            purchase_payment += -signed
        elif e.entry_type == LedgerEntryType.reserve_transfer:
            reserve_inflow += signed
        elif e.entry_type == LedgerEntryType.other_income:
            other_inflow += signed

        if e.is_reversed:
            reversed_count += 1
        elif e.reversed_entry_id is None:
            active_count += 1

        base_cat = e.category[:-4] if (e.reversed_entry_id and e.category.endswith("（冲销）")) else e.category
        agg_key = (base_cat, e.entry_type)
        bucket = category_agg.setdefault(agg_key, {"count": 0, "net_signed": Decimal("0")})
        if not e.is_reversed and e.reversed_entry_id is None:
            bucket["count"] = int(bucket["count"]) + 1  # type: ignore[arg-type]
        bucket["net_signed"] = Decimal(bucket["net_signed"]) + signed  # type: ignore[arg-type]

    net_balance = total_inflow - total_outflow

    wb = Workbook()

    # ------------------------------------------------------------------
    # Sheet 1: 资金账本汇总
    # ------------------------------------------------------------------
    ws1 = wb.active
    assert ws1 is not None
    ws1.title = "资金账本汇总"
    ws1.append(["指标", "数值", "币种 / 单位", "说明"])

    summary_rows: list[tuple[str, object, str, str, bool]] = [
        (
            "统计期间",
            _format_period_label(date_from, date_to),
            "业务日期",
            f"共 {len(rows)} 笔（有效 {active_count} 笔，已冲销 {reversed_count} 笔）",
            False,
        ),
        ("统计店铺", store_label, "", "", False),
        ("资金总流入", float(total_inflow), "CNY", "含备用金拨入与其他收入", True),
        ("其中：备用金拨入（净额）", float(reserve_inflow), "CNY", "资金调拨，不计入经营损益", False),
        ("其中：其他收入与返还（净额）", float(other_inflow), "CNY", "报销到账、退款返还等", False),
        ("资金总流出", float(total_outflow), "CNY", "含运营支出与采购货款", True),
        ("其中：站外运营支出（净额）", float(operating_expense), "CNY", "计入综合净利润扣减", False),
        ("其中：采购货款支出（净额）", float(purchase_payment), "CNY", "与 SKU 成本独立，不重复扣减", False),
        ("当前资金净余额", float(net_balance), "CNY", "资金总流入 − 资金总流出", True),
    ]
    for label, val, unit, desc, _highlight in summary_rows:
        ws1.append([label, val, unit, desc])

    style_financial_sheet(
        ws1,
        header_row=1,
        freeze_panes="A2",
        auto_filter=False,
        center_cols={3},
        numeric_cols={2},
        max_width=50,
    )
    for idx, (label, val, _unit, _desc, highlight) in enumerate(summary_rows, start=2):
        val_cell = ws1.cell(row=idx, column=2)
        if isinstance(val, str):
            val_cell.alignment = Alignment(horizontal="left", vertical="center")
        else:
            val_cell.number_format = FMT_MONEY_CNY
        if highlight:
            fill = _TOTAL_FILL if label == "当前资金净余额" else _SUBTOTAL_FILL
            for col_idx in range(1, 5):
                cell = ws1.cell(row=idx, column=col_idx)
                cell.font = _BOLD_DARK
                cell.fill = fill
            if label == "当前资金净余额":
                val_cell.font = _BOLD_NEGATIVE if net_balance < 0 else _BOLD_POSITIVE

    # ------------------------------------------------------------------
    # Sheet 2: 分类收支汇总 (可折叠分组)
    # ------------------------------------------------------------------
    ws2 = wb.create_sheet("分类收支汇总")
    ws2.sheet_properties.outlinePr.summaryBelow = False
    ws2.append(["方向", "收支分类", "账务性质", "有效笔数", "合计金额(CNY)", "占同方向比例"])

    inflow_items: list[tuple[str, LedgerEntryType, int, Decimal]] = []
    outflow_items: list[tuple[str, LedgerEntryType, int, Decimal]] = []
    for (cat_name, etype), info in category_agg.items():
        cnt = int(info["count"])  # type: ignore[arg-type]
        signed_val = Decimal(info["net_signed"])  # type: ignore[arg-type]
        if cnt == 0 and signed_val == 0:
            continue
        if etype in {LedgerEntryType.reserve_transfer, LedgerEntryType.other_income} or signed_val > 0:
            inflow_items.append((cat_name, etype, cnt, signed_val))
        else:
            outflow_items.append((cat_name, etype, cnt, signed_val))

    inflow_items.sort(key=lambda item: abs(item[3]), reverse=True)
    outflow_items.sort(key=lambda item: abs(item[3]), reverse=True)

    group_header_rows: list[int] = []
    outline_ranges: list[tuple[int, int]] = []
    total_active_cat_cnt = 0

    for group_label, group_items in (("收入 / 拨入", inflow_items), ("支出", outflow_items)):
        if not group_items:
            continue
        grp_cnt = sum(x[2] for x in group_items)
        grp_amt = sum((x[3] for x in group_items), Decimal("0"))
        total_active_cat_cnt += grp_cnt
        ws2.append([
            group_label,
            f"共 {len(group_items)} 类",
            "",
            grp_cnt,
            float(grp_amt),
            100.0 if grp_amt != 0 else 0.0,
        ])
        group_header_rows.append(ws2.max_row)
        child_start = ws2.max_row + 1
        for cat_name, etype, cnt, net_amt in group_items:
            pct = (
                float(q_money(abs(net_amt) / abs(grp_amt) * Decimal("100")) or Decimal("0"))
                if grp_amt != 0
                else 0.0
            )
            ws2.append([
                "",
                cat_name,
                ENTRY_TYPE_ZH.get(etype, etype.value),
                cnt,
                float(net_amt),
                pct,
            ])
        child_end = ws2.max_row
        if child_end >= child_start:
            outline_ranges.append((child_start, child_end))

    cat_grand_total_row: int | None = None
    if inflow_items or outflow_items:
        ws2.append(["合计（资金净余额）", "", "", total_active_cat_cnt, float(net_balance), None])
        cat_grand_total_row = ws2.max_row

    style_financial_sheet(
        ws2,
        header_row=1,
        freeze_panes="A2",
        auto_filter=False,
        center_cols={1, 4},
        currency_cols={5},
        percent_cols={6},
        max_width=44,
    )
    for child_start, child_end in outline_ranges:
        ws2.row_dimensions.group(child_start, child_end, outline_level=1, hidden=False)
    for r_idx in group_header_rows:
        for col_idx in range(1, 7):
            c = ws2.cell(row=r_idx, column=col_idx)
            c.font = _BOLD_DARK
            c.fill = _SUBTOTAL_FILL
    if cat_grand_total_row is not None:
        for col_idx in range(1, 7):
            c = ws2.cell(row=cat_grand_total_row, column=col_idx)
            c.font = _BOLD_DARK
            c.fill = _TOTAL_FILL

    # ------------------------------------------------------------------
    # Sheet 3: 资金账本流水 (明细分录)
    # ------------------------------------------------------------------
    ws3 = wb.create_sheet("资金账本流水")
    ws3.append([
        "业务日期",
        "店铺 / 归属",
        "方向",
        "账务性质",
        "收支分类",
        "金额(CNY)",
        "订单号",
        "采购平台",
        "采购单号",
        "状态",
        "备注",
        "登记人",
    ])

    for e in rows:
        store_text = store_names.get(e.store_id, "—") if e.store_id else "公共资金"
        status_text = "已冲销" if e.is_reversed else ("冲销凭证" if e.reversed_entry_id else "有效")
        ws3.append([
            e.business_date.isoformat(),
            store_text,
            "收入" if e.direction == LedgerDirection.inflow else "支出",
            ENTRY_TYPE_ZH.get(e.entry_type, e.entry_type.value),
            e.category,
            float(_signed_amount(e)),
            e.order_ref or "",
            e.vendor_platform or "",
            e.purchase_ref or "",
            status_text,
            e.note or "",
            CREATOR_ZH.get(e.created_by, e.created_by),
        ])

    detail_last_data_row = ws3.max_row
    detail_total_row: int | None = None
    if rows:
        ws3.append([
            "合计",
            f"共 {len(rows)} 笔",
            "",
            "",
            "",
            float(net_balance),
            "",
            "",
            "",
            "",
            "",
            "",
        ])
        detail_total_row = ws3.max_row

    style_financial_sheet(
        ws3,
        header_row=1,
        freeze_panes="C2",
        auto_filter=False,
        center_cols={1, 3, 10},
        currency_cols={6},
        max_width=44,
    )

    # Row-level semantic formatting for data rows
    for idx, e in enumerate(rows, start=2):
        amt_cell = ws3.cell(row=idx, column=6)
        dir_cell = ws3.cell(row=idx, column=3)
        cat_cell = ws3.cell(row=idx, column=5)
        status_cell = ws3.cell(row=idx, column=10)
        if e.is_reversed or e.reversed_entry_id:
            for col_idx in range(1, 13):
                ws3.cell(row=idx, column=col_idx).font = _MUTED_FONT
            if e.is_reversed:
                cat_cell.font = _MUTED_STRIKE_FONT
                amt_cell.font = _MUTED_STRIKE_FONT
            status_cell.fill = _MUTED_BADGE_FILL
        elif e.direction == LedgerDirection.inflow:
            dir_cell.font = _BOLD_POSITIVE
            amt_cell.font = _BOLD_POSITIVE
        else:
            amt_cell.font = _BOLD_DARK

    if detail_total_row is not None:
        for col_idx in range(1, 13):
            c = ws3.cell(row=detail_total_row, column=col_idx)
            c.font = _BOLD_DARK
            c.fill = _TOTAL_FILL
        ws3.cell(row=detail_total_row, column=6).font = _BOLD_NEGATIVE if net_balance < 0 else _BOLD_POSITIVE

    if detail_last_data_row >= 1:
        ws3.auto_filter.ref = f"A1:{get_column_letter(12)}{detail_last_data_row}"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
