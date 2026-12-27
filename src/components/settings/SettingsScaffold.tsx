import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, type ReactNode, type RefObject } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView as RNScrollView,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  KeyboardAwareScrollView,
  type KeyboardAwareScrollViewRef,
} from 'react-native-keyboard-controller';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../../database';
import { spacing, typography } from '../../design/tokens';
import { useUserSoftMistBackdrop } from '../../hooks/useSoftMistBackdrop';
import { useStableTopInset } from '../../hooks/useStableTopInset';
import type { SoftMistBackdropTheme } from '../../services/imagePaletteService';
import { ARCHITECTURAL_HAIRLINE_WIDTH } from '../EditorialListChrome';
import { SoftMistPageBackdrop } from '../SoftMistPageBackdrop';

export const SETTINGS_TOP_BAR_HEIGHT = 48;

export interface SettingsTopBarProps {
  title: string;
  space: PixorySpace;
  onBack: () => void;
  scrollY: SharedValue<number>;
  theme: SoftMistBackdropTheme;
  headerMode?: 'editorial' | 'compact';
  rightAction?: ReactNode;
  showSpaceBadge?: boolean;
  alwaysShowSurface?: boolean;
  surfaceColor?: string;
}

/**
 * Architectural fixed top navigation bar shared across Settings and all Settings subpages:
 * - Zero top bloat (`topInset + 48dp`), optical 16dp vertical grid alignment for the 22px chevron.
 * - Completely transparent at rest over the soft-mist canvas; smoothly reveals a porcelain
 *   backing surface and 0.5dp architectural hairline on scroll (no dirty Android elevation).
 * - In `editorial` mode (Settings index), the centered title smoothly fades in as the large
 *   page title scrolls away.
 */
export function SettingsTopBar({
  title,
  space,
  onBack,
  scrollY,
  theme,
  headerMode = 'compact',
  rightAction,
  showSpaceBadge = true,
  alwaysShowSurface = false,
  surfaceColor,
}: SettingsTopBarProps) {
  const topInset = useStableTopInset();
  const reducedMotion = useReducedMotion();
  const resolvedSurfaceBg = surfaceColor ?? theme.stickyHeaderBg;

  const surfaceAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (alwaysShowSurface) {
      return { opacity: 1 };
    }
    const opacity = interpolate(scrollY.value, [6, 26], [0, 1], Extrapolation.CLAMP);
    return { opacity };
  }, [alwaysShowSurface]);

  const compactTitleAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (headerMode !== 'editorial') {
      return { opacity: 1, transform: [{ translateY: 0 }] };
    }
    const opacity = interpolate(scrollY.value, [20, 44], [0, 1], Extrapolation.CLAMP);
    const translateY = reducedMotion
      ? 0
      : interpolate(scrollY.value, [20, 44], [5, 0], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateY }],
    };
  }, [headerMode, reducedMotion]);

  const showPersonalBadge = !rightAction && showSpaceBadge && space === 'personal';
  const centerSideInset = rightAction || showPersonalBadge ? 96 : 56;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.topBarHost,
        {
          height: topInset + SETTINGS_TOP_BAR_HEIGHT,
          paddingTop: topInset,
        },
      ]}
    >
      {/* Scroll-revealed backdrop + 0.5dp architectural hairline */}
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.topBarSurface,
          {
            backgroundColor: resolvedSurfaceBg,
            borderBottomColor: theme.hairlineColor,
          },
          surfaceAnimatedStyle,
        ]}
      />

      <View style={styles.topBarRow}>
        {/* Left: optical-aligned 22px chevron inside a comfortable 44x44 touch target */}
        <Pressable
          accessibilityLabel="返回"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [
            styles.backButton,
            pressed && { backgroundColor: theme.rowPressedBg, opacity: 0.72 },
          ]}
        >
          <Ionicons color="#17191C" name="chevron-back" size={22} />
        </Pressable>

        {/* Center: mathematically centered title with collision-safe inset for right badge/actions */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.centerTitleWrap,
            { left: centerSideInset, right: centerSideInset },
            compactTitleAnimatedStyle,
          ]}
        >
          <Text maxFontSizeMultiplier={1.2} numberOfLines={1} style={styles.centerTitle}>
            {title}
          </Text>
        </Animated.View>

        {/* Right: optional action or restrained personal-space lock micro-badge */}
        <View style={styles.rightSlot}>
          {rightAction ??
            (showPersonalBadge ? (
              <View
                style={[
                  styles.personalBadge,
                  { borderColor: theme.hairlineColor },
                ]}
              >
                <Ionicons color="rgba(23, 25, 28, 0.58)" name="lock-closed" size={10.5} />
                <Text maxFontSizeMultiplier={1.15} style={styles.personalBadgeText}>
                  隐私空间
                </Text>
              </View>
            ) : null)}
        </View>
      </View>
    </View>
  );
}

