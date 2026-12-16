import {
  BarChart3,
  Blocks,
  Boxes,
  Calculator,
  Coins,
  Compass,
  FileSpreadsheet,
  Megaphone,
  Monitor,
  Package,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Tag,
  TrendingUp,
  UploadCloud,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { isRoleAllowed, ROUTE_ALLOWED_ROLES, type UserRole } from '@/modules/auth/permissions';

export type NavItemStatus = 'active' | 'planned';

export interface NavChildItem {
  key: string;
  label: string;
  path: string;
  allowedRoles: UserRole[];
  status?: NavItemStatus;
}

export interface NavItem {
  key: string;
  label: string;
  path: string;
  icon: LucideIcon;
  allowedRoles: UserRole[];
  status?: NavItemStatus;
  children?: NavChildItem[];
}

export interface NavGroup {
  key: string;
  title: string;
  collapsible?: boolean;
  items: NavItem[];
}

export interface FlatNavItem {
  key: string;
  label: string;
  path: string;
  icon: LucideIcon;
  groupKey: string;
  groupTitle: string;
  parentLabel?: string;
}

export interface ActiveNavTrail {
  group: NavGroup;
  item: NavItem;
  child?: NavChildItem;
}

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'analytics',
    title: '经营分析',
    collapsible: true,
    items: [
      {
        key: 'dashboard',
        label: '经营总览',
        path: '/dashboard',
        icon: BarChart3,
        allowedRoles: ROUTE_ALLOWED_ROLES['/dashboard'],
        status: 'active',
      },
      {
        key: 'sku-economics',
        label: 'SKU 盈利',
        path: '/sku-economics',
        icon: TrendingUp,
        allowedRoles: ROUTE_ALLOWED_ROLES['/sku-economics'],
        status: 'active',
      },
      {
        key: 'profit-guard',
        label: '利润体检与止损',
        path: '/profit-guard',
        icon: ShieldAlert,
        allowedRoles: ROUTE_ALLOWED_ROLES['/profit-guard'],
        status: 'planned',
      },
      {
        key: 'datascreen',
        label: '数据大屏',
        path: '/datascreen',
        icon: Monitor,
        allowedRoles: ROUTE_ALLOWED_ROLES['/datascreen'],
        status: 'planned',
      },
    ],
  },
  {
    key: 'orders-finance',
    title: '订单与财务',
    collapsible: true,
    items: [
      {
        key: 'orders',
        label: '订单经营利润',
        path: '/orders',
        icon: ShoppingBag,
        allowedRoles: ROUTE_ALLOWED_ROLES['/orders'],
        status: 'active',
      },
      {
        key: 'settlement',
        label: '平台结算',
        path: '/settlement',
        icon: FileSpreadsheet,
        allowedRoles: ROUTE_ALLOWED_ROLES['/settlement'],
        status: 'active',
      },
      {
        key: 'ledger',
        label: '资金账本',
        path: '/ledger',
        icon: Wallet,
        allowedRoles: ROUTE_ALLOWED_ROLES['/ledger'],
        status: 'active',
      },
    ],
  },
  {
    key: 'operations-growth',
    title: '运营与营销',
    collapsible: true,
    items: [
      {
        key: 'pricing',
        label: '价格计算器',
        path: '/pricing',
        icon: Calculator,
        allowedRoles: ROUTE_ALLOWED_ROLES['/pricing'],
        status: 'active',
      },
      {
        key: 'promotions',
        label: '价格与促销',
        path: '/promotions',
        icon: Tag,
        allowedRoles: ROUTE_ALLOWED_ROLES['/promotions'],
        status: 'planned',
        children: [
          {
            key: 'promotions-prices',
            label: '调价与价格指数',
            path: '/promotions/prices',
            allowedRoles: ROUTE_ALLOWED_ROLES['/promotions'],
            status: 'planned',
          },
          {
            key: 'promotions-campaigns',
            label: '营销活动',
            path: '/promotions/campaigns',
            allowedRoles: ROUTE_ALLOWED_ROLES['/promotions'],
            status: 'planned',
          },
          {
            key: 'promotions-auto-delete',
            label: '自动删促销',
            path: '/promotions/auto-delete',
            allowedRoles: ROUTE_ALLOWED_ROLES['/promotions'],
            status: 'planned',
          },
        ],
      },
      {
        key: 'advertising',
        label: '广告投放',
        path: '/advertising',
        icon: Megaphone,
        allowedRoles: ROUTE_ALLOWED_ROLES['/advertising'],
        status: 'planned',
        children: [
          {
            key: 'advertising-monitor',
            label: '投放监控',
            path: '/advertising/monitor',
            allowedRoles: ROUTE_ALLOWED_ROLES['/advertising'],
            status: 'planned',
          },
          {
            key: 'advertising-rules',
            label: '自动规则',
            path: '/advertising/rules',
            allowedRoles: ROUTE_ALLOWED_ROLES['/advertising'],
            status: 'planned',
          },
        ],
      },
    ],
  },
  {
    key: 'catalog-listing',
    title: '商品与上架',
    collapsible: true,
    items: [
      {
        key: 'products',
        label: '商品管控',
        path: '/products',
        icon: Boxes,
        allowedRoles: ROUTE_ALLOWED_ROLES['/products'],
        status: 'planned',
        children: [
          {
            key: 'products-list',
            label: '在售 SKU 列表',
            path: '/products/list',
            allowedRoles: ROUTE_ALLOWED_ROLES['/products'],
            status: 'planned',
          },
          {
            key: 'products-stocks',
            label: '库存管控',
            path: '/products/stocks',
            allowedRoles: ROUTE_ALLOWED_ROLES['/products'],
            status: 'planned',
          },
          {
            key: 'products-migration',
            label: '店铺迁移',
            path: '/products/migration',
            allowedRoles: ROUTE_ALLOWED_ROLES['/products'],
            status: 'planned',
          },
        ],
      },
      {
        key: 'selection',
        label: '选品中心',
        path: '/selection',
        icon: Compass,
        allowedRoles: ROUTE_ALLOWED_ROLES['/selection'],
        status: 'planned',
      },
      {
        key: 'listing',
        label: '采集上架',
        path: '/listing',
        icon: UploadCloud,
        allowedRoles: ROUTE_ALLOWED_ROLES['/listing'],
        status: 'planned',
        children: [
          {
            key: 'listing-inbox',
            label: '采集箱',
            path: '/listing/inbox',
            allowedRoles: ROUTE_ALLOWED_ROLES['/listing'],
            status: 'planned',
          },
          {
            key: 'listing-publish',
            label: '自动上架',
            path: '/listing/publish',
            allowedRoles: ROUTE_ALLOWED_ROLES['/listing'],
            status: 'planned',
          },
          {
            key: 'listing-templates',
            label: '发布模板',
            path: '/listing/templates',
            allowedRoles: ROUTE_ALLOWED_ROLES['/listing'],
            status: 'planned',
          },
        ],
      },
    ],
  },
  {
    key: 'extensions',
    title: 'AI 与扩展',
    collapsible: true,
    items: [
      {
        key: 'ai-studio',
        label: 'AI 工作室',
        path: '/ai',
        icon: Sparkles,
        allowedRoles: ROUTE_ALLOWED_ROLES['/ai'],
        status: 'planned',
        children: [
          {
            key: 'ai-assistant',
            label: 'AI 助手',
            path: '/ai/assistant',
            allowedRoles: ROUTE_ALLOWED_ROLES['/ai'],
            status: 'planned',
          },
          {
            key: 'ai-content',
            label: 'AI 内容与套图',
            path: '/ai/content',
            allowedRoles: ROUTE_ALLOWED_ROLES['/ai'],
            status: 'planned',
          },
        ],
      },
      {
        key: 'browser-extension',
        label: '浏览器插件',
        path: '/extensions/browser',
        icon: Puzzle,
        allowedRoles: ROUTE_ALLOWED_ROLES['/extensions'],
        status: 'planned',
      },
      {
        key: 'plugins',
        label: '插件中心',
        path: '/extensions/plugins',
        icon: Blocks,
        allowedRoles: ROUTE_ALLOWED_ROLES['/extensions'],
        status: 'planned',
      },
    ],
  },
  {
    key: 'master-data',
    title: '基础资料',
    collapsible: true,
    items: [
      {
        key: 'costs',
        label: 'SKU 成本',
        path: '/costs',
        icon: Package,
        allowedRoles: ROUTE_ALLOWED_ROLES['/costs'],
        status: 'active',
      },
      {
        key: 'rates',
        label: '汇率管理',
        path: '/rates',
        icon: Coins,
        allowedRoles: ROUTE_ALLOWED_ROLES['/rates'],
        status: 'active',
      },
      {
        key: 'fee-rules',
        label: '费率规则',
        path: '/fee-rules',
        icon: SlidersHorizontal,
        allowedRoles: ROUTE_ALLOWED_ROLES['/fee-rules'],
        status: 'active',
      },
    ],
  },
];

