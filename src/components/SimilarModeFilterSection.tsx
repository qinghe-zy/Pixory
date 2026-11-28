import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { rhythm, spacing, typography, colors } from '../design/tokens';
import type { PaletteToneVariant, VisualSimilarityMode } from '../utils/visualSimilarity';
import { FilterOptionChip } from './AssetFilterDrawer';

export interface SimilarModeFilterSectionProps {
  similarityMode: VisualSimilarityMode;
  onChangeSimilarityMode: (mode: VisualSimilarityMode) => void;
  paletteToneVariant: PaletteToneVariant;
  onChangePaletteToneVariant: (variant: PaletteToneVariant) => void;
}

const MODE_OPTIONS: ReadonlyArray<{ id: VisualSimilarityMode; label: string }> = [
  { id: 'balanced', label: '综合' },
  { id: 'composition', label: '同构图' },
  { id: 'lighting', label: '纯光影' },
  { id: 'palette', label: '同色调' },
];

/**
 * Reusable drawer filter section shown when a gallery is in "找同频" mode,
 * enabling mode and complementary-hue switches without leaving the list.
 */
export const SimilarModeFilterSection = memo(function SimilarModeFilterSection({
  similarityMode,
  onChangeSimilarityMode,
  paletteToneVariant,
  onChangePaletteToneVariant,
}: SimilarModeFilterSectionProps) {
  return (
    <View style={styles.section}>
      <Text style={styles.title}>同频维度</Text>
      <View style={styles.grid}>
        {MODE_OPTIONS.map((opt) => (
          <FilterOptionChip
            key={opt.id}
            label={opt.label}
            onPress={() => onChangeSimilarityMode(opt.id)}
            selected={similarityMode === opt.id}
          />
        ))}
      </View>
      {similarityMode === 'palette' ? (
        <View style={styles.grid}>
          <FilterOptionChip
            label="同色呼应"
            onPress={() => onChangePaletteToneVariant('similar')}
            selected={paletteToneVariant === 'similar'}
          />
          <FilterOptionChip
            label="撞色 +180°"
            onPress={() => onChangePaletteToneVariant('complementary')}
            selected={paletteToneVariant === 'complementary'}
          />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  section: {
    gap: rhythm.cardContentGap,
  },
  title: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: rhythm.compactGridGap,
  },
});