export interface SettingsScaffoldProps {
  title: string;
  space: PixorySpace;
  onBack: () => void;
  children: ReactNode | ((ctx: { theme: SoftMistBackdropTheme; topPadding: number }) => ReactNode);
  headerMode?: 'editorial' | 'compact';
  rightAction?: ReactNode;
  showSpaceBadge?: boolean;
  scrollable?: boolean;
  /** Use KeyboardAwareScrollView when the settings page contains text inputs. */
  keyboardAware?: boolean;
  /** Optional shared scrollY for `scrollable={false}` pages with custom inner ScrollViews. */
  externalScrollY?: SharedValue<number>;
  scrollViewRef?: RefObject<RNScrollView | KeyboardAwareScrollViewRef | null>;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  contentContainerStyle?: StyleProp<ViewStyle>;
  footer?: ReactNode;
  /** Override solid canvas color; defaults to full-bleed SoftMistPageBackdrop. */
  backgroundColor?: string;
  /** Keep sticky header surface + bottom hairline visible even at scrollY=0 (e.g. fixed-preview screens). */
  alwaysShowHeaderSurface?: boolean;
  /** Custom top bar backdrop color when scrolled (defaults to soft-mist `stickyHeaderBg`). */
  headerSurfaceColor?: string;
  /** Hide the fixed top bar (e.g. while a fullscreen auth gate covers the page). */
  hideTopBar?: boolean;
  /** Extra horizontal padding on scroll container (defaults to 0 for full-bleed rows). */
  bodyStyle?: StyleProp<ViewStyle>;
}

