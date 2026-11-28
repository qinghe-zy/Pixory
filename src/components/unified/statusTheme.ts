/**
 * 统一状态语义色彩映射（src/components/unified/statusTheme.ts）
 *
 * 所有状态点、卡片边框、提示背景与状态文案颜色均直接引用 Design Tokens，
 * 避免在多个组件中重复散落 switch-case。
 */
import { colors } from '../../design/tokens';

export type UnifiedStatusTone = 'running' | 'waiting' | 'success' | 'error' | 'neutral';

export interface UnifiedStatusTheme {
  dot: string;
  text: string;
  tintBackground: string;
  border: string;
}

export function resolveStatusTheme(tone: UnifiedStatusTone): UnifiedStatusTheme {
  switch (tone) {
    case 'running':
      return {
        dot: colors.primary.default,
        text: colors.primary.default,
        tintBackground: colors.background.soft,
        border: colors.border.strong,
      };
    case 'waiting':
      return {
        dot: colors.semantic.warning,
        text: colors.semantic.warning,
        tintBackground: colors.semantic.warningBackground,
        border: colors.semantic.warning,
      };
    case 'success':
      return {
        dot: colors.semantic.taskSuccess,
        text: colors.semantic.taskSuccess,
        tintBackground: colors.semantic.successBackground,
        border: colors.border.default,
      };
    case 'error':
      return {
        dot: colors.semantic.danger,
        text: colors.semantic.danger,
        tintBackground: colors.semantic.dangerBackground,
        border: colors.semantic.danger,
      };
    case 'neutral':
    default:
      return {
        dot: colors.text.secondary,
        text: colors.text.secondary,
        tintBackground: colors.background.soft,
        border: colors.border.default,
      };
  }
}
