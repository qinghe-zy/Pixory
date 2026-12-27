import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type AccessibilityState, type GestureResponderEvent } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import type { PixorySpace } from '../database';
import { layout, metrics, radius, spacing, typography } from '../design/tokens';
import { useStableTopInset } from '../hooks/useStableTopInset';
import type { ImmersiveBackdropTheme } from '../services/imagePaletteService';
import { GlassPillOverlay, glassPillStyles, glassSurfaceColors, glassTypographyShadow } from './GlassPillSurface';
import { SecureImage } from './SecureImage';

/**
 * Full-screen atmospheric frosted-glass dominant-color backdrop driven by the IP's cover color.
 * Layers a heavily softened cover wash behind translucent dominant-color glass gradients so
 * scrolling cards always float over cohesive, softly glowing glass rather than flat gray.
 */
export const ImmersivePageBackdrop = memo(function ImmersivePageBackdrop({
  coverUri,
  coverBlurRadius,
  space,
  theme,
}: {
  coverUri: string | null;
  coverBlurRadius?: number;
  space: PixorySpace;
  theme: ImmersiveBackdropTheme;
}) {
  const effectiveWashBlur = Math.max(coverBlurRadius ?? 0, 44);

  return (
    <View pointerEvents="none" style={[styles.backdropHost, { backgroundColor: theme.baseSolidColor }]}>
      {coverUri ? (
        <View style={styles.backdropWashWrap}>
          <SecureImage
            blurRadius={effectiveWashBlur}
            contentFit="cover"
            space={space}
            style={styles.backdropCoverWash}
            uri={coverUri}
          />
        </View>
      ) : null}
      <LinearGradient
        colors={theme.pageGradientColors}
        locations={[0, 0.28, 0.68, 1]}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.04)', 'rgba(255, 255, 255, 0.20)']}
        locations={[0, 0.42, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
});

/**
 * Subtle frosted glass gradient veil anchored along the bottom safe-area edge of the viewport
 * so scrolling gallery content glides gently behind a glassy atmospheric tint.
 */
export const ImmersiveBottomGlassEdge = memo(function ImmersiveBottomGlassEdge({
  theme,
}: {
  theme: ImmersiveBackdropTheme;
}) {
  const insets = useSafeAreaInsets();
  const height = Math.max(insets.bottom + 42, 54);
  return (
    <View pointerEvents="none" style={[styles.bottomGlassEdge, { height }]}>
      <LinearGradient
        colors={theme.bottomGlassColors}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
});

export interface ImmersiveGlassIconButtonProps {
  accessibilityLabel: string;
  accessibilityState?: AccessibilityState;
  onPress: (event: GestureResponderEvent) => void;
  children: ReactNode;
  active?: boolean;
  compact?: boolean;
  disabled?: boolean;
}

/**
 * Circular smoked-glass icon button matching Figure 1 & reference header aesthetic
 * with guaranteed legibility across bright white, saturated, or dark cover photos.
 */
export const ImmersiveGlassIconButton = memo(function ImmersiveGlassIconButton({
  accessibilityLabel,
  accessibilityState,
  onPress,
  children,
  active = false,
  compact = false,
  disabled = false,
}: ImmersiveGlassIconButtonProps) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected: active, ...accessibilityState }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.glassIconButton,
        compact && styles.glassIconButtonCompact,
        active ? glassPillStyles.activePill : glassPillStyles.idlePill,
        disabled && styles.disabled,
        pressed && !disabled && styles.pressed,
      ]}
    >
      <GlassPillOverlay active={active} />
      {children}
    </Pressable>
  );
});

export const ImmersiveImportPillButton = memo(function ImmersiveImportPillButton({
  compact = false,
  onPress,
}: {
  compact?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel="导入素材"
      accessibilityRole="button"
      hitSlop={compact ? 8 : 6}
      onPress={onPress}
      style={({ pressed }) => [
        compact ? styles.importGlassCompactButton : styles.importGlassButton,
        glassPillStyles.idlePill,
        pressed && styles.pressed,
      ]}
    >
      <GlassPillOverlay />
      <Svg
        color={glassSurfaceColors.idleIcon}
        fill="none"
        height={compact ? '12' : '14'}
        stroke="currentColor"
        strokeWidth="2.5"
        viewBox="0 0 24 24"
        width={compact ? '12' : '14'}
      >
        <Path d="M12 4.5v15m7.5-7.5h-15" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
      <Text
        style={[
          compact ? styles.importGlassCompactText : styles.importGlassText,
          glassTypographyShadow,
        ]}
      >
        导入
      </Text>
    </Pressable>
  );
});

export interface ImmersiveIpHeroHeaderProps {
  title: string;
  subtitle?: string;
  countText?: string;
  coverUri: string | null;
  coverBlurRadius?: number;
  space: PixorySpace;
  theme: ImmersiveBackdropTheme;
  showBackButton?: boolean;
  onBack?: () => void;
  rightActions?: ReactNode;
  middleSlot?: ReactNode;
  toolbarSlot?: ReactNode;
  footerSlot?: ReactNode;
  animatedStyle?: any;
  animatedProps?: any;
}

