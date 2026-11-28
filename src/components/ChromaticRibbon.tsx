import { Ionicons } from '@expo/vector-icons';
import { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors, radius, rhythm, spacing, typography } from '../design/tokens';
import {
  CHROMATIC_HUE_BANDS,
  CHROMATIC_TONE_OPTIONS,
  type ChromaticToneFilter,
  type ImageColorHueBucket,
} from '../utils/colorSpectrum';

const PILL_HIT_SLOP = { top: 7, bottom: 7, left: 2, right: 2 } as const;

export interface ChromaticRibbonProps {
  value: ImageColorHueBucket | null;
  onChange: (next: ImageColorHueBucket | null) => void;
  compact?: boolean;
  tone?: ChromaticToneFilter | null;
  onChangeTone?: (next: ChromaticToneFilter | null) => void;
  includeSecondaryPalette?: boolean;
  onToggleSecondaryPalette?: () => void;
  coverage?: { totalCount: number; readyCount: number } | null;
}

/**
 * Editorial chromatic hue spectrum bar allowing single-tap mood/color filtering,
 * progressive perceptual tone refinement (`明亮/柔和/深邃`), secondary palette recall,
 * and unobtrusive visual-index backfill coverage status.
 */
export const ChromaticRibbon = memo(function ChromaticRibbon({
  value,
  onChange,
  compact = false,
  tone = null,
  onChangeTone,
  includeSecondaryPalette = false,
  onToggleSecondaryPalette,
  coverage = null,
}: ChromaticRibbonProps) {
  const showSecondaryRow =
    (value !== null || tone !== null) && (Boolean(onChangeTone) || Boolean(onToggleSecondaryPalette));
  const coveragePct =
    coverage && coverage.totalCount > 0
      ? Math.min(100, Math.floor((coverage.readyCount / coverage.totalCount) * 100))
      : null;

  const secondaryControls = showSecondaryRow ? (
    <>
      {onChangeTone ? (
        <>
          <Pressable
            accessibilityLabel="全部明暗基调"
            accessibilityRole="button"
            accessibilityState={{ selected: tone === null }}
            hitSlop={PILL_HIT_SLOP}
            onPress={() => onChangeTone(null)}
            style={({ pressed }) => [
              styles.subPill,
              tone === null && styles.subPillActive,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.subPillText, tone === null && styles.subPillTextActive]}>
              全部
            </Text>
          </Pressable>
          {CHROMATIC_TONE_OPTIONS.map((option) => {
            const selected = tone === option.id;
            return (
              <Pressable
                key={option.id}
                accessibilityLabel={`按${option.label}基调筛选`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                hitSlop={PILL_HIT_SLOP}
                onPress={() => onChangeTone(selected ? null : option.id)}
                style={({ pressed }) => [
                  styles.subPill,
                  selected && styles.subPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.subPillText, selected && styles.subPillTextActive]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </>
      ) : null}

      {value !== null && onToggleSecondaryPalette ? (
        <Pressable
          accessibilityLabel={includeSecondaryPalette ? '切换为主色优先' : '切换为含主要配色'}
          accessibilityRole="button"
          accessibilityState={{ selected: includeSecondaryPalette }}
          hitSlop={PILL_HIT_SLOP}
          onPress={onToggleSecondaryPalette}
          style={({ pressed }) => [
            styles.subPill,
            includeSecondaryPalette && styles.subPillGoldActive,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            color={includeSecondaryPalette ? colors.text.primary : colors.text.secondary}
            name={includeSecondaryPalette ? 'layers' : 'layers-outline'}
            size={12}
          />
          <Text
            style={[
              styles.subPillText,
              includeSecondaryPalette && styles.subPillGoldTextActive,
            ]}
          >
            {includeSecondaryPalette ? '含主要配色' : '主色优先'}
          </Text>
        </Pressable>
      ) : null}
    </>
  ) : null;

  return (
    <View style={styles.wrapper}>
      <ScrollView
        contentContainerStyle={[styles.row, compact && styles.rowCompact]}
        horizontal
        showsHorizontalScrollIndicator={false}
      >
        <Pressable
          accessibilityLabel="全部色彩"
          accessibilityRole="button"
          accessibilityState={{ selected: value === null }}
          hitSlop={PILL_HIT_SLOP}
          onPress={() => onChange(null)}
          style={({ pressed }) => [
            styles.allPill,
            value === null && styles.allPillActive,
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.allPillText, value === null && styles.allPillTextActive]}>
            全部色系
          </Text>
        </Pressable>

        {CHROMATIC_HUE_BANDS.map((band) => {
          const selected = value === band.id;
          return (
            <Pressable
              key={band.id}
              accessibilityLabel={`按${band.label}色系筛选`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              hitSlop={PILL_HIT_SLOP}
              onPress={() => onChange(selected ? null : band.id)}
              style={({ pressed }) => [
                styles.swatchPill,
                selected && styles.swatchPillSelected,
                pressed && styles.pressed,
              ]}
            >
              <View
                style={[
                  styles.swatchDot,
                  selected && styles.swatchDotSelected,
                  { backgroundColor: band.swatchHex },
                ]}
              />
              <Text style={[styles.swatchLabel, selected && styles.swatchLabelSelected]}>
                {band.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {showSecondaryRow ? (
        compact ? (
          <View style={[styles.subRow, styles.subRowCompact]}>
            {secondaryControls}
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.subRow}
            horizontal
            showsHorizontalScrollIndicator={false}
          >
            {secondaryControls}
          </ScrollView>
        )
      ) : null}

      {coveragePct !== null && coveragePct < 95 ? (
        <View style={[styles.coverageCapsule, compact && styles.coverageCapsuleCompact]}>
          <Ionicons color={colors.text.tertiary} name="color-filter-outline" size={11} />
          <Text style={styles.coverageText}>
            {`光谱精细解析中 ${coveragePct}% · 闲时自动继续`}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    gap: rhythm.microGap,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[1],
    paddingVertical: spacing[1],
  },
  rowCompact: {
    paddingHorizontal: 0,
  },
  allPill: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 30, // Compact pill height; PILL_HIT_SLOP reaches >= 44dp touch height
    paddingHorizontal: spacing[3],
  },
  allPillActive: {
    backgroundColor: colors.primary.default,
  },
  allPillText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  allPillTextActive: {
    color: colors.text.inverse,
  },
  swatchPill: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.microGap,
    minHeight: 30, // Expanded to >= 44dp via PILL_HIT_SLOP
    paddingHorizontal: spacing[2] + 2, // Balanced 10dp pill inset between 8dp and 12dp tokens
    paddingVertical: spacing[1],
  },
  swatchPillSelected: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  swatchDot: {
    borderColor: colors.border.strong,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 11, // Compact swatch circle sized for 30dp ribbon pill
    width: 11,
  },
  swatchDotSelected: {
    borderColor: colors.overlay.heroSurface,
  },
  swatchLabel: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '500',
  },
  swatchLabelSelected: {
    color: colors.text.inverse,
    fontWeight: '600',
  },
  subRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingHorizontal: spacing[1],
    paddingTop: spacing[1] / 2, // Half-step vertical alignment inside drawer
  },
  subRowCompact: {
    flexWrap: 'wrap',
    paddingHorizontal: 0,
  },
  subPill: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.microGap,
    minHeight: 26, // Secondary pill expanded to >= 44dp via PILL_HIT_SLOP
    paddingHorizontal: spacing[2] + 2, // Balanced 10dp pill inset between 8dp and 12dp tokens
    paddingVertical: spacing[1],
  },
  subPillActive: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  subPillText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  subPillTextActive: {
    color: colors.text.inverse,
    fontWeight: '600',
  },
  subPillGoldActive: {
    backgroundColor: colors.overlay.selectedGold,
    borderColor: colors.text.gold,
  },
  subPillGoldTextActive: {
    color: colors.text.primary,
    fontWeight: '600',
  },
  coverageCapsule: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: rhythm.microGap,
    marginHorizontal: spacing[1],
    marginTop: spacing[1] / 2, // Subtle visual breathing room below subRow
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  coverageCapsuleCompact: {
    marginHorizontal: 0,
  },
  coverageText: {
    ...typography.textStyles.micro,
    color: colors.text.tertiary,
  },
  pressed: {
    opacity: 0.72,
  },
});
