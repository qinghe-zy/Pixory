import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';

import type { PixorySpace } from '../database';
import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import {
  getMoodboardTemplateDefinition,
  resolveDefaultMoodboardTemplate,
  type MoodboardLayoutNode,
  type MoodboardTemplateId,
} from '../utils/moodboardTemplates';
import {
  glassSurfaceColors,
  glassTypographyShadow,
  type GallerySurfaceTone,
} from './GlassPillSurface';
import { MediaCountMeta } from './MediaCountMeta';
import { SecureImage } from './SecureImage';

export interface MoodboardCollageCanvasProps {
  templateId: MoodboardTemplateId;
  slotUris: Array<string | null | undefined>;
  space: PixorySpace;
  blurRadius?: number;
  interactive?: boolean;
  activeSlotIndex?: number;
  onSelectSlot?: (slotIndex: number) => void;
  onClearSlot?: (slotIndex: number) => void;
}

const MoodboardSlotTile = memo(function MoodboardSlotTile({
  slotIndex,
  slotLabel,
  uri,
  space,
  blurRadius,
  interactive,
  isActive,
  onSelectSlot,
  onClearSlot,
}: {
  slotIndex: number;
  slotLabel: string;
  uri: string | null;
  space: PixorySpace;
  blurRadius?: number;
  interactive?: boolean;
  isActive?: boolean;
  onSelectSlot?: (slotIndex: number) => void;
  onClearSlot?: (slotIndex: number) => void;
}) {
  const cleanUri = uri?.trim() ? uri.trim() : null;

  const content = cleanUri ? (
    <SecureImage
      blurRadius={blurRadius}
      contentFit="cover"
      space={space}
      style={styles.coverFill}
      uri={cleanUri}
    />
  ) : (
    <View style={[styles.emptyTileFill, interactive && styles.emptyInteractiveTile]}>
      {interactive ? (
        <View style={styles.emptySlotCue}>
          <Ionicons color={isActive ? colors.primary.default : colors.text.secondary} name="add-circle-outline" size={16} />
          <Text numberOfLines={1} style={[styles.emptySlotCueText, isActive && styles.emptySlotCueTextActive]}>
            {slotLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );

  if (!interactive) {
    return <View style={styles.slotBase}>{content}</View>;
  }

  return (
    <View style={[styles.slotBase, isActive && styles.slotActiveOutline]}>
      <Pressable
        accessibilityLabel={`选择拼图位置：${slotLabel}`}
        accessibilityRole="button"
        accessibilityState={{ selected: Boolean(isActive) }}
        onPress={() => onSelectSlot?.(slotIndex)}
        style={styles.slotTouchFill}
      >
        {content}
        <View pointerEvents="none" style={[styles.slotCornerPill, isActive && styles.slotCornerPillActive]}>
          <Text style={[styles.slotCornerPillText, isActive && styles.slotCornerPillTextActive]}>{slotLabel}</Text>
        </View>
      </Pressable>
      {cleanUri && onClearSlot ? (
        <Pressable
          accessibilityLabel={`清空${slotLabel}`}
          accessibilityRole="button"
          hitSlop={12}
          onPress={() => onClearSlot(slotIndex)}
          style={({ pressed }) => [styles.slotClearBtn, pressed && styles.pressed]}
        >
          <Ionicons color={colors.text.inverse} name="close" size={11} />
        </Pressable>
      ) : null}
    </View>
  );
});

function renderMoodboardLayoutNode(
  node: MoodboardLayoutNode,
  renderSlot: (slotIndex: number) => ReactNode,
  keyPrefix: string,
): ReactNode {
  if (node.type === 'slot') {
    return (
      <View
        key={`${keyPrefix}-slot-${node.slotIndex}`}
        style={node.flex != null ? [styles.layoutCellBase, { flex: node.flex }] : styles.equalCell}
      >
        {renderSlot(node.slotIndex)}
      </View>
    );
  }
  const baseStyle = node.type === 'row' ? styles.layoutRow : styles.layoutCol;
  const containerStyle = node.flex != null ? [baseStyle, { flex: node.flex }] : baseStyle;
  return (
    <View key={keyPrefix} style={containerStyle}>
      {node.children.map((child, idx) => renderMoodboardLayoutNode(child, renderSlot, `${keyPrefix}-${idx}`))}
    </View>
  );
}

export const MoodboardCollageCanvas = memo(function MoodboardCollageCanvas({
  templateId,
  slotUris,
  space,
  blurRadius,
  interactive = false,
  activeSlotIndex = 0,
  onSelectSlot,
  onClearSlot,
}: MoodboardCollageCanvasProps) {
  const def = getMoodboardTemplateDefinition(templateId);
  const renderSlot = (slotIndex: number) => {
    const slotMeta = def.slots[slotIndex] ?? { index: slotIndex, label: `图${slotIndex + 1}`, shortLabel: `${slotIndex + 1}` };
    return (
      <MoodboardSlotTile
        blurRadius={blurRadius}
        interactive={interactive}
        isActive={interactive && activeSlotIndex === slotIndex}
        onClearSlot={onClearSlot}
        onSelectSlot={onSelectSlot}
        slotIndex={slotIndex}
        slotLabel={slotMeta.label}
        space={space}
        uri={slotUris[slotIndex] ?? null}
      />
    );
  };

  if (!interactive && slotUris.every((u) => !u || !u.trim())) {
    return <View style={styles.emptyCoverBackdrop} />;
  }

  return <View style={styles.collageCanvasRoot}>{renderMoodboardLayoutNode(def.layout, renderSlot, def.id)}</View>;
});

export const MoodboardHeroOverlay = memo(function MoodboardHeroOverlay({
  title,
  imageCount,
  videoCount = 0,
  editable = false,
  compact = false,
}: {
  title: string;
  imageCount: number;
  videoCount?: number;
  editable?: boolean;
  compact?: boolean;
}) {
  return (
    <>
      <LinearGradient
        // Scrim colors are intentionally dark over photo content where light surface tokens do not apply
        colors={['rgba(15, 17, 21, 0)', 'rgba(15, 17, 21, 0.56)', 'rgba(15, 17, 21, 0.84)']}
        locations={[0, 0.48, 1]}
        pointerEvents="none"
        style={compact ? styles.bottomFadeCompact : styles.bottomFade}
      />

      {editable ? (
        <View pointerEvents="none" style={styles.editCueBadge}>
          <Ionicons color={colors.text.inverse} name="grid-outline" size={12} />
          <Text style={styles.editCueText}>拼图</Text>
        </View>
      ) : null}

      <View pointerEvents="none" style={compact ? styles.overlayBottomRowCompact : styles.overlayBottomRow}>
        <Text ellipsizeMode="tail" numberOfLines={1} style={compact ? styles.overlayTitleCompact : styles.overlayTitle}>
          {title}
        </Text>
        <MediaCountMeta
          color={colors.text.inverse}
          containerStyle={styles.overlayCountContainer}
          iconSize={13}
          imageCount={imageCount}
          textStyle={styles.overlayCountText}
          videoCount={videoCount}
        />
      </View>
    </>
  );
});

export interface CollectionMoodboardHeaderProps {
  title: string;
  coverUris: Array<string | null | undefined>;
  space: PixorySpace;
  coverBlurEnabled?: boolean;
  coverBlurRadius?: number;
  imageCount: number;
  videoCount?: number;
  templateId?: MoodboardTemplateId;
  slotUris?: Array<string | null>;
  editable?: boolean;
  onPressCard?: () => void;
  toolbarSlot?: ReactNode;
  filterStripSlot?: ReactNode;
  tone?: GallerySurfaceTone;
}

/**
 * Minimal curated moodboard collage header for group & tag galleries:
 * - Renders 1-to-4 customizable collage slots (or fallback covers / dark neutral backdrop).
 * - Suppresses extra metadata pills/descriptions below the hero and anchors a single
 *   overlay line in the bottom-left corner containing the collection name + media count.
 */
export const CollectionMoodboardHeader = memo(function CollectionMoodboardHeader({
  title,
  coverUris,
  space,
  coverBlurEnabled = false,
  coverBlurRadius,
  imageCount,
  videoCount = 0,
  templateId,
  slotUris,
  editable = false,
  onPressCard,
  toolbarSlot,
  filterStripSlot,
  tone = 'default',
}: CollectionMoodboardHeaderProps) {
  const isGlass = tone === 'glass';
  const validCovers = coverUris.filter((uri): uri is string => Boolean(uri && uri.trim())).slice(0, 4);
  const resolvedTemplateId = templateId ?? resolveDefaultMoodboardTemplate(validCovers.length);
  const resolvedSlotUris = slotUris ?? validCovers;

  const resolvedBlur =
    typeof coverBlurRadius === 'number'
      ? coverBlurRadius > 0
        ? coverBlurRadius
        : undefined
      : coverBlurEnabled
        ? 22
        : undefined;

  const collageBody = (
    <>
      <MoodboardCollageCanvas
        blurRadius={resolvedBlur}
        slotUris={resolvedSlotUris}
        space={space}
        templateId={resolvedTemplateId}
      />

      <MoodboardHeroOverlay
        editable={Boolean(editable && onPressCard)}
        imageCount={imageCount}
        title={title}
        videoCount={videoCount}
      />
    </>
  );

  return (
    <View style={[styles.container, isGlass && styles.containerGlass]}>
      {editable && onPressCard ? (
        <Pressable
          accessibilityLabel={`自定义顶部拼图：${title}`}
          accessibilityRole="button"
          onPress={onPressCard}
          style={({ pressed }) => [styles.collageBox, isGlass && styles.collageBoxGlass, pressed && styles.collageBoxPressed]}
        >
          {collageBody}
        </Pressable>
      ) : (
        <View style={[styles.collageBox, isGlass && styles.collageBoxGlass]}>{collageBody}</View>
      )}

      {toolbarSlot}
      {filterStripSlot}
    </View>
  );
});

export const CollectionStickyHeaderTitle = memo(function CollectionStickyHeaderTitle({
  title,
  count,
  scrollY,
  tone = 'default',
}: {
  title: string;
  count: number;
  scrollY: SharedValue<number>;
  tone?: GallerySurfaceTone;
}) {
  const isGlass = tone === 'glass';
  const [visible, setVisible] = useState(false);
  useAnimatedReaction(
    () => scrollY.value > 88,
    (next, prev) => {
      if (next !== prev) {
        runOnJS(setVisible)(next);
      }
    },
    [scrollY],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [88, 136], [0, 1], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(scrollY.value, [88, 136], [6, 0], Extrapolation.CLAMP) },
    ],
  }));

  return (
    <Animated.View
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'yes' : 'no-hide-descendants'}
      pointerEvents={visible ? 'auto' : 'none'}
      style={[styles.stickyCenterTitleRow, animatedStyle]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.stickyCenterTitleText,
          isGlass && [styles.stickyCenterTitleTextGlass, glassTypographyShadow],
        ]}
      >
        {title}
      </Text>
      <View style={[styles.stickyCenterCountBadge, isGlass && styles.stickyCenterCountBadgeGlass]}>
        <Text style={[styles.stickyCenterCountText, isGlass && styles.stickyCenterCountTextGlass]}>
          {count}
        </Text>
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.background.surface,
    paddingBottom: 0,
  },
  containerGlass: {
    backgroundColor: 'transparent',
  },
  collageBox: {
    ...(Platform.OS === 'ios' ? shadows.xs : null),
    borderColor: 'rgba(15, 17, 21, 0.08)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    height: 128,
    marginHorizontal: spacing[4],
    marginTop: spacing[1],
    overflow: 'hidden',
    position: 'relative',
  },
  collageBoxGlass: {
    borderColor: 'rgba(255, 255, 255, 0.24)',
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    elevation: 0,
  },
  collageBoxPressed: {
    opacity: 0.94,
    transform: [{ scale: 0.992 }],
  },
  emptyCoverBackdrop: {
    backgroundColor: colors.primary.default,
    flex: 1,
  },
  slotBase: {
    flex: 1,
    height: '100%',
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  slotTouchFill: {
    flex: 1,
    height: '100%',
    width: '100%',
  },
  slotActiveOutline: {
    borderColor: colors.text.inverse,
    borderWidth: 2,
  },
  emptyTileFill: {
    backgroundColor: colors.primary.default,
    flex: 1,
  },
  emptyInteractiveTile: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    justifyContent: 'center',
  },
  emptySlotCue: {
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: spacing[1],
  },
  emptySlotCueText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  emptySlotCueTextActive: {
    color: colors.primary.default,
  },
  slotCornerPill: {
    backgroundColor: 'rgba(15, 17, 21, 0.62)',
    borderRadius: radius.pill,
    left: spacing[1.5],
    paddingHorizontal: spacing[1.5],
    paddingVertical: 2,
    position: 'absolute',
    top: spacing[1.5],
  },
  slotCornerPillActive: {
    backgroundColor: colors.primary.default,
  },
  slotCornerPillText: {
    color: colors.text.inverse,
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 12,
  },
  slotCornerPillTextActive: {
    color: colors.text.inverse,
  },
  slotClearBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 17, 21, 0.72)',
    borderRadius: radius.pill,
    height: 20,
    justifyContent: 'center',
    position: 'absolute',
    right: spacing[1.5],
    top: spacing[1.5],
    width: 20,
  },
  collageCanvasRoot: {
    flex: 1,
    height: '100%',
    width: '100%',
  },
  layoutRow: {
    flex: 1,
    flexDirection: 'row',
    gap: 2, // Intentional tight photo gutter (smaller than spacing[1])
  },
  layoutCol: {
    flex: 1,
    gap: 2, // Intentional tight photo gutter
  },
  layoutCellBase: {
    height: '100%',
    minWidth: 0,
    minHeight: 0,
  },
  equalCell: {
    flex: 1,
    height: '100%',
    minWidth: 0,
    minHeight: 0,
  },
  coverFill: {
    height: '100%',
    width: '100%',
  },
  bottomFade: {
    bottom: 0,
    height: 88,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  bottomFadeCompact: {
    bottom: 0,
    height: 72,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  editCueBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 17, 21, 0.52)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: 3,
    position: 'absolute',
    right: spacing[2],
    top: spacing[2],
  },
  editCueText: {
    color: 'rgba(255, 255, 255, 0.94)',
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 12,
  },
  overlayBottomRow: {
    alignItems: 'center',
    bottom: spacing[3],
    flexDirection: 'row',
    gap: spacing[2],
    left: spacing[3],
    position: 'absolute',
    right: spacing[3],
  },
  overlayBottomRowCompact: {
    alignItems: 'center',
    bottom: spacing[2],
    flexDirection: 'row',
    gap: spacing[2],
    left: spacing[3],
    position: 'absolute',
    right: spacing[3],
  },
  overlayTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.inverse,
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 22,
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  overlayTitleCompact: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.inverse,
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 20,
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  overlayCountContainer: {
    flexShrink: 0,
  },
  overlayCountText: {
    color: 'rgba(255, 255, 255, 0.96)',
    fontSize: 11,
    fontWeight: '600',
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  stickyCenterTitleRow: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minWidth: 0,
  },
  stickyCenterTitleText: {
    color: colors.text.heading,
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  stickyCenterTitleTextGlass: {
    color: glassSurfaceColors.idleText,
  },
  stickyCenterCountBadge: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    flexShrink: 0,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  stickyCenterCountBadgeGlass: {
    backgroundColor: glassSurfaceColors.idleFill,
    borderColor: glassSurfaceColors.border,
    borderWidth: StyleSheet.hairlineWidth,
  },
  stickyCenterCountText: {
    color: colors.text.secondary,
    fontSize: 10,
    fontWeight: '500',
    lineHeight: 12,
  },
  stickyCenterCountTextGlass: {
    color: glassSurfaceColors.idleText,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.72,
  },
});
