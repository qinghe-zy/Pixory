import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useMemo } from 'react';
import { Dimensions, PixelRatio, Pressable, StyleSheet, Text, View } from 'react-native';

import type { PixorySpace } from '../database';
import { radius, shadows, spacing, typography } from '../design/tokens';
import { formatDate } from '../utils/formatters';
import { globalScrollState } from '../utils/scrollState';
import {
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
} from './GlassPillSurface';
import { ImmersiveGlassIconButton } from './ImmersiveIpGalleryChrome';
import { MediaCountMeta } from './MediaCountMeta';
import { SecureImage } from './SecureImage';

export type ImmersiveGroupLayoutVariant = 'poster' | 'wide';

export interface ImmersiveGroupCardItem {
  id: number;
  ipId: number;
  ipName?: string;
  name: string;
  description?: string | null;
  type: string;
  isPinned: boolean;
  imageCount: number;
  videoCount: number;
  coverThumbnailFileUri?: string | null;
  recentUpdatedAt?: string | null;
}

export interface ImmersiveGroupCoverCardProps {
  group: ImmersiveGroupCardItem;
  space: PixorySpace;
  blurRadius?: number;
  layoutVariant?: ImmersiveGroupLayoutVariant;
  showIpBadge?: boolean;
  accentColor?: string;
  onPress: () => void;
  onOpenMenu: (anchorX: number, anchorY: number) => void;
}

function resolveGroupCoverDecodeSize(
  variant: ImmersiveGroupLayoutVariant,
  isBlurred: boolean,
): { width: number; height: number } {
  const windowWidth = Dimensions.get('window').width || 390;
  const scale = Math.min(Math.max(PixelRatio.get(), 1), 2);
  const blurFactor = isBlurred ? 0.65 : 1;

  if (variant === 'wide') {
    const width = Math.max(220, Math.min(760, Math.round(windowWidth * scale * blurFactor)));
    return { width, height: Math.max(124, Math.round((width * 9) / 16)) };
  }

  const width = Math.max(180, Math.min(440, Math.round((windowWidth / 2) * scale * blurFactor)));
  return { width, height: Math.max(220, Math.round((width * 5) / 4)) };
}

function withHexAlpha(hex: string | undefined, alpha: number, fallback: string): string {
  if (!hex) return fallback;
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return fallback;
  }
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Full-bleed immersive group cover card shared by GlobalGroupsScreen (immersive mode)
 * and GroupOverviewScreen. Replaces small 80x80 white cards with full-surface visual covers
 * paired with smoked translucent glass overlays.
 */
