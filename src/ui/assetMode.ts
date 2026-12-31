/**
 * 资产模式（诚实标注）：open 模式。
 * 字体：Inter Variable（拉丁） + Noto Sans SC（中文），SIL OFL 1.1，文件与许可在 public/fonts。
 * 图标：Lucide（ISC），由 src/ui/icons.tsx 统一封装；不含任何苹果私有字体或图标资产。
 */
export const ASSET_MODE = {
  mode: 'open' as const,
  label: 'Inter · Noto Sans SC · Lucide（开源资产）',
  fonts: 'Inter Variable + Noto Sans SC（SIL OFL 1.1）',
  icons: 'Lucide（ISC）',
  privateAssetsPresent: false,
  note: '使用开源资产：Inter Variable、Noto Sans SC（OFL 1.1）与 Lucide 图标（ISC）；字体与许可随 public/fonts 分发，未联网下载。',
};