/**
 * Un-collapsed full-bleed IP cover hero header:
 * - Edge-to-edge IP cover photo behind status bar & title row, softly dissolving into
 *   the page's dominant-color backdrop gradient with high-contrast white type & glass controls.
 */
export const ImmersiveIpHeroHeader = memo(function ImmersiveIpHeroHeader({
  title,
  subtitle,
  countText,
  coverUri,
  coverBlurRadius,
  space,
  theme,
  showBackButton = false,
  onBack,
  rightActions,
  middleSlot,
  toolbarSlot,
  footerSlot,
  animatedStyle,
  animatedProps,
}: ImmersiveIpHeroHeaderProps) {
  const statusBarHeight = useStableTopInset();

  return (
    <Animated.View
      animatedProps={animatedProps}
      style={[
        styles.heroHost,
        {
          paddingTop: statusBarHeight + spacing[2],
        },
        animatedStyle,
      ]}
    >
      {coverUri ? (
        <SecureImage
          blurRadius={coverBlurRadius}
          contentFit="cover"
          priority="high"
          space={space}
          style={StyleSheet.absoluteFill}
          uri={coverUri}
        />
      ) : null}

      {/* Top status bar scrim prevents crisp white text/time overlap against light sky covers */}
      <LinearGradient
        colors={['rgba(12, 16, 24, 0.42)', 'rgba(12, 16, 24, 0.14)', 'rgba(12, 16, 24, 0)']}
        locations={[0, 0.55, 1]}
        pointerEvents="none"
        style={[styles.heroTopScrim, { height: statusBarHeight + 56 }]}
      />

      {/* Seamless dissolve from cover photo into dominant-color atmospheric wash */}
      <LinearGradient
        colors={theme.heroFadeColors}
        locations={[0, 0.52, 1]}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />

      {/* Row 1: Title, subtitle/count & glass actions */}
      <View style={styles.heroTitleRow}>
        <View style={styles.heroTitleLeft}>
          {showBackButton && onBack ? (
            <ImmersiveGlassIconButton accessibilityLabel="返回" compact onPress={onBack}>
              <Ionicons color={glassSurfaceColors.idleIcon} name="chevron-back" size={18} />
            </ImmersiveGlassIconButton>
          ) : null}
          <View style={styles.heroTextColumn}>
            <View style={styles.heroHeadlineRow}>
              <Text numberOfLines={1} style={[styles.heroTitle, glassTypographyShadow]}>
                {title}
              </Text>
              {countText ? (
                <View style={styles.heroCountGlassBadge}>
                  <Text style={styles.heroCountGlassText}>{countText}</Text>
                </View>
              ) : null}
            </View>
            {subtitle ? (
              <Text numberOfLines={1} style={[styles.heroSubtitle, glassTypographyShadow]}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        </View>
        {rightActions ? <View style={styles.heroActionsRow}>{rightActions}</View> : null}
      </View>

      {/* Row 2: Horizontal quick group chips (glass) */}
      {middleSlot ? <View style={styles.heroMiddleSlot}>{middleSlot}</View> : null}

      {/* Row 3: Glass gallery toolbar + active filter strip */}
      {toolbarSlot ? <View style={styles.heroToolbarSlot}>{toolbarSlot}</View> : null}
      {footerSlot}
    </Animated.View>
  );
});

export interface ImmersiveIpStickyHeaderProps {
  title: string;
  titleSlot?: ReactNode;
  count?: number;
  theme: ImmersiveBackdropTheme;
  showBackButton?: boolean;
  onBack?: () => void;
  rightActions?: ReactNode;
  animatedStyle?: any;
  animatedProps?: any;
  staticFallback?: boolean;
}

/**
 * Collapsed sticky top bar:
 * - Strictly renders ONLY the dominant-color atmospheric background (NO cover image)
 *   alongside high-contrast white title text & smoked-glass controls.
 */
export const ImmersiveIpStickyHeader = memo(function ImmersiveIpStickyHeader({
  title,
  titleSlot,
  count,
  theme,
  showBackButton = false,
  onBack,
  rightActions,
  animatedStyle,
  animatedProps,
  staticFallback = false,
}: ImmersiveIpStickyHeaderProps) {
  const statusBarHeight = useStableTopInset();

  const content = (
    <View
      style={[
        styles.stickyBarRow,
        {
          borderBottomColor: theme.stickyBorderColor,
        },
      ]}
    >
      <View style={styles.stickyLeft}>
        {showBackButton && onBack ? (
          <ImmersiveGlassIconButton accessibilityLabel="返回" compact onPress={onBack}>
            <Ionicons color={glassSurfaceColors.idleIcon} name="chevron-back" size={18} />
          </ImmersiveGlassIconButton>
        ) : null}
        {titleSlot ? (
          <View style={styles.stickyTitleSlot}>{titleSlot}</View>
        ) : (
          <>
            <Text
              numberOfLines={1}
              style={[
                styles.stickyTitle,
                typography.resolveGalleryTitleFontStyle(title, 14, { allowLatinSerif: true }),
                glassTypographyShadow,
              ]}
            >
              {title}
            </Text>
            {typeof count === 'number' ? (
              <View style={styles.stickyCountGlassBadge}>
                <Text style={styles.stickyCountGlassText}>{count}</Text>
              </View>
            ) : null}
          </>
        )}
      </View>
      {rightActions ? <View style={styles.stickyRight}>{rightActions}</View> : null}
    </View>
  );

  if (staticFallback) {
    return (
      <View
        style={[
          styles.stickyHostStatic,
          {
            backgroundColor: theme.stickyHeaderBg,
            height: statusBarHeight + 48,
            paddingTop: statusBarHeight,
          },
        ]}
      >
        {content}
      </View>
    );
  }

  return (
    <Animated.View
      animatedProps={animatedProps}
      style={[
        styles.stickyHostAnimated,
        {
          backgroundColor: theme.stickyHeaderBg,
          height: statusBarHeight + 48,
          paddingTop: statusBarHeight,
        },
        animatedStyle,
      ]}
    >
      {content}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  backdropHost: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  backdropWashWrap: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.42,
  },
  backdropCoverWash: {
    ...StyleSheet.absoluteFillObject,
    transform: [{ scale: 1.15 }],
  },
  bottomGlassEdge: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 8,
  },
  glassIconButton: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  glassIconButtonCompact: {
    height: 28,
    width: 28,
  },
  importGlassButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    height: 32,
    paddingHorizontal: spacing[3],
  },
  importGlassText: {
    ...typography.createControlLabelStyle(12),
    color: glassSurfaceColors.idleText,
    letterSpacing: 0.4,
  },
  importGlassCompactButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1],
    height: 28,
    paddingHorizontal: 10, // Between spacing[2] and spacing[3] to keep header action compact
  },
  importGlassCompactText: {
    ...typography.createControlLabelStyle(11),
    color: glassSurfaceColors.idleText,
    letterSpacing: 0.4,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.78,
  },
  heroHost: {
    overflow: 'hidden',
    paddingBottom: spacing[2],
    paddingHorizontal: layout.pagePaddingHorizontal,
    position: 'relative',
  },
  heroTopScrim: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  heroTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: metrics.minTouchSize,
  },
  heroTitleLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[2],
    marginRight: spacing[3],
    minWidth: 0,
  },
  heroTextColumn: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  heroHeadlineRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    minWidth: 0,
  },
  heroTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: glassSurfaceColors.idleText,
    flexShrink: 1,
  },
  heroCountGlassBadge: {
    backgroundColor: glassSurfaceColors.idleFill,
    borderColor: glassSurfaceColors.border,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
  },
  heroCountGlassText: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 11,
    fontWeight: '400',
  },
  heroSubtitle: {
    color: 'rgba(255, 255, 255, 0.88)',
    fontFamily: typography.family.sans,
    fontSize: 12,
    fontWeight: '500',
  },
  heroActionsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: spacing[1.5],
  },
  heroMiddleSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10, // Between spacing[2]=8 and spacing[3]=12 to match compact header rhythm
  },
  heroToolbarSlot: {
    borderTopColor: 'rgba(255, 255, 255, 0.16)',
    borderTopWidth: StyleSheet.hairlineWidth,
    marginHorizontal: -layout.pagePaddingHorizontal,
    marginTop: 10, // Between spacing[2]=8 and spacing[3]=12
    paddingTop: spacing[1.5],
  },
  stickyHostStatic: {
    overflow: 'hidden',
    zIndex: 10,
  },
  stickyHostAnimated: {
    elevation: Platform.OS === 'android' ? 2 : 0,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 10,
  },
  stickyBarRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
  },
  stickyLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[1.5],
    marginRight: spacing[2],
    minWidth: 0,
    overflow: 'hidden',
  },
  stickyTitleSlot: {
    flex: 1,
    minWidth: 0,
  },
  stickyTitle: {
    color: glassSurfaceColors.idleText,
    flexShrink: 1,
    fontFamily: typography.family.sansMedium,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
    paddingVertical: 1,
  },
  stickyCountGlassBadge: {
    backgroundColor: glassSurfaceColors.idleFill,
    borderColor: glassSurfaceColors.border,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  stickyCountGlassText: {
    color: glassSurfaceColors.idleText,
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
    fontSize: 10,
    fontWeight: '400',
    lineHeight: 12,
  },
  stickyRight: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 0,
    gap: spacing[1.5],
  },
});