export const ImmersiveGroupCoverCard = memo(function ImmersiveGroupCoverCard({
  group,
  space,
  blurRadius,
  layoutVariant = 'poster',
  showIpBadge = false,
  accentColor,
  onPress,
  onOpenMenu,
}: ImmersiveGroupCoverCardProps) {
  const isWide = layoutVariant === 'wide';
  const decodeTargetSize = useMemo(
    () => resolveGroupCoverDecodeSize(layoutVariant, blurRadius !== undefined),
    [blurRadius, layoutVariant],
  );
  const fallbackGradient = useMemo<[string, string, string]>(
    () => [
      withHexAlpha(accentColor, 0.82, 'rgba(58, 70, 96, 0.85)'),
      'rgba(24, 29, 42, 0.72)',
      'rgba(16, 20, 30, 0.90)',
    ],
    [accentColor],
  );

  return (
    <Pressable
      accessibilityLabel={`打开分组 ${group.name}${group.ipName ? `，所属 ${group.ipName}` : ''}`}
      accessibilityRole="button"
      onLongPress={(event) => {
        if (globalScrollState.isScrolling) return;
        onOpenMenu(event.nativeEvent.pageX, event.nativeEvent.pageY);
      }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.cardHost,
        isWide ? styles.wideAspect : styles.posterAspect,
        pressed && styles.pressed,
      ]}
    >
      {group.coverThumbnailFileUri ? (
        <SecureImage
          blurRadius={blurRadius}
          contentFit="cover"
          decodeFormat="rgb"
          decodeTargetSize={decodeTargetSize}
          recyclingKey={`immersive-group-cover-${space}-${layoutVariant}-${group.id}-${group.coverThumbnailFileUri}`}
          space={space}
          style={StyleSheet.absoluteFill}
          uri={group.coverThumbnailFileUri}
        />
      ) : (
        <View style={StyleSheet.absoluteFill}>
          <LinearGradient
            colors={fallbackGradient}
            end={{ x: 1, y: 1 }}
            start={{ x: 0, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={styles.emptyEmblemWrap}>
            <View style={styles.emptyEmblemOuter}>
              <View style={styles.emptyEmblemInner}>
                <MaterialIcons color="rgba(255, 255, 255, 0.62)" name="photo-library" size={isWide ? 24 : 20} />
              </View>
            </View>
          </View>
        </View>
      )}

      {/* Subtle top scrim keeps glass badges legible over bright top-edge imagery */}
      <LinearGradient
        colors={['rgba(12, 16, 24, 0.36)', 'rgba(12, 16, 24, 0.0)']}
        pointerEvents="none"
        style={styles.topScrim}
      />

      {/* Bottom atmospheric scrim ensures crisp typography without harsh boxed footer */}
      <LinearGradient
        colors={
          isWide
            ? ['rgba(12, 16, 24, 0.0)', 'rgba(12, 16, 24, 0.32)', 'rgba(12, 16, 24, 0.84)']
            : ['rgba(12, 16, 24, 0.0)', 'rgba(12, 16, 24, 0.38)', 'rgba(12, 16, 24, 0.88)']
        }
        locations={[0, 0.52, 1]}
        pointerEvents="none"
        style={isWide ? styles.wideBottomScrim : styles.posterBottomScrim}
      />

      {/* Top row: IP badge / pin indicator + smoked glass menu button */}
      <View style={styles.topOverlayRow}>
        <View style={styles.topBadgeGroup}>
          {group.isPinned ? (
            <View style={[styles.pinGlassPill, glassPillStyles.idlePill]}>
              <GlassPillOverlay />
              <MaterialIcons color={glassSurfaceColors.idleIcon} name="push-pin" size={11} />
            </View>
          ) : null}
          {showIpBadge && group.ipName ? (
            <View style={[styles.ipGlassPill, glassPillStyles.idlePill]}>
              <GlassPillOverlay />
              <Text numberOfLines={1} style={[styles.ipGlassText, glassTypographyShadow]}>
                {group.ipName}
              </Text>
            </View>
          ) : null}
        </View>

        <ImmersiveGlassIconButton
          accessibilityLabel={`更多操作：${group.name}`}
          compact
          onPress={(event) => {
            event.stopPropagation();
            const px = event.nativeEvent?.pageX ?? Dimensions.get('window').width - 36;
            const py = event.nativeEvent?.pageY ?? 240;
            onOpenMenu(px, py);
          }}
        >
          <MaterialIcons color={glassSurfaceColors.idleIcon} name="more-horiz" size={16} />
        </ImmersiveGlassIconButton>
      </View>

      {/* Bottom typography overlay */}
      <View style={[styles.bottomOverlay, isWide && styles.bottomOverlayWide]}>
        <View style={styles.titleBlock}>
          <Text
            numberOfLines={isWide ? 1 : 2}
            style={[isWide ? styles.wideTitle : styles.posterTitle, glassTypographyShadow]}
          >
            {group.name}
          </Text>
          {isWide && group.description ? (
            <Text numberOfLines={1} style={[styles.wideDescription, glassTypographyShadow]}>
              {group.description}
            </Text>
          ) : null}
        </View>

        <View style={[styles.metaRow, isWide && styles.metaRowWide]}>
          <View style={[styles.countGlassPill, glassPillStyles.idlePill]}>
            <GlassPillOverlay />
            <MediaCountMeta
              color={glassSurfaceColors.idleText}
              groupGap={5}
              iconSize={11}
              imageCount={group.imageCount}
              itemGap={3}
              textStyle={styles.metaCountText}
              videoCount={group.videoCount}
            />
          </View>
          {group.recentUpdatedAt ? (
            <Text numberOfLines={1} style={[styles.metaDateText, glassTypographyShadow]}>
              {formatDate(group.recentUpdatedAt)}
            </Text>
          ) : null}
        </View>
      </View>

      {/* Hairline inner luminous bevel */}
      <View pointerEvents="none" style={styles.innerBevel} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  cardHost: {
    ...shadows.sm,
    backgroundColor: 'rgba(18, 22, 30, 0.42)',
    borderRadius: radius.md,
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  posterAspect: {
    aspectRatio: 4 / 5,
  },
  wideAspect: {
    aspectRatio: 16 / 9,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.985 }],
  },
  emptyEmblemWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: spacing[6],
  },
  emptyEmblemOuter: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    height: 62,
    justifyContent: 'center',
    width: 62,
  },
  emptyEmblemInner: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  topScrim: {
    height: 64,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  posterBottomScrim: {
    bottom: 0,
    height: '58%',
    left: 0,
    position: 'absolute',
    right: 0,
  },
  wideBottomScrim: {
    bottom: 0,
    height: '62%',
    left: 0,
    position: 'absolute',
    right: 0,
  },
  topOverlayRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 10, // Compact inset between spacing[2]=8 and spacing[3]=12
    position: 'absolute',
    right: 10,
    top: 10,
    zIndex: 4,
  },
  topBadgeGroup: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[1],
    marginRight: spacing[2],
    minWidth: 0,
  },
  pinGlassPill: {
    alignItems: 'center',
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  ipGlassPill: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    height: 22,
    paddingHorizontal: spacing[2],
  },
  ipGlassText: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.base,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  bottomOverlay: {
    bottom: 0,
    gap: 6, // Tight vertical lockup between cover title and glass metadata badge
    left: 0,
    paddingBottom: spacing[3],
    paddingHorizontal: spacing[3],
    position: 'absolute',
    right: 0,
    zIndex: 3,
  },
  bottomOverlayWide: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[3],
    paddingHorizontal: spacing[4],
  },
  titleBlock: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  posterTitle: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
    lineHeight: 20,
  },
  wideTitle: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.base,
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.25,
    lineHeight: 22,
  },
  wideDescription: {
    color: 'rgba(255, 255, 255, 0.80)',
    fontFamily: typography.family.base,
    fontSize: 11.5,
    lineHeight: 16,
  },
  metaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[1.5],
  },
  metaRowWide: {
    flexDirection: 'column',
    alignItems: 'flex-end',
    flexShrink: 0,
    gap: 4,
    marginLeft: spacing[3],
  },
  countGlassPill: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingHorizontal: 7, // Compact optical padding around icon+count pair
    paddingVertical: 3,
  },
  metaCountText: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 13,
  },
  metaDateText: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontWeight: '500',
    lineHeight: 13,
  },
  innerBevel: {
    ...StyleSheet.absoluteFillObject,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
  },
});
