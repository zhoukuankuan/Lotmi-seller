import { Tooltip } from 'antd';
import type { components } from '@/shared/api/schema';
import { Badge } from '@/shared/ui/Badge';
import { formatCurrency } from '@/shared/utils/cn';

type StoreProductItem = components['schemas']['StoreProductItem'];

const INDEX_BADGE: Record<string, { label: string; tone: 'emerald' | 'amber' | 'rose' | 'neutral' }> = {
  GREEN: { label: '绿标', tone: 'emerald' },
  YELLOW: { label: '黄标', tone: 'amber' },
  RED: { label: '红标', tone: 'rose' },
  WITHOUT_INDEX: { label: '无指数', tone: 'neutral' },
};

export function PriceIndexCell({ item }: { item: StoreProductItem }) {
  const meta = INDEX_BADGE[item.price_index_color] ?? INDEX_BADGE.WITHOUT_INDEX;
  const diffNum =
    item.price_index_diff_pct !== null && item.price_index_diff_pct !== undefined
      ? Number(item.price_index_diff_pct)
      : null;

  const refDisplay = item.price_index_ref_price
    ? formatCurrency(item.price_index_ref_price, item.price_index_ref_currency || item.currency_code)
    : item.price_index_ref_rub
      ? formatCurrency(item.price_index_ref_rub, 'RUB')
      : null;

  const tooltipParts: string[] = [];
  if (item.price_index_value) tooltipParts.push(`价格指数比值：${item.price_index_value}`);
  if (refDisplay) tooltipParts.push(`站内同款参考最低价：${refDisplay}`);
  if (item.price_index_ref_rub && item.price_index_ref_price) {
    tooltipParts.push(`卢布参考价：${formatCurrency(item.price_index_ref_rub, 'RUB')}`);
  }

  const content = (
    <div className="space-y-1 whitespace-nowrap">
      <div className="flex items-center gap-1.5">
        <Badge tone={meta.tone}>{meta.label}</Badge>
        {diffNum !== null && Number.isFinite(diffNum) ? (
          <span
            className={`font-mono-num text-xs font-medium ${
              diffNum <= 0 ? 'text-emerald-700' : 'text-red-600'
            }`}
          >
            {diffNum > 0 ? `+${diffNum.toFixed(1)}%` : `${diffNum.toFixed(1)}%`}
          </span>
        ) : null}
      </div>
      {refDisplay ? (
        <div className="font-mono-num text-xs text-muted-foreground">{refDisplay}</div>
      ) : null}
    </div>
  );

  return tooltipParts.length > 0 ? (
    <Tooltip title={tooltipParts.join(' · ')}>{content}</Tooltip>
  ) : (
    content
  );
}