export const SYSTEM_NAV_GROUP: NavGroup = {
  key: 'system',
  title: '系统设置',
  collapsible: false,
  items: [
    {
      key: 'stores',
      label: '店铺与同步',
      path: '/stores',
      icon: RefreshCw,
      allowedRoles: ROUTE_ALLOWED_ROLES['/stores'],
      status: 'active',
    },
    {
      key: 'users',
      label: '账号与权限',
      path: '/users',
      icon: ShieldCheck,
      allowedRoles: ROUTE_ALLOWED_ROLES['/users'],
      status: 'active',
    },
  ],
};

export function isPathActive(pathname: string, targetPath: string): boolean {
  return pathname === targetPath || pathname.startsWith(`${targetPath}/`);
}

function isStatusActive(status?: NavItemStatus): boolean {
  return status !== 'planned';
}

export function getVisibleNavGroups(role?: UserRole): NavGroup[] {
  return NAV_GROUPS.map((group) => {
    const visibleItems: NavItem[] = [];
    for (const item of group.items) {
      if (!isStatusActive(item.status) || !isRoleAllowed(role, item.allowedRoles)) {
        continue;
      }
      if (item.children && item.children.length > 0) {
        const visibleChildren = item.children.filter(
          (child) => isStatusActive(child.status) && isRoleAllowed(role, child.allowedRoles),
        );
        if (visibleChildren.length === 0) {
          continue;
        }
        visibleItems.push({ ...item, children: visibleChildren });
      } else {
        visibleItems.push(item);
      }
    }
    return { ...group, items: visibleItems };
  }).filter((group) => group.items.length > 0);
}

