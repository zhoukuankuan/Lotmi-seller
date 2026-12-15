import type { ThemeConfig } from 'antd';

/**
 * shadcn/ui Zinc Design Tokens for Ant Design 6.
 * AntD is strictly scoped to 5 controls: DatePicker/RangePicker, searchable Select,
 * Popconfirm, Tooltip, and Dropdown — styled 1:1 with shadcn Zinc primitives.
 */
export const lotmiAntdTheme: ThemeConfig = {
  token: {
    colorPrimary: '#18181b',
    colorInfo: '#18181b',
    colorSuccess: '#059669',
    colorWarning: '#d97706',
    colorError: '#dc2626',
    colorTextBase: '#09090b',
    colorTextSecondary: '#71717a',
    colorBgBase: '#ffffff',
    colorBgContainer: '#ffffff',
    colorBgLayout: '#fafafa',
    colorBorder: '#e4e4e7',
    colorBorderSecondary: '#f4f4f5',
    borderRadius: 6,
    borderRadiusLG: 8,
    controlHeight: 36,
    fontSize: 13,
    fontFamily:
      '"Inter", "Plus Jakarta Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", system-ui, -apple-system, sans-serif',
    controlOutline: 'rgba(24, 24, 27, 0.1)',
    controlOutlineWidth: 2,
    boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
    boxShadowSecondary: '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 4px 10px -4px rgba(0, 0, 0, 0.06)',
  },
  components: {
    Select: {
      optionSelectedBg: '#f4f4f5',
      optionSelectedColor: '#09090b',
      optionActiveBg: '#fafafa',
      hoverBorderColor: '#a1a1aa',
      activeBorderColor: '#18181b',
    },
    DatePicker: {
      activeBorderColor: '#18181b',
      hoverBorderColor: '#a1a1aa',
      cellActiveWithRangeBg: '#f4f4f5',
      cellRangeBorderColor: '#d4d4d8',
    },
    Tooltip: {
      colorBgSpotlight: '#18181b',
    },
    Dropdown: {
      controlItemBgHover: '#f4f4f5',
    },
  },
};
