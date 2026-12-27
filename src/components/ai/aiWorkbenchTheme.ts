import { StyleSheet } from 'react-native';

import { colors, shadows } from '../../design/tokens';

/**
 * Warm Editorial Workbench Palette for Long Chat (`长聊工作台`).
 * Keeps `aiLightTheme.ts` untouched for legacy policy compatibility while
 * unifying workbench surfaces, dialogs, and sheets around cotton paper & 4-tier ink.
 */
export const aiWorkbenchColors = {
  canvas: colors.list.paperCanvas, // #FAFAF8
  card: '#FCFBF8', // Pure opaque warm paper (safe with shadows.xs on Android)
  surface: '#FFFFFF',
  plate: colors.list.paperPlate, // #F4F2EC
  stamp: colors.list.paperStamp, // #EFECE6
  iconWell: colors.list.paperWarmIcon, // #F2EFE9
  inkPrimary: colors.list.inkPrimary, // #18181B
  inkBody: colors.list.inkBody, // #26262B
  inkSecondary: colors.list.inkSecondary, // #6E6E77
  inkMuted: colors.list.inkMuted, // #9898A2
  onPrimary: '#FFFFFF',
  hairline: colors.list.hairline,
  borderSubtle: colors.list.borderSubtle,
  borderMedium: colors.list.borderMedium,
  rowPressed: colors.list.rowPressed,
  rowPinned: colors.list.rowPinned,
  success: colors.semantic.taskSuccess,
  successSoft: 'rgba(54, 131, 103, 0.11)',
  warning: '#8E6B32',
  warningSoft: 'rgba(184, 148, 90, 0.14)',
  danger: colors.list.terracotta,
  dangerSoft: '#FFF6F4',
  dangerBorder: 'rgba(184, 80, 60, 0.24)',
  scrim: 'rgba(18, 18, 20, 0.42)',
} as const;

export const aiWorkbenchSurfaceCardStyle = {
  backgroundColor: aiWorkbenchColors.card,
  borderColor: aiWorkbenchColors.borderSubtle,
  borderWidth: StyleSheet.hairlineWidth,
  ...shadows.xs,
} as const;
