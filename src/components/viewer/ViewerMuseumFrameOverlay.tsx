import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';

import type { ImageListItem, PixorySpace } from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import {
  formatExifSummaryLine,
  readAssetHeaderMetadata,
  type ParsedAssetHeaderMetadata,
} from '../../services/assetMetadataParser';
import {
  getImagePaletteDetailed,
  resolveHueBucketFromHex,
  type PaletteSwatch,
} from '../../services/imagePaletteService';
import type { ImageColorHueBucket } from '../../utils/colorSpectrum';
import { formatFileSize } from '../../utils/formatters';
import { formatImageAssetCode } from '../../utils/imageAssetCode';
import { matchPigmentFootnote } from '../../utils/pigmentFootnote';
import { InWindowModal } from '../InWindowModal';
import { SecureImage } from '../SecureImage';

export type MuseumMatFinish = 'warm' | 'cool' | 'obsidian';

interface MatFinishSpec {
  id: MuseumMatFinish;
  label: string;
  bg: string;
  swatchBg: string;
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  hairline: string;
  bevelTopLeft: string;
  bevelBottomRight: string;
  spotlightColors: readonly [string, string, string];
  grainColor: string;
  grainOpacity: number;
}

const MAT_FINISH_SPECS: Record<MuseumMatFinish, MatFinishSpec> = {
  warm: {
    id: 'warm',
    label: '暖棉纸',
    bg: colors.gallery.matWarmPaper,
    swatchBg: '#EAE5DA',
    inkPrimary: '#171614',
    inkSecondary: '#5D5A54',
    inkMuted: '#8D8981',
    hairline: 'rgba(23, 22, 20, 0.1)',
    bevelTopLeft: 'rgba(23, 22, 20, 0.22)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.78)',
    spotlightColors: ['rgba(255, 255, 255, 0.42)', 'rgba(255, 255, 255, 0.04)', 'rgba(20, 18, 15, 0.05)'],
    grainColor: '#1A1815',
    grainOpacity: 0.032,
  },
  cool: {
    id: 'cool',
    label: '冷白卡',
    bg: colors.gallery.matCoolWhite,
    swatchBg: '#E4E7EC',
    inkPrimary: '#141517',
    inkSecondary: '#585C64',
    inkMuted: '#898E96',
    hairline: 'rgba(20, 21, 23, 0.1)',
    bevelTopLeft: 'rgba(20, 21, 23, 0.2)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.85)',
    spotlightColors: ['rgba(255, 255, 255, 0.45)', 'rgba(255, 255, 255, 0.02)', 'rgba(15, 18, 24, 0.04)'],
    grainColor: '#14161A',
    grainOpacity: 0.028,
  },
  obsidian: {
    id: 'obsidian',
    label: '曜石黑',
    bg: colors.gallery.matObsidian,
    swatchBg: '#22242A',
    inkPrimary: '#F2F2EF',
    inkSecondary: 'rgba(242, 242, 239, 0.64)',
    inkMuted: 'rgba(242, 242, 239, 0.42)',
    hairline: 'rgba(255, 255, 255, 0.1)',
    bevelTopLeft: 'rgba(0, 0, 0, 0.72)',
    bevelBottomRight: 'rgba(255, 255, 255, 0.14)',
    spotlightColors: ['rgba(255, 255, 255, 0.07)', 'rgba(255, 255, 255, 0)', 'rgba(0, 0, 0, 0.28)'],
    grainColor: '#FFFFFF',
    grainOpacity: 0.026,
  },
};

const MAT_ORDER: ReadonlyArray<MuseumMatFinish> = ['warm', 'cool', 'obsidian'];

/**
 * Ultra-lightweight procedural SVG cotton-paper micro-grain overlaid strictly on the mat.
 */
const PaperGrainOverlay = memo(function PaperGrainOverlay({
  color,
  opacity,
}: {
  color: string;
  opacity: number;
}) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height="100%" width="100%">
        <Defs>
          <Pattern height="16" id="cottonGrain" patternUnits="userSpaceOnUse" width="16">
            <Rect fill={color} fillOpacity={opacity} height="1" width="1" x="1" y="2" />
            <Rect fill={color} fillOpacity={opacity * 0.75} height="1" width="1" x="7" y="5" />
            <Rect fill={color} fillOpacity={opacity} height="1" width="1" x="13" y="1" />
            <Rect fill={color} fillOpacity={opacity * 0.6} height="1" width="1" x="4" y="10" />
            <Rect fill={color} fillOpacity={opacity * 0.9} height="1" width="1" x="11" y="9" />
            <Rect fill={color} fillOpacity={opacity * 0.7} height="1" width="1" x="15" y="14" />
            <Rect fill={color} fillOpacity={opacity * 0.8} height="1" width="1" x="2" y="15" />
          </Pattern>
        </Defs>
        <Rect fill="url(#cottonGrain)" height="100%" width="100%" />
      </Svg>
    </View>
  );
});