export function SettingsScaffold({
  title,
  space,
  onBack,
  children,
  headerMode = 'compact',
  rightAction,
  showSpaceBadge = true,
  scrollable = true,
  keyboardAware = false,
  externalScrollY,
  scrollViewRef,
  onScroll,
  contentContainerStyle,
  footer,
  backgroundColor,
  alwaysShowHeaderSurface = false,
  headerSurfaceColor,
  hideTopBar = false,
  bodyStyle,
}: SettingsScaffoldProps) {
  const topInset = useStableTopInset();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const { coverUri: backdropCoverUri, theme: backdropTheme } = useUserSoftMistBackdrop(space);
  const internalScrollY = useSharedValue(0);
  const activeScrollY = externalScrollY ?? internalScrollY;

  useEffect(() => {
    internalScrollY.value = 0;
  }, [internalScrollY, space]);

  const topPadding = topInset + SETTINGS_TOP_BAR_HEIGHT;
  const bottomPadding = insets.bottom + 32;

  // Preserve safe top-bar clearance and bottom gesture inset even if caller passes
  // shorthand `padding` / `paddingVertical` / `paddingTop` / `paddingBottom`.
  const resolvedScrollContentStyle = useMemo<StyleProp<ViewStyle>>(() => {
    const flat = StyleSheet.flatten(contentContainerStyle) ?? {};
    const extraTop =
      typeof flat.paddingTop === 'number'
        ? flat.paddingTop
        : typeof flat.paddingVertical === 'number'
          ? flat.paddingVertical
          : typeof flat.padding === 'number'
            ? flat.padding
            : 0;
    const extraBottom =
      typeof flat.paddingBottom === 'number'
        ? flat.paddingBottom
        : typeof flat.paddingVertical === 'number'
          ? flat.paddingVertical
          : typeof flat.padding === 'number'
            ? flat.padding
            : 0;
    return [
      styles.scrollContent,
      contentContainerStyle,
      {
        paddingTop: topPadding + extraTop,
        paddingBottom: Math.max(bottomPadding, insets.bottom + extraBottom),
      },
    ];
  }, [bottomPadding, contentContainerStyle, insets.bottom, topPadding]);

  const animatedScrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      'worklet';
      internalScrollY.value = event.contentOffset.y;
    },
  });

  const editorialTitleStyle = useAnimatedStyle(() => {
    'worklet';
    const opacity = interpolate(activeScrollY.value, [0, 36], [1, 0], Extrapolation.CLAMP);
    const translateY = reducedMotion
      ? 0
      : interpolate(activeScrollY.value, [0, 36], [0, -6], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateY }],
    };
  }, [reducedMotion]);

  const resolvedChildren =
    typeof children === 'function'
      ? children({ theme: backdropTheme, topPadding })
      : children;

  const editorialHero =
    headerMode === 'editorial' ? (
      <Animated.View style={[styles.editorialTitleBlock, editorialTitleStyle]}>
        <Text numberOfLines={1} style={styles.editorialTitle}>
          {title}
        </Text>
      </Animated.View>
    ) : null;

  const resolvedSurfaceColor = headerSurfaceColor ?? backgroundColor ?? backdropTheme.stickyHeaderBg;

  return (
    <View
      collapsable={false}
      style={[
        styles.root,
        { backgroundColor: backgroundColor ?? backdropTheme.baseSolidColor },
      ]}
    >
      {!backgroundColor ? (
        <SoftMistPageBackdrop
          coverUri={backdropCoverUri}
          space={space}
          theme={backdropTheme}
        />
      ) : null}

      {scrollable ? (
        keyboardAware ? (
          <KeyboardAwareScrollView
            ref={scrollViewRef as RefObject<KeyboardAwareScrollViewRef | null>}
            bottomOffset={spacing[6]}
            contentContainerStyle={resolvedScrollContentStyle}
            directionalLockEnabled
            extraKeyboardSpace={spacing[4]}
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            keyboardShouldPersistTaps="handled"
            onScroll={(event) => {
              internalScrollY.value = event.nativeEvent.contentOffset.y;
              onScroll?.(event);
            }}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
            style={styles.flex}
          >
            {editorialHero}
            {resolvedChildren}
          </KeyboardAwareScrollView>
        ) : (
          <Animated.ScrollView
            ref={scrollViewRef as RefObject<Animated.ScrollView | null>}
            contentContainerStyle={resolvedScrollContentStyle}
            directionalLockEnabled
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            keyboardShouldPersistTaps="handled"
            onScroll={onScroll ? (event) => {
              internalScrollY.value = event.nativeEvent.contentOffset.y;
              onScroll(event);
            } : animatedScrollHandler}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
            style={styles.flex}
          >
            {editorialHero}
            {resolvedChildren}
          </Animated.ScrollView>
        )
      ) : (
        <View style={[styles.nonScrollBody, { paddingTop: topPadding }, bodyStyle]}>
          {editorialHero}
          {resolvedChildren}
        </View>
      )}

      {footer ? <View style={styles.footerWrap}>{footer}</View> : null}

      {!hideTopBar ? (
        <SettingsTopBar
          alwaysShowSurface={alwaysShowHeaderSurface}
          headerMode={headerMode}
          onBack={onBack}
          rightAction={rightAction}
          scrollY={activeScrollY}
          showSpaceBadge={showSpaceBadge}
          space={space}
          surfaceColor={resolvedSurfaceColor}
          theme={backdropTheme}
          title={title}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    zIndex: 0,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  nonScrollBody: {
    flex: 1,
  },
  footerWrap: {
    width: '100%',
  },
  topBarHost: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 20,
  },
  topBarSurface: {
    borderBottomWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
  },
  topBarRow: {
    alignItems: 'center',
    flexDirection: 'row',
    height: SETTINGS_TOP_BAR_HEIGHT,
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    position: 'relative',
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 22,
    height: 44,
    justifyContent: 'center',
    marginLeft: -16,
    width: 44,
    zIndex: 2,
  },
  centerTitleWrap: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 60,
    position: 'absolute',
    right: 60,
    top: 0,
  },
  centerTitle: {
    color: '#17191C',
    fontFamily: typography.family.sansMedium,
    fontSize: 16.5,
    fontWeight: '600',
    includeFontPadding: false,
    letterSpacing: -0.25,
  },
  rightSlot: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    minWidth: 36,
    zIndex: 2,
  },
  personalBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.56)',
    borderRadius: 999,
    borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
    flexDirection: 'row',
    gap: 4,
    minHeight: 24,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  personalBadgeText: {
    color: 'rgba(23, 25, 28, 0.64)',
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
    fontWeight: '500',
    includeFontPadding: false,
  },
  editorialTitleBlock: {
    paddingBottom: 10,
    paddingHorizontal: spacing[4],
    paddingTop: 6,
  },
  editorialTitle: {
    color: '#17191C',
    fontFamily: typography.family.sansMedium,
    fontSize: 28,
    fontWeight: '600',
    includeFontPadding: false,
    letterSpacing: -0.6,
    lineHeight: 34,
  },
});
