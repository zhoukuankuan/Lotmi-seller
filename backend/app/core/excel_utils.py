"""Shared OpenPyXL styling and download header utilities for financial Excel exports."""

import re
from urllib.parse import quote

from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

HEADER_FILL = PatternFill(start_color="0B2A3A", end_color="0B2A3A", fill_type="solid")
HEADER_FONT = Font(name="Microsoft YaHei", size=10, bold=True, color="FFFFFF")
BODY_FONT = Font(name="Microsoft YaHei", size=10, color="18181B")
ZEBRA_FILL = PatternFill(start_color="FAF9F6", end_color="FAF9F6", fill_type="solid")
THIN_SIDE = Side(style="thin", color="E6E5E0")
CELL_BORDER = Border(left=THIN_SIDE, right=THIN_SIDE, top=THIN_SIDE, bottom=THIN_SIDE)

FMT_MONEY_ORIG = "#,##0.00;[RED]-#,##0.00;-"
FMT_MONEY_CNY = "¥#,##0.00;[RED]-¥#,##0.00;-"
FMT_RATE = "0.0000"
FMT_PERCENT = '0.00"%"'


def _display_width(value: object) -> float:
    """Estimate visual column width in Excel units (CJK = 2.0, ASCII = 1.1)."""
    if value is None:
        return 0.0
    text = str(value)
    if not text:
        return 0.0
    width = 0.0
    for ch in text:
        width += 2.0 if ord(ch) > 127 else 1.05
    return width


def style_financial_sheet(
    ws: Worksheet,
    *,
    header_row: int = 1,
    freeze_panes: str | None = "A2",
    auto_filter: bool = True,
    numeric_cols: set[int] | None = None,
    currency_cols: set[int] | None = None,
    rate_cols: set[int] | None = None,
    percent_cols: set[int] | None = None,
    center_cols: set[int] | None = None,
    min_width: int = 10,
    max_width: int = 44,
    zebra: bool = True,
) -> None:
    """Apply consistent financial workbook styling, formats, freeze panes, and auto-widths."""
    numeric_cols = numeric_cols or set()
    currency_cols = currency_cols or set()
    rate_cols = rate_cols or set()
    percent_cols = percent_cols or set()
    center_cols = center_cols or set()
    right_cols = numeric_cols | currency_cols | rate_cols | percent_cols

    max_col = ws.max_column or 1
    max_row = ws.max_row or header_row
    col_widths: dict[int, float] = {c: float(min_width) for c in range(1, max_col + 1)}

    # Style header row
    ws.row_dimensions[header_row].height = 26
    for col_idx in range(1, max_col + 1):
        cell = ws.cell(row=header_row, column=col_idx)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.border = CELL_BORDER
        cell.alignment = Alignment(
            horizontal="center" if col_idx in center_cols else "left",
            vertical="center",
        )
        header_pad = 8.5 if auto_filter else 4.5
        col_widths[col_idx] = max(col_widths[col_idx], _display_width(cell.value) + header_pad)

    # Style data rows
    for row_idx in range(header_row + 1, max_row + 1):
        ws.row_dimensions[row_idx].height = 20
        use_zebra = zebra and (row_idx - header_row) % 2 == 0
        for col_idx in range(1, max_col + 1):
            cell = ws.cell(row=row_idx, column=col_idx)
            cell.font = BODY_FONT
            cell.border = CELL_BORDER
            if use_zebra:
                cell.fill = ZEBRA_FILL

            if col_idx in right_cols:
                cell.alignment = Alignment(horizontal="right", vertical="center")
            elif col_idx in center_cols:
                cell.alignment = Alignment(horizontal="center", vertical="center")
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center")

            if cell.value is not None:
                if col_idx in currency_cols:
                    cell.number_format = FMT_MONEY_CNY
                elif col_idx in numeric_cols:
                    cell.number_format = FMT_MONEY_ORIG
                elif col_idx in rate_cols:
                    cell.number_format = FMT_RATE
                elif col_idx in percent_cols:
                    cell.number_format = FMT_PERCENT

            # Measure formatted width conservatively (add extra room for ¥ / , / %)
            w = _display_width(cell.value)
            if col_idx in currency_cols and cell.value is not None:
                w += 3.5
            elif col_idx in (numeric_cols | percent_cols) and cell.value is not None:
                w += 2.5
            col_widths[col_idx] = max(col_widths[col_idx], w + 2.5)

    for col_idx, width in col_widths.items():
        ws.column_dimensions[get_column_letter(col_idx)].width = min(max(width, float(min_width)), float(max_width))

    if freeze_panes:
        ws.freeze_panes = freeze_panes
    if auto_filter and max_row >= header_row:
        ws.auto_filter.ref = f"A{header_row}:{get_column_letter(max_col)}{max_row}"


def build_download_headers(filename_zh: str, fallback_ascii: str) -> dict[str, str]:
    """Build Content-Disposition headers with RFC 5987 UTF-8 filename for Chinese names."""
    safe_zh = re.sub(r'[\\/:*?"<>|]+', "_", filename_zh).strip() or fallback_ascii
    encoded = quote(safe_zh, safe="")
    return {
        "Content-Disposition": f'attachment; filename="{fallback_ascii}"; filename*=UTF-8\'\'{encoded}'
    }
