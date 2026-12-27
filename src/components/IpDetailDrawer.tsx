import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, SlideInRight, SlideOutRight, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../database';
import { colors, radius, shadows, spacing, typography } from '../design/tokens';
import type { ImmersiveBackdropTheme } from '../services/imagePaletteService';
import { InWindowModal as Modal } from './InWindowModal';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';
import { UnprintedPlatePlaceholder } from './gallery/UnprintedPlatePlaceholder';
import { SecureImage } from './SecureImage';

const SMOKED_PROGRESS_FALLBACK_HEX = '#E8E8E4';
const MIN_SMOKED_PROGRESS_LUMINANCE = 0.28;

function parseHexRgb(hex?: string | null): [number, number, number] | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = Number.parseInt(cleaned[0] + cleaned[0], 16);
    const g = Number.parseInt(cleaned[1] + cleaned[1], 16);
    const b = Number.parseInt(cleaned[2] + cleaned[2], 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  if (cleaned.length >= 6) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
    return [r, g, b];
  }
  return null;
}

function hexToRgba(hex: string | null | undefined, alpha: number, fallback: string): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

/**
 * Ensures progress fill bars on smoked dark drawers remain legible even when an IP cover
 * has an ultra-dark dominant accent color.
 */
export function resolveSmokedProgressFillColor(accentHex?: string | null): string {
  const rgb = parseHexRgb(accentHex);
  if (!rgb) return SMOKED_PROGRESS_FALLBACK_HEX;
  const [r, g, b] = rgb.map((v) => v / 255);
  const relativeLuminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return relativeLuminance < MIN_SMOKED_PROGRESS_LUMINANCE
    ? SMOKED_PROGRESS_FALLBACK_HEX
    : accentHex!.trim();
}

export interface IpDetailDrawerProps {
  onClose: () => void;
  visible: boolean;
  children: ReactNode;
  title?: string;
  subtitle?: string;
  headerThumbUri?: string | null;
  headerThumbBlurRadius?: number;
  headerInitials?: string;
  space?: PixorySpace;
  tone?: 'glass' | 'light';
  theme?: ImmersiveBackdropTheme;
}

/**
 * 60fps right-edge IP detail drawer:
 * - In `glass` tone (default): uses matte smoked translucent solid base tinted with the IP's
 *   `backdropTheme.accentColor` (zero nested Android BlurView jank) + crisp 1px left refraction rim.
 * - iOS backdrop uses native BlurView; Android backdrop uses smooth dark atmospheric scrim.
 */
