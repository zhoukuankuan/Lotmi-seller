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
    title: '经营',
    items: [
      { key: 'dashboard', label: '经营总览', path: '/dashboard', icon: BarChart3, phase: 1 },
      { key: 'sku-economics', label: '商品盈利', path: '/sku-economics', icon: TrendingUp, phase: 1 },
    ],
  },
  {
    key: 'orders-products',
    title: '订单',
    items: [
      { key: 'orders', label: '订单利润', path: '/orders', icon: ShoppingBag, phase: 1 },
      { key: 'costs', label: '货品成本', path: '/costs', icon: Package, phase: 1 },
    ],
  },
  {
    key: 'finance',
    title: '财务',
    items: [
      { key: 'settlement', label: '平台结算', path: '/settlement', icon: FileSpreadsheet, phase: 1 },
      { key: 'rates', label: '汇率管理', path: '/rates', icon: Coins, phase: 1 },
      { key: 'ledger', label: '日常收支', path: '/ledger', icon: Wallet, phase: 1 },
    ],
  },
  {
    key: 'operations',
    title: '工具',
    extensible: true,
    items: [
      { key: 'advertising', label: '广告投放', path: '/advertising', icon: Megaphone, phase: 3 },
      { key: 'pricing', label: '定价测算', path: '/pricing', icon: Calculator, phase: 3 },
    ],
  },
  {
    key: 'system',
    title: '设置',
    items: [
      { key: 'stores', label: '店铺同步', path: '/stores', icon: RefreshCw, phase: 1 },
      { key: 'settings', label: '费率与账号', path: '/settings', icon: Settings, phase: 1 },
    ],
  },
];
