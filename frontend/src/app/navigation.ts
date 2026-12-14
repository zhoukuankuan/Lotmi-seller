import {
  BarChart3,
  Calculator,
  Coins,
  FileSpreadsheet,
  Megaphone,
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
  phase?: 1 | 2 | 3;
  adminOnly?: boolean;
}

export interface NavGroup {
  key: string;
  title: string;
  extensible?: boolean;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'board',
    title: '经营看板',
    items: [
      { key: 'dashboard', label: '经营总览与待办', path: '/dashboard', icon: BarChart3, phase: 1 },
      { key: 'sku-economics', label: 'SKU 盈利看板', path: '/sku-economics', icon: TrendingUp, phase: 1 },
    ],
  },
  {
    key: 'orders-products',
    title: '订单与商品',
    items: [
      { key: 'orders', label: '订单经营利润', path: '/orders', icon: ShoppingBag, phase: 1 },
      { key: 'costs', label: 'SKU 采购成本', path: '/costs', icon: Package, phase: 1 },
    ],
  },
  {
    key: 'finance',
    title: '财务中心',
    items: [
      { key: 'settlement', label: '平台结算与月报', path: '/settlement', icon: FileSpreadsheet, phase: 1 },
      { key: 'rates', label: '回款与汇率', path: '/rates', icon: Coins, phase: 1 },
      { key: 'ledger', label: '资金账本', path: '/ledger', icon: Wallet, phase: 1 },
    ],
  },
  {
    key: 'operations',
    title: '运营工具',
    extensible: true,
    items: [
      { key: 'advertising', label: '广告投放', path: '/advertising', icon: Megaphone, phase: 3 },
      { key: 'pricing', label: '价格计算器', path: '/pricing', icon: Calculator, phase: 3 },
    ],
  },
  {
    key: 'system',
    title: '系统管理',
    items: [
      { key: 'stores', label: '店铺与同步', path: '/stores', icon: RefreshCw, phase: 1 },
      { key: 'settings', label: '费率规则与权限', path: '/settings', icon: Settings, phase: 1 },
    ],
  },
];
