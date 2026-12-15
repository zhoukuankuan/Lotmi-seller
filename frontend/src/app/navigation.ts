import {
  BarChart3,
  Coins,
  FileSpreadsheet,
  Package,
  RefreshCw,
  Settings,
  ShoppingBag,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  key: string;
  label: string;
  path: string;
  icon: LucideIcon;
  adminOnly?: boolean;
}

export interface NavGroup {
  key: string;
  title: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'analytics',
    title: '经营分析',
    items: [
      { key: 'dashboard', label: '经营总览', path: '/dashboard', icon: BarChart3 },
      { key: 'sku-economics', label: 'SKU 盈利', path: '/sku-economics', icon: TrendingUp },
    ],
  },
  {
    key: 'orders-finance',
    title: '订单与财务',
    items: [
      { key: 'orders', label: '订单经营利润', path: '/orders', icon: ShoppingBag },
      { key: 'settlement', label: '平台结算', path: '/settlement', icon: FileSpreadsheet },
      { key: 'ledger', label: '资金账本', path: '/ledger', icon: Wallet },
    ],
  },
  {
    key: 'system',
    title: '资料与系统',
    items: [
      { key: 'costs', label: 'SKU 成本', path: '/costs', icon: Package },
      { key: 'rates', label: '汇率管理', path: '/rates', icon: Coins },
      { key: 'stores', label: '店铺与同步', path: '/stores', icon: RefreshCw },
      { key: 'settings', label: '费率与权限', path: '/settings', icon: Settings },
    ],
  },
];
