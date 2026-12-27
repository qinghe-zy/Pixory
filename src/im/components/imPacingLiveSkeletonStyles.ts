import { StyleSheet } from 'react-native';

import { colors } from '../../design/tokens/colors';
import { radius } from '../../design/tokens/radius';
import { shadows } from '../../design/tokens/shadows';
import { spacing } from '../../design/tokens/spacing';
import { typography } from '../../design/tokens/typography';

export const imPacingSkeletonStyles = StyleSheet.create({
  card: {
    backgroundColor: '#FCFBF8',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    padding: spacing[3],
    ...shadows.xs,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: {
    color: colors.list.inkPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  telemetryPill: {
    backgroundColor: colors.list.paperStamp,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  telemetryText: {
    color: colors.list.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 10,
    includeFontPadding: false,
  },
  stage: {
    backgroundColor: colors.list.paperPlate,
    borderColor: colors.list.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
    height: 126,
    justifyContent: 'flex-start',
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  userCluster: {
    alignItems: 'flex-end',
    gap: 4,
  },
  userRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  userBubble: {
    backgroundColor: colors.list.inkPrimary,
    borderRadius: 8,
    height: 18,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  userSkeletonBar: {
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    borderRadius: 2.5,
    height: 5,
    width: '100%',
  },
  userAvatar: {
    backgroundColor: colors.list.inkSecondary,
    borderRadius: 7,
    height: 14,
    width: 14,
  },
  userAvatarSpacer: {
    height: 14,
    width: 14,
  },
  debounceTrack: {
    backgroundColor: colors.list.borderSubtle,
    borderRadius: 2,
    height: 2,
    marginRight: 19,
    overflow: 'hidden',
    width: 68,
  },
  debounceFill: {
    backgroundColor: colors.list.terracotta,
    height: 2,
    width: '100%',
  },
  companionCluster: {
    alignItems: 'flex-start',
    gap: 5,
  },
  companionRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 5,
  },
  companionAvatar: {
    backgroundColor: colors.list.terracotta,
    borderRadius: 7,
    height: 14,
    marginTop: 2,
    opacity: 0.78,
    width: 14,
  },
  companionAvatarSpacer: {
    height: 14,
    width: 14,
  },
  companionTextBubble: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 19,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  companionBar: {
    backgroundColor: colors.list.inkSecondary,
    borderRadius: 2.5,
    height: 5,
    opacity: 0.55,
  },
  voiceBubble: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    height: 22,
    paddingHorizontal: 8,
  },
  waveRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2.5,
  },
  waveStick: {
    backgroundColor: colors.list.inkPrimary,
    borderRadius: 1,
    opacity: 0.68,
    width: 2,
  },
  voiceSecText: {
    color: colors.list.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 9,
    includeFontPadding: false,
  },
  typingPill: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 3,
    height: 18,
    paddingHorizontal: 8,
  },
  typingDot: {
    backgroundColor: colors.list.inkSecondary,
    borderRadius: 2,
    height: 4,
    width: 4,
  },
});
