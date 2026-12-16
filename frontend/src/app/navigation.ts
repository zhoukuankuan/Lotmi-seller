import {
  BarChart3,
  Coins,
  FileSpreadsheet,
  Package,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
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
    key: 'master-data',
    title: '基础资料',
    items: [
      { key: 'costs', label: 'SKU 成本', path: '/costs', icon: Package },
      { key: 'rates', label: '汇率管理', path: '/rates', icon: Coins },
      { key: 'fee-rules', label: '费率规则', path: '/fee-rules', icon: SlidersHorizontal },
    ],
  },
];

export const SYSTEM_NAV_GROUP: NavGroup = {
  key: 'system',
  title: '系统设置',
  items: [
    { key: 'stores', label: '店铺与同步', path: '/stores', icon: RefreshCw },
    { key: 'users', label: '账号与权限', path: '/users', icon: ShieldCheck, adminOnly: true },
  ],
};
