import type { ReactNode, RefObject } from 'react';
import {
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppScreen } from '../AppScreen';
import type { PageBackgroundVariant } from '../../design/backgrounds';
import { layout, radius, rhythm, spacing, typography } from '../../design/tokens';
import { aiLightColors } from './aiLightTheme';
import { BackButton } from '../BackButton';

interface AiLightScaffoldProps {
  bodyStyle?: StyleProp<ViewStyle>;
  backgroundColor?: string;
  backgroundVariant?: PageBackgroundVariant;
  children: ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
  errorMessage?: string | null;
  footer?: ReactNode;
  headerDividerVisible?: boolean;
  loading?: boolean;
  onBack?: () => void;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  rightAction?: ReactNode;
  scrollable?: boolean;
  scrollViewRef?: RefObject<ScrollView | null>;
  showHeader?: boolean;
  subtitle?: string;
  title: string;
  titleSlot?: ReactNode;
  customTopPadding?: number;
  hideStatusBarShield?: boolean;
  fullBleed?: boolean;
  footerNaked?: boolean;
}

export function AiLightScaffold({
  bodyStyle,
  backgroundColor,
  backgroundVariant,
  children,
  contentContainerStyle,
  errorMessage,
  footer,
  headerDividerVisible = true,
  loading = false,
  onBack,
  onScroll,
  rightAction,
  scrollable = false,
  scrollViewRef,
  showHeader = true,
  subtitle,
  title,
  titleSlot,
  customTopPadding,
  hideStatusBarShield = false,
  fullBleed = false,
  footerNaked = false,
}: AiLightScaffoldProps) {
  const insets = useSafeAreaInsets();
  const statusBarHeight = Platform.OS === 'android' ? Math.max(StatusBar.currentHeight ?? 0, insets.top) : insets.top;
  const computedTopPadding = customTopPadding !== undefined ? customTopPadding : statusBarHeight + layout.pageTopOffset;
  const resolvedBgColor = backgroundColor ?? aiLightColors.canvas;

  return (
    <View style={styles.scaffoldContainer}>
      {/* 顶部状态栏背景同色遮罩：可根据页面需求隐藏，避免覆盖标题或产生视觉遮挡 */}
      {!hideStatusBarShield ? (
        <View
          pointerEvents="none"
          style={[
            styles.statusBarShield,
            {
              height: statusBarHeight,
              backgroundColor: resolvedBgColor,
            },
          ]}
        />
      ) : null}
      <AppScreen
        backgroundColor={resolvedBgColor}
        backgroundVariant={backgroundVariant}
        contentStyle={[fullBleed && { paddingHorizontal: 0 }, contentContainerStyle]}
        footer={footer}
        footerNaked={footerNaked}
        footerStyle={styles.footer}
        onScroll={onScroll}
        scrollViewRef={scrollViewRef}
        scrollable={scrollable}
      >
        {showHeader ? (
          <View
            style={[
              styles.header,
              !headerDividerVisible && styles.headerNoDivider,
              fullBleed && { paddingHorizontal: layout.pagePaddingHorizontal },
              { paddingTop: computedTopPadding },
            ]}
          >
            <View style={styles.side}>
              {onBack ? <BackButton onPress={onBack} color={aiLightColors.ink} /> : null}
            </View>
            <View style={styles.titleWrap}>
              {titleSlot ?? (
                <Text numberOfLines={1} style={styles.title}>
                  {title}
                </Text>
              )}
              {subtitle ? <Text numberOfLines={1} style={styles.subtitle}>{subtitle}</Text> : null}
            </View>
            <View style={styles.side}>{rightAction}</View>
          </View>
        ) : (
          <View style={{ paddingTop: computedTopPadding }} />
        )}
        {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
        <View pointerEvents={loading ? 'none' : 'auto'} style={[{ flex: 1 }, bodyStyle, loading && styles.loadingContent]}>
          {children}
        </View>
      </AppScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  scaffoldContainer: {
    flex: 1,
  },
  statusBarShield: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 99,
  },
  header: {
    alignItems: 'center',
    borderBottomColor: aiLightColors.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.inlineGap,
    minHeight: layout.headerHeight,
  },
  headerNoDivider: {
    borderBottomWidth: 0,
  },
  side: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    minWidth: spacing[10],
  },
  titleWrap: {
    alignItems: 'flex-start',
    flex: 1,
    gap: rhythm.microGap,
  },
  title: {
    ...typography.textStyles.navTitle,
    color: aiLightColors.ink,
    fontFamily: typography.family.sansMedium,
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 24,
  },
  subtitle: {
    ...typography.textStyles.caption,
    color: aiLightColors.muted,
  },
  errorText: {
    ...typography.textStyles.caption,
    color: aiLightColors.primaryActive,
  },
  footer: {
    backgroundColor: aiLightColors.canvas,
    borderTopColor: aiLightColors.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  loadingContent: {
    opacity: 0.7,
  },
  pressed: {
    opacity: 0.72,
  },
});