export function getVisibleSystemItems(role?: UserRole): NavItem[] {
  return SYSTEM_NAV_GROUP.items.filter(
    (item) => isStatusActive(item.status) && isRoleAllowed(role, item.allowedRoles),
  );
}

export function flattenNavItems(groups: NavGroup[]): FlatNavItem[] {
  const result: FlatNavItem[] = [];
  for (const group of groups) {
    for (const item of group.items) {
      if (item.children && item.children.length > 0) {
        for (const child of item.children) {
          result.push({
            key: child.key,
            label: child.label,
            path: child.path,
            icon: item.icon,
            groupKey: group.key,
            groupTitle: group.title,
            parentLabel: item.label,
          });
        }
      } else {
        result.push({
          key: item.key,
          label: item.label,
          path: item.path,
          icon: item.icon,
          groupKey: group.key,
          groupTitle: group.title,
        });
      }
    }
  }
  return result;
}

export function findActiveNavTrail(
  pathname: string,
  options?: { includePlanned?: boolean },
): ActiveNavTrail | undefined {
  const includePlanned = options?.includePlanned ?? true;
  const allGroups = [...NAV_GROUPS, SYSTEM_NAV_GROUP];
  for (const group of allGroups) {
    for (const item of group.items) {
      if (!includePlanned && !isStatusActive(item.status)) {
        continue;
      }
      if (item.children && item.children.length > 0) {
        for (const child of item.children) {
          if (!includePlanned && !isStatusActive(child.status)) {
            continue;
          }
          if (isPathActive(pathname, child.path)) {
            return { group, item, child };
          }
        }
      }
      if (isPathActive(pathname, item.path)) {
        return { group, item };
      }
    }
  }
  return undefined;
}