export interface ViewerMuseumFrameOverlayProps {
  visible: boolean;
  image: ImageListItem | null | undefined;
  space: PixorySpace;
  onClose: () => void;
  onToast: (message: string) => void;
  onExploreColor?: (hueBucket: ImageColorHueBucket, ipId?: number) => void;
}

/**
 * Physical museum matting & archival placard presentation for ImageViewerScreen:
 * - True optical centering (44% top / 56% bottom vertical balance).
 * - Cold-press paper micro-grain (~3% opacity), 1px inset mat bevel, subtle museum top spotlight.
 * - Restrained archival placard with lossless 64KB EXIF / AI PNG prompt inspection & pigment footnotes.
 */
export const ViewerMuseumFrameOverlay = memo(function ViewerMuseumFrameOverlay({
  visible,
  image,
  space,
  onClose,
  onToast,
  onExploreColor,
}: ViewerMuseumFrameOverlayProps) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  const [finish, setFinish] = useState<MuseumMatFinish>('warm');
  const [swatches, setSwatches] = useState<PaletteSwatch[]>([]);
  const [metadata, setMetadata] = useState<ParsedAssetHeaderMetadata | null>(null);
  const [promptExpanded, setPromptExpanded] = useState(false);

  const spec = MAT_FINISH_SPECS[finish];

  useEffect(() => {
    setPromptExpanded(false);
    setSwatches([]);
    setMetadata(null);
    if (!visible || !image) {
      return;
    }
    let cancelled = false;

    void getImagePaletteDetailed({
      imageId: image.id,
      uri: image.thumbnailFileUri || image.originalFileUri,
      space,
      maxColors: 5,
      persistedPaletteJson: image.paletteJson,
    })
      .then((res) => {
        if (!cancelled && res.status === 'ok') {
          setSwatches(res.swatches);
        }
      })
      .catch(() => undefined);

    void readAssetHeaderMetadata(image.originalFileUri, space)
      .then((parsed) => {
        if (!cancelled) {
          setMetadata(parsed);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [image?.id, image?.originalFileUri, image?.paletteJson, image?.thumbnailFileUri, space, visible]);

  const artworkBox = useMemo(() => {
    const horizontalMargin = Math.max(26, Math.round(screenWidth * 0.085));
    const maxW = Math.max(120, screenWidth - horizontalMargin * 2);
    const availableH = Math.max(220, screenHeight - insets.top - insets.bottom - 248);
    const maxH = Math.min(availableH, Math.round(screenHeight * 0.52));

    const imgW = image?.width && image.width > 0 ? image.width : 4;
    const imgH = image?.height && image.height > 0 ? image.height : 5;
    const ratio = imgW / imgH;

    let frameW = maxW;
    let frameH = frameW / ratio;
    if (frameH > maxH) {
      frameH = maxH;
      frameW = frameH * ratio;
    }

    const slackH = Math.max(20, availableH - frameH);
    // Authentic museum optical centering: 44% top margin, 56% bottom margin
    const topOpticalPadding = Math.round(slackH * 0.44);
    const bottomOpticalPadding = Math.max(20, Math.round(slackH * 0.56));

    return {
      width: Math.round(frameW),
      height: Math.round(frameH),
      topOpticalPadding,
      bottomOpticalPadding,
    };
  }, [image?.height, image?.width, insets.bottom, insets.top, screenHeight, screenWidth]);

  if (!visible || !image) {
    return null;
  }

  const exifSummary = formatExifSummaryLine(metadata?.exif);
  const aiMeta = metadata?.ai ?? null;
  const formatExt = (image.mimeType?.split('/')[1] || metadata?.format || 'IMG').toUpperCase();
  const assetCode = formatImageAssetCode(image);
  const displayTitle = image.originalFilename?.replace(/\.[^.]+$/, '') || assetCode;

  const handleCopyText = (text: string, label: string) => {
    void Clipboard.setStringAsync(text)
      .then(() => {
        void Haptics.selectionAsync().catch(() => undefined);
        onToast(`已复制 ${label}`);
      })
      .catch(() => undefined);
  };

  return (
    <InWindowModal
      animationType="none"
      onRequestClose={onClose}
      overlayOrder={40}
      transparent
      visible={visible}
    >
      <Animated.View
        entering={reducedMotion ? undefined : FadeIn.duration(220)}
        exiting={reducedMotion ? undefined : FadeOut.duration(180)}
        style={[styles.root, { backgroundColor: spec.bg }]}
      >
        {/* Procedural cold-press paper micro-grain strictly on the mat */}
        <PaperGrainOverlay color={spec.grainColor} opacity={spec.grainOpacity} />

        {/* Subtle museum overhead gallery spotlight gradient */}
        <LinearGradient
          colors={spec.spotlightColors}
          locations={[0, 0.55, 1]}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />

        {/* Minimal top bar */}
        <View
          style={[
            styles.topBar,
            {
              paddingTop: Math.max(insets.top + spacing[2], spacing[4]),
            },
          ]}
        >
          <Pressable
            accessibilityLabel="退出装裱模式"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.topCloseBtn, pressed && styles.pressed]}
          >
            <Ionicons color={spec.inkPrimary} name="close" size={20} />
            <Text style={[styles.topCloseLabel, { color: spec.inkSecondary }]}>暗房</Text>
          </Pressable>

          <View style={styles.finishSelector}>
            {MAT_ORDER.map((id) => {
              const item = MAT_FINISH_SPECS[id];
              const selected = id === finish;
              return (
                <Pressable
                  key={id}
                  accessibilityLabel={`切换装裱卡纸：${item.label}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  hitSlop={8}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setFinish(id);
                  }}
                  style={[
                    styles.finishDotOuter,
                    {
                      borderColor: selected ? spec.inkPrimary : spec.hairline,
                    },
                  ]}
                >
                  <View style={[styles.finishDotInner, { backgroundColor: item.bg }]} />
                </Pressable>
              );
            })}
          </View>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom + spacing[5], spacing[6]) },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Optically centered framed artwork (44% top / 56% bottom) */}
          <View
            style={[
              styles.artworkStage,
              {
                paddingTop: artworkBox.topOpticalPadding,
                paddingBottom: Math.min(36, artworkBox.bottomOpticalPadding),
              },
            ]}
          >
            {/* Outer aperture drop shadow + 1px physical mat bevel */}
            <View
              style={[
                styles.matApertureBevel,
                {
                  borderBottomColor: spec.bevelBottomRight,
                  borderLeftColor: spec.bevelTopLeft,
                  borderRightColor: spec.bevelBottomRight,
                  borderTopColor: spec.bevelTopLeft,
                  height: artworkBox.height + 2,
                  width: artworkBox.width + 2,
                },
              ]}
            >
              <SecureImage
                contentFit="cover"
                priority="high"
                space={space}
                style={{ height: artworkBox.height, width: artworkBox.width }}
                uri={image.originalFileUri || image.thumbnailFileUri || ''}
              />
            </View>
          </View>

          {/* Cold Archival Museum Placard */}
          <View style={[styles.placardWrap, { borderTopColor: spec.hairline }]}>
            <View style={styles.placardTitleRow}>
              <Text numberOfLines={1} style={[styles.placardTitle, { color: spec.inkPrimary }]}>
                {displayTitle}
              </Text>
              <Text style={[styles.placardCode, { color: spec.inkMuted }]}>{assetCode}</Text>
            </View>

            <Text style={[styles.placardSpecMono, { color: spec.inkSecondary }]}>
              {`${image.width} × ${image.height} · ${formatExt} · ${formatFileSize(image.fileSize)}`}
            </Text>

            {/* Lossless EXIF summary */}
            {exifSummary ? (
              <Text style={[styles.placardExifMono, { color: spec.inkMuted }]}>{exifSummary}</Text>
            ) : null}

            {/* Lossless AI PNG Prompt block */}
            {aiMeta ? (
              <View style={[styles.aiBlock, { borderColor: spec.hairline }]}>
                <Pressable
                  onPress={() => setPromptExpanded((v) => !v)}
                  style={styles.aiHeaderRow}
                >
                  <Text style={[styles.aiBadgeMono, { color: spec.inkPrimary }]}>
                    {`AI ${aiMeta.source.toUpperCase()}${aiMeta.model ? ` · ${aiMeta.model}` : ''}${aiMeta.seed ? ` · #${aiMeta.seed}` : ''}`}
                  </Text>
                  <Ionicons
                    color={spec.inkMuted}
                    name={promptExpanded ? 'chevron-up' : 'chevron-down'}
                    size={14}
                  />
                </Pressable>

                {aiMeta.prompt ? (
                  <Text
                    numberOfLines={promptExpanded ? undefined : 2}
                    style={[styles.aiPromptText, { color: spec.inkSecondary }]}
                  >
                    {aiMeta.prompt}
                  </Text>
                ) : null}

                {promptExpanded && aiMeta.negativePrompt ? (
                  <Text style={[styles.aiNegText, { color: spec.inkMuted }]}>
                    {`NEG: ${aiMeta.negativePrompt}`}
                  </Text>
                ) : null}

                {aiMeta.prompt ? (
                  <View style={styles.aiActionRow}>
                    <Pressable
                      hitSlop={6}
                      onPress={() => handleCopyText(aiMeta.prompt!, 'Prompt')}
                      style={({ pressed }) => [styles.aiCopyBtn, { borderColor: spec.hairline }, pressed && styles.pressed]}
                    >
                      <Ionicons color={spec.inkPrimary} name="copy-outline" size={12} />
                      <Text style={[styles.aiCopyText, { color: spec.inkPrimary }]}>复制 Prompt</Text>
                    </Pressable>
                    {aiMeta.seed ? (
                      <Pressable
                        hitSlop={6}
                        onPress={() => handleCopyText(aiMeta.seed!, 'Seed')}
                        style={({ pressed }) => [styles.aiCopyBtn, { borderColor: spec.hairline }, pressed && styles.pressed]}
                      >
                        <Text style={[styles.aiCopyText, { color: spec.inkSecondary }]}>复制 Seed</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* 5-Color Archival Swatches + tiny optional traditional pigment footnote */}
            {swatches.length > 0 ? (
              <View style={styles.swatchList}>
                {swatches.slice(0, 5).map((sw) => {
                  const footnote = matchPigmentFootnote(sw.hex);
                  const bucket = resolveHueBucketFromHex(sw.hex);
                  return (
                    <Pressable
                      key={sw.hex}
                      accessibilityLabel={`复制色值 ${sw.hex}`}
                      accessibilityRole="button"
                      onLongPress={() => {
                        if (!onExploreColor || !bucket) return;
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                        onClose();
                        onExploreColor(bucket, image.ipId);
                      }}
                      onPress={() => handleCopyText(sw.hex, sw.hex)}
                      style={({ pressed }) => [styles.swatchChip, pressed && styles.pressed]}
                    >
                      <View
                        style={[
                          styles.swatchDot,
                          { backgroundColor: sw.hex, borderColor: spec.hairline },
                        ]}
                      />
                      <Text style={[styles.swatchHex, { color: spec.inkSecondary }]}>
                        {sw.hex.slice(1)}
                      </Text>
                      {footnote ? (
                        <Text style={[styles.swatchFootnote, { color: spec.inkMuted }]}>
                          {footnote.name}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {/* Quiet archival note */}
            {image.note?.trim() ? (
              <Text style={[styles.placardNote, { color: spec.inkSecondary }]}>
                {image.note.trim()}
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </Animated.View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[4],
    zIndex: 2,
  },
  topCloseBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    paddingVertical: 4,
  },
  topCloseLabel: {
    fontFamily: typography.family.base,
    fontSize: 13,
    fontWeight: '500',
  },
  finishSelector: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  finishDotOuter: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1.5,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  finishDotInner: {
    borderRadius: 7,
    height: 14,
    width: 14,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing[5],
  },
  artworkStage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  matApertureBevel: {
    alignItems: 'center',
    borderWidth: 1,
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 18,
    elevation: 3,
  },
  placardWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
    marginTop: spacing[2],
    paddingTop: spacing[4],
  },
  placardTitleRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
  },
  placardTitle: {
    flex: 1,
    fontFamily: typography.family.mono,
    fontSize: 13.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    letterSpacing: 0,
  },
  placardCode: {
    ...typography.textStyles.galleryMono,
    fontSize: 10.5,
  },
  placardSpecMono: {
    ...typography.textStyles.galleryMono,
    fontSize: 11,
  },
  placardExifMono: {
    ...typography.textStyles.galleryMono,
    fontSize: 10.5,
    lineHeight: 15,
  },
  aiBlock: {
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
    marginTop: 2,
    padding: spacing[3],
  },
  aiHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  aiBadgeMono: {
    ...typography.textStyles.galleryMono,
    flex: 1,
    fontSize: 10.5,
    fontWeight: '700',
  },
  aiPromptText: {
    ...typography.textStyles.galleryMono,
    fontSize: 10.5,
    lineHeight: 16,
  },
  aiNegText: {
    ...typography.textStyles.galleryMono,
    fontSize: 10,
    lineHeight: 15,
  },
  aiActionRow: {
    flexDirection: 'row',
    gap: spacing[2],
    marginTop: 2,
  },
  aiCopyBtn: {
    alignItems: 'center',
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  aiCopyText: {
    fontSize: 11,
    fontWeight: '500',
  },
  swatchList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 4,
  },
  swatchChip: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  swatchDot: {
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    height: 11,
    width: 11,
  },
  swatchHex: {
    ...typography.textStyles.galleryMono,
    fontSize: 10.5,
  },
  swatchFootnote: {
    fontSize: 10,
  },
  placardNote: {
    fontSize: 12.5,
    lineHeight: 19,
    marginTop: 4,
  },
  pressed: {
    opacity: 0.65,
  },
});
