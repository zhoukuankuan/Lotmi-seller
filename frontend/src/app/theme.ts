import type { ThemeConfig } from 'antd';

/**
 * Mercury / Ramp Modern Fintech Studio Theme for Ant Design 6.
 * Completely removes default AntD blue and heavy ERP chrome.
 */
export const lotmiAntdTheme: ThemeConfig = {
  token: {
    colorPrimary: '#18181B',
    colorInfo: '#18181B',
    colorSuccess: '#047857',
    colorWarning: '#B45309',
    colorError: '#BE123C',
    colorTextBase: '#18181B',
    colorTextSecondary: '#57534E',
    colorBgBase: '#FFFFFF',
    colorBgContainer: '#FFFFFF',
    colorBgLayout: '#F6F6F3',
    colorBorder: '#E6E5E0',
    colorBorderSecondary: '#EFECE6',
    borderRadius: 7,
    borderRadiusLG: 10,
    controlHeight: 34,
    fontSize: 13,
    fontFamily:
      '"Plus Jakarta Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", system-ui, -apple-system, sans-serif',
    controlOutline: 'rgba(24, 24, 27, 0.08)',
    controlOutlineWidth: 2,
    boxShadow: '0 1px 2px rgba(24, 24, 27, 0.04)',
    boxShadowSecondary: '0 10px 30px -10px rgba(24, 24, 27, 0.12)',
  },
  components: {
    Select: {
      optionSelectedBg: '#F6F6F3',
      optionSelectedColor: '#18181B',
      optionActiveBg: '#FAF9F6',
    },
    Segmented: {
      trackBg: '#EFECE6',
      itemSelectedBg: '#FFFFFF',
      itemSelectedColor: '#18181B',
      itemColor: '#57534E',
      itemHoverColor: '#18181B',
    },
    DatePicker: {
      activeBorderColor: '#18181B',
      hoverBorderColor: '#A8A29E',
      cellActiveWithRangeBg: '#F6F6F3',
      cellRangeBorderColor: '#D6D3CD',
    },
    Tooltip: {
      colorBgSpotlight: '#18181B',
    },
  },
};