export function IpDetailDrawer({
  onClose,
  visible,
  children,
  title = 'IP 概览',
  subtitle,
  headerThumbUri,
  headerThumbBlurRadius,
  headerInitials,
  space = 'normal',
  tone = 'glass',
  theme,
}: IpDetailDrawerProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const isGlass = tone === 'glass';
  const topTint = hexToRgba(theme?.accentColor, 0.14, 'rgba(255, 255, 255, 0.05)');
  const bottomTint = hexToRgba(theme?.accentColor, 0.06, 'rgba(255, 255, 255, 0.02)');

  return (
    <Modal animationType="none" onRequestClose={onClose} overlayOrder={55} statusBarTranslucent transparent visible={visible}>
      <View style={styles.overlay}>
        <Animated.View
          entering={reducedMotion ? undefined : FadeIn.duration(200)}
          exiting={reducedMotion ? undefined : FadeOut.duration(200)}
          style={StyleSheet.absoluteFill}
        >
          {isGlass && Platform.OS === 'ios' ? (
            <BlurView intensity={36} pointerEvents="none" style={StyleSheet.absoluteFill} tint="dark" />
          ) : null}
          <Pressable
            accessibilityLabel="关闭面板"
            onPress={onClose}
            style={[
              styles.backdrop,
              isGlass
                ? Platform.OS === 'ios'
                  ? styles.backdropGlassIos
                  : styles.backdropGlassAndroid
                : null,
            ]}
          />
        </Animated.View>

        <Animated.View
          entering={reducedMotion ? undefined : SlideInRight.duration(240)}
          exiting={reducedMotion ? undefined : SlideOutRight.duration(200)}
          style={[styles.drawer, isGlass ? styles.drawerGlass : styles.drawerLight]}
        >
          {isGlass ? (
            <LinearGradient
              colors={[topTint, 'rgba(16, 18, 24, 0)', bottomTint]}
              end={{ x: 0.9, y: 1 }}
              pointerEvents="none"
              start={{ x: 0, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
          ) : null}

          <View
            style={[
              styles.header,
              isGlass && styles.headerGlass,
              { paddingTop: insets.top + spacing[5] },
            ]}
          >
            <View style={styles.headerIdentity}>
              {headerThumbUri ? (
                <View style={[styles.headerThumbWrap, isGlass && styles.headerThumbWrapGlass]}>
                  <SecureImage
                    blurRadius={headerThumbBlurRadius}
                    contentFit="cover"
                    space={space}
                    style={styles.headerThumbImage}
                    uri={headerThumbUri}
                  />
                </View>
              ) : headerInitials ? (
                <View style={[styles.headerThumbFallback, isGlass && styles.headerThumbWrapGlass]}>
                  <UnprintedPlatePlaceholder
                    micro
                    tone={isGlass ? 'glass' : 'paper'}
                    variantSeed={headerInitials}
                  />
                </View>
              ) : null}
              <View style={styles.headerTitleBlock}>
                <Text numberOfLines={1} style={[styles.title, isGlass && styles.glassTitleText]}>
                  {title}
                </Text>
                {subtitle ? (
                  <Text numberOfLines={1} style={[styles.subtitle, isGlass && styles.glassSubText]}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
            </View>
            <Pressable
              accessibilityLabel="关闭"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, isGlass && styles.closeBtnGlass, pressed && styles.pressed]}
            >
              <Ionicons color={isGlass ? '#ECECE8' : colors.text.body} name="close" size={19} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
            {children}
          </ScrollView>

          <View
            style={[
              styles.footer,
              isGlass && styles.footerGlass,
              { paddingBottom: Math.max(insets.bottom + spacing[2], spacing[5]) },
            ]}
          >
            <Pressable
              accessibilityLabel="收起面板"
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => [
                styles.footerBtn,
                isGlass && styles.footerBtnGlass,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.footerBtnText, isGlass && styles.footerBtnTextGlass]}>收起面板</Text>
              <View style={[styles.footerIconWrap, isGlass && styles.footerIconWrapGlass]}>
                <Ionicons color="#F4F4F2" name="chevron-forward" size={16} />
              </View>
            </Pressable>
          </View>
        </Animated.View>
        <PersonalStealthCurtain space={space} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15, 17, 21, 0.32)',
  },
  backdropGlassIos: {
    backgroundColor: 'rgba(8, 10, 14, 0.38)',
  },
  backdropGlassAndroid: {
    backgroundColor: 'rgba(8, 10, 14, 0.56)',
  },
  drawer: {
    height: '100%',
    maxWidth: 340,
    overflow: 'hidden',
    width: '84%',
  },
  drawerLight: {
    ...shadows.floating,
    backgroundColor: colors.background.surface,
  },
  drawerGlass: {
    backgroundColor: 'rgba(16, 18, 24, 0.94)',
    borderLeftColor: 'rgba(255, 255, 255, 0.14)',
    borderLeftWidth: 1,
  },
  header: {
    alignItems: 'center',
    borderBottomColor: colors.border.subtle,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    paddingBottom: spacing[3],
    paddingHorizontal: spacing[4],
  },
  headerGlass: {
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  headerIdentity: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[2],
    minWidth: 0,
  },
  headerThumbWrap: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.sm,
    height: 38,
    overflow: 'hidden',
    width: 38,
  },
  headerThumbWrapGlass: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  headerThumbImage: {
    height: '100%',
    width: '100%',
  },
  headerThumbFallback: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.sm,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  headerThumbInitials: {
    ...typography.textStyles.caption,
    color: colors.text.primary,
    fontWeight: '700',
  },
  headerTitleBlock: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    ...typography.textStyles.sectionTitle,
    color: colors.text.heading,
  },
  subtitle: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  glassTitleText: {
    color: '#F4F4F2',
  },
  glassSubText: {
    color: 'rgba(244, 244, 242, 0.62)',
  },
  closeBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  closeBtnGlass: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  content: {
    gap: spacing[4],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[4],
  },
  footer: {
    backgroundColor: colors.background.surface,
    borderTopColor: colors.border.subtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  footerGlass: {
    backgroundColor: 'transparent',
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
  },
  footerBtn: {
    ...shadows.xs,
    alignItems: 'center',
    backgroundColor: colors.primary.default,
    borderRadius: radius.pill,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingLeft: spacing[4],
    paddingRight: spacing[2],
  },
  footerBtnGlass: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 0,
    shadowOpacity: 0,
  },
  footerBtnText: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.inverse,
  },
  footerBtnTextGlass: {
    color: '#F4F4F2',
    fontSize: 13.5,
  },
  footerIconWrap: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  footerIconWrapGlass: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  pressed: {
    opacity: 0.72,
  },
});
