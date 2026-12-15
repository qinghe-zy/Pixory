import { Ionicons } from '@expo/vector-icons';
import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, spacing, typography } from '../../design/tokens';
import {
  formatExifSummaryLine,
  type ParsedAssetHeaderMetadata,
} from '../../services/assetMetadataParser';
import { parsePaletteJsonSwatches } from '../../utils/oklabColor';
import { matchPigmentFootnote } from '../../utils/pigmentFootnote';

export interface SwissGridCellItem {
  key: string;
  label: string;
  value: string;
  subValue?: string | null;
  onPress?: () => void;
  actionGlyph?: boolean;
}

export interface ChromaticSignatureBandProps {
  paletteJson: string | null | undefined;
  onCopyHex: (hex: string, pigmentName?: string | null) => void;
}

/**
 * Edge-to-edge 5px proportional chromatic signature band + monospace HEX swatch ledger.
 * Returns `null` cleanly when palette extraction has not completed yet (no empty gray bar).
 */
export const ChromaticSignatureBand = memo(function ChromaticSignatureBand({
  paletteJson,
  onCopyHex,
}: ChromaticSignatureBandProps) {
  const swatches = useMemo(() => {
    const parsed = parsePaletteJsonSwatches(paletteJson);
    if (parsed.length === 0) {
      return [];
    }
    const totalWeight = parsed.reduce((acc, s) => acc + Math.max(0.01, s.weight), 0);
    return parsed.slice(0, 5).map((s) => ({
      hex: s.hex.toUpperCase(),
      ratio: Math.max(0.04, s.weight / Math.max(0.01, totalWeight)),
      pigment: matchPigmentFootnote(s.hex)?.name ?? null,
    }));
  }, [paletteJson]);

  if (swatches.length === 0) {
    return null;
  }

  return (
    <View style={styles.chromaContainer}>
      <View style={styles.chromaStrip}>
        {swatches.map((swatch, idx) => (
          <View
            key={`${swatch.hex}-${idx}`}
            style={[
              styles.chromaSegment,
              {
                backgroundColor: swatch.hex,
                flex: swatch.ratio,
              },
            ]}
          />
        ))}
      </View>

      <View style={styles.swatchRow}>
        {swatches.map((swatch, idx) => (
          <Pressable
            accessibilityLabel={`复制色值 ${swatch.hex}${swatch.pigment ? ` ${swatch.pigment}` : ''}`}
            accessibilityRole="button"
            key={`${swatch.hex}-chip-${idx}`}
            onPress={() => onCopyHex(swatch.hex, swatch.pigment)}
            style={({ pressed }) => [styles.swatchCell, pressed && styles.pressed]}
          >
            <View style={[styles.swatchDot, { backgroundColor: swatch.hex }]} />
            <View style={styles.swatchTextCol}>
              <Text numberOfLines={1} style={styles.swatchHex}>
                {swatch.hex}
              </Text>
              {swatch.pigment ? (
                <Text numberOfLines={1} style={styles.swatchPigment}>
                  {swatch.pigment}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
});

export interface SwissSpecGridProps {
  cells: readonly SwissGridCellItem[];
}

/**
 * Strict 2-column International Typographic Style hairline ledger with tabular monospace metrics.
 */
export const SwissSpecGrid = memo(function SwissSpecGrid({ cells }: SwissSpecGridProps) {
  const rows = useMemo(() => {
    const out: Array<[SwissGridCellItem, SwissGridCellItem | null]> = [];
    for (let i = 0; i < cells.length; i += 2) {
      out.push([cells[i], cells[i + 1] ?? null]);
    }
    return out;
  }, [cells]);

  if (rows.length === 0) {
    return null;
  }

  return (
    <View style={styles.specGrid}>
      {rows.map(([left, right], rowIndex) => (
        <View
          key={`${left.key}-${right?.key ?? 'empty'}`}
          style={[styles.specRow, rowIndex === rows.length - 1 && styles.specRowLast]}
        >
          <SpecCell item={left} />
          <View style={styles.specColDivider} />
          {right ? <SpecCell item={right} /> : <View style={styles.specCell} />}
        </View>
      ))}
    </View>
  );
});

const SpecCell = memo(function SpecCell({ item }: { item: SwissGridCellItem }) {
  const inner = (
    <>
      <Text numberOfLines={1} style={styles.specLabel}>
        {item.label}
      </Text>
      <View style={styles.specValueRow}>
        <Text numberOfLines={1} style={[styles.specValue, item.onPress && styles.specValueInteractive]}>
          {item.value}
        </Text>
        {item.actionGlyph ? (
          <Ionicons color={colors.gallery.inkPrimary} name="arrow-up-outline" size={12} style={styles.arrowDiag} />
        ) : null}
      </View>
      {item.subValue ? (
        <Text numberOfLines={1} style={styles.specSubValue}>
          {item.subValue}
        </Text>
      ) : null}
    </>
  );

  if (item.onPress) {
    return (
      <Pressable
        accessibilityLabel={`${item.label} ${item.value}`}
        accessibilityRole="button"
        onPress={item.onPress}
        style={({ pressed }) => [styles.specCell, pressed && styles.pressed]}
      >
        {inner}
      </Pressable>
    );
  }

  return <View style={styles.specCell}>{inner}</View>;
});

export interface ArchivalHeaderMetadataSectionProps {
  metadata: ParsedAssetHeaderMetadata | null;
  onCopyText: (text: string, toastLabel: string) => void;
}

const AI_SOURCE_LABEL: Record<string, string> = {
  a1111: 'A1111 / WebUI',
  novelai: 'NovelAI',
  comfyui: 'ComfyUI',
  generic: 'PNG Metadata',
};

/**
 * Displays lossless 64KB Camera EXIF and/or AI PNG Generation Recipe in a restrained Swiss grid.
 * Returns `null` when neither EXIF nor AI metadata is present (zero empty-state clutter).
 */
export const ArchivalHeaderMetadataSection = memo(function ArchivalHeaderMetadataSection({
  metadata,
  onCopyText,
}: ArchivalHeaderMetadataSectionProps) {
  const [promptExpanded, setPromptExpanded] = useState(false);

  const exif = metadata?.exif ?? null;
  const ai = metadata?.ai ?? null;
  const hasExif = Boolean(
    exif && (exif.make || exif.model || exif.lensModel || formatExifSummaryLine(exif) || exif.capturedAt),
  );
  const hasAi = Boolean(ai && (ai.prompt || ai.model || ai.sampler || ai.seed || ai.rawText));

  const exifCells = useMemo<SwissGridCellItem[]>(() => {
    if (!hasExif || !exif) return [];
    const cameraName = [exif.make, exif.model]
      .filter(Boolean)
      .reduce<string[]>((acc, part) => {
        const clean = String(part).trim();
        if (!clean) return acc;
        if (acc.some((existing) => existing.toLowerCase().includes(clean.toLowerCase()))) {
          return acc;
        }
        acc.push(clean);
        return acc;
      }, [])
      .join(' ');
    const exposureLine = formatExifSummaryLine(exif);
    const out: SwissGridCellItem[] = [];
    if (cameraName) {
      out.push({ key: 'exif-camera', label: 'CAMERA', value: cameraName });
    }
    if (exif.lensModel) {
      out.push({ key: 'exif-lens', label: 'LENS', value: exif.lensModel });
    }
    if (exposureLine) {
      out.push({ key: 'exif-exposure', label: 'EXPOSURE', value: exposureLine });
    }
    if (exif.capturedAt) {
      out.push({ key: 'exif-captured', label: 'CAPTURED', value: exif.capturedAt });
    }
    return out;
  }, [exif, hasExif]);

  const aiCells = useMemo<SwissGridCellItem[]>(() => {
    if (!hasAi || !ai) return [];
    const out: SwissGridCellItem[] = [
      {
        key: 'ai-source',
        label: 'GENERATOR',
        value: AI_SOURCE_LABEL[ai.source] ?? 'PNG Recipe',
        subValue: ai.model ?? null,
      },
    ];
    if (ai.sampler || ai.steps) {
      out.push({
        key: 'ai-sampler',
        label: 'SAMPLER / STEPS',
        value: [ai.sampler, ai.steps ? `${ai.steps} steps` : null].filter(Boolean).join(' · '),
      });
    }
    if (ai.cfgScale || ai.seed) {
      out.push({
        key: 'ai-seed',
        label: 'CFG / SEED',
        value: [ai.cfgScale ? `CFG ${ai.cfgScale}` : null, ai.seed ? `#${ai.seed}` : null]
          .filter(Boolean)
          .join(' · '),
      });
    }
    return out;
  }, [ai, hasAi]);

  if (!hasExif && !hasAi) {
    return null;
  }

  const fullRecipeText = ai
    ? [
        ai.prompt ? `Prompt:\n${ai.prompt}` : null,
        ai.negativePrompt ? `Negative:\n${ai.negativePrompt}` : null,
        [
          ai.model ? `Model: ${ai.model}` : null,
          ai.sampler ? `Sampler: ${ai.sampler}` : null,
          ai.steps ? `Steps: ${ai.steps}` : null,
          ai.cfgScale ? `CFG: ${ai.cfgScale}` : null,
          ai.seed ? `Seed: ${ai.seed}` : null,
        ]
          .filter(Boolean)
          .join(', ') || null,
      ]
        .filter(Boolean)
        .join('\n\n')
    : '';

  return (
    <View style={styles.metaSectionWrap}>
      {exifCells.length > 0 ? (
        <View style={styles.metaBlock}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeaderLabel}>OPTICAL EXIF</Text>
            <Text style={styles.sectionHeaderMeta}>64KB HEADER</Text>
          </View>
          <SwissSpecGrid cells={exifCells} />
        </View>
      ) : null}

      {hasAi && ai ? (
        <View style={styles.metaBlock}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeaderLabel}>GENERATION RECIPE</Text>
            <View style={styles.recipeActionRow}>
              {ai.prompt ? (
                <Pressable
                  accessibilityLabel="复制正向提示词"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => onCopyText(ai.prompt!, '正向提示词已复制')}
                  style={({ pressed }) => [styles.inlineActionBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.inlineActionText}>复制正向词</Text>
                </Pressable>
              ) : null}
              {fullRecipeText ? (
                <Pressable
                  accessibilityLabel="复制完整生成参数"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => onCopyText(fullRecipeText, '完整生成参数已复制')}
                  style={({ pressed }) => [styles.inlineActionBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.inlineActionText}>复制全部</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {aiCells.length > 0 ? <SwissSpecGrid cells={aiCells} /> : null}

          {ai.prompt ? (
            <Pressable
              accessibilityLabel={promptExpanded ? '收起提示词' : '展开完整提示词'}
              accessibilityRole="button"
              onPress={() => setPromptExpanded((v) => !v)}
              style={styles.promptBlock}
            >
              <View style={styles.promptLabelRow}>
                <Text style={styles.specLabel}>POSITIVE PROMPT</Text>
                <Text style={styles.promptToggleText}>{promptExpanded ? '收起' : '展开'}</Text>
              </View>
              <Text
                numberOfLines={promptExpanded ? undefined : 4}
                selectable={promptExpanded}
                style={styles.promptBody}
              >
                {ai.prompt}
              </Text>
            </Pressable>
          ) : null}

          {ai.negativePrompt ? (
            <Pressable
              accessibilityLabel={promptExpanded ? '收起负向提示词' : '展开负向提示词'}
              accessibilityRole="button"
              onPress={() => setPromptExpanded((v) => !v)}
              style={[styles.promptBlock, styles.promptBlockBorderTop]}
            >
              <Text style={styles.specLabel}>NEGATIVE PROMPT</Text>
              <Text
                numberOfLines={promptExpanded ? undefined : 2}
                selectable={promptExpanded}
                style={[styles.promptBody, styles.promptBodyMuted]}
              >
                {ai.negativePrompt}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  chromaContainer: {
    backgroundColor: colors.gallery.paperSurface,
    borderBottomColor: colors.gallery.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chromaStrip: {
    flexDirection: 'row',
    height: 5,
    width: '100%',
  },
  chromaSegment: {
    height: '100%',
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    gap: spacing[2],
  },
  swatchCell: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    minHeight: 28,
    paddingRight: spacing[1.5],
  },
  swatchDot: {
    borderColor: colors.gallery.hairlineStrong,
    borderRadius: 2,
    borderWidth: StyleSheet.hairlineWidth,
    height: 12,
    width: 12,
  },
  swatchTextCol: {
    gap: 1,
  },
  swatchHex: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.3,
  },
  swatchPigment: {
    color: colors.gallery.inkMuted,
    fontFamily: typography.family.base,
    fontSize: 9,
  },
  specGrid: {
    backgroundColor: colors.gallery.paperSurface,
    borderBottomColor: colors.gallery.hairlineStrong,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.gallery.hairlineStrong,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  specRow: {
    borderBottomColor: colors.gallery.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
  },
  specRowLast: {
    borderBottomWidth: 0,
  },
  specColDivider: {
    backgroundColor: colors.gallery.hairline,
    width: StyleSheet.hairlineWidth,
  },
  specCell: {
    flex: 1,
    gap: 3,
    minWidth: 0,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  specLabel: {
    color: colors.gallery.inkMuted,
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 1.1,
  },
  specValueRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  specValue: {
    color: colors.gallery.inkPrimary,
    flexShrink: 1,
    fontFamily: typography.family.mono,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
    lineHeight: 17,
  },
  specValueInteractive: {
    textDecorationLine: 'underline',
  },
  specSubValue: {
    color: colors.gallery.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  arrowDiag: {
    transform: [{ rotate: '45deg' }],
  },
  metaSectionWrap: {
    gap: spacing[4],
    marginTop: spacing[4],
  },
  metaBlock: {
    backgroundColor: colors.gallery.paperSurface,
  },
  sectionHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[4],
  },
  sectionHeaderLabel: {
    color: colors.gallery.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 10,
    letterSpacing: 1.2,
  },
  sectionHeaderMeta: {
    color: colors.gallery.inkMuted,
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  recipeActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
  },
  inlineActionBtn: {
    paddingVertical: 2,
  },
  inlineActionText: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    letterSpacing: 0.3,
    textDecorationLine: 'underline',
  },
  promptBlock: {
    backgroundColor: colors.gallery.paperSurface,
    borderBottomColor: colors.gallery.hairlineStrong,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing[1.5],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  promptBlockBorderTop: {
    borderTopColor: colors.gallery.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  promptLabelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  promptToggleText: {
    color: colors.gallery.inkSecondary,
    fontFamily: typography.family.mono,
    fontSize: 10,
  },
  promptBody: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.mono,
    fontSize: 11.5,
    lineHeight: 17.5,
  },
  promptBodyMuted: {
    color: colors.gallery.inkSecondary,
  },
  pressed: {
    opacity: 0.65,
  },
});
