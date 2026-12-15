import type { ReactNode, RefObject } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import type { PageBackgroundVariant } from '../design/backgrounds';
import { colors, typography } from '../design/tokens';
import { useStableTopInset } from '../hooks/useStableTopInset';
import { AppScreen } from './AppScreen';
import { Header } from './Header';

interface ScreenScaffoldProps {
  title?: string;
  titleSlot?: ReactNode;
  subtitle?: string;
  titleVariant?: 'page' | 'brand';
  decorativeTitle?: string;
  onBack?: () => void;
  compactBack?: boolean;
  rightAction?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  footerNaked?: boolean;
  scrollable?: boolean;
  loading?: boolean;
  errorMessage?: string | null;
  contentContainerStyle?: StyleProp<ViewStyle>;
  backgroundVariant?: PageBackgroundVariant;
  backgroundDimmed?: boolean;
  backgroundColor?: string;
  scrollViewRef?: RefObject<ScrollView | null>;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  showHeader?: boolean;
  fullScreen?: boolean;
  headerStyle?: StyleProp<ViewStyle>;
  titleStyle?: StyleProp<TextStyle>;
}

export function ScreenScaffold({
  title,
  titleSlot,
  subtitle,
  titleVariant,
  decorativeTitle,
  onBack,
  compactBack = false,
  rightAction,
  children,
  footer,
  footerNaked,
  scrollable = false,
  loading = false,
  errorMessage,
  contentContainerStyle,
  backgroundVariant,
  backgroundDimmed,
  backgroundColor,
  scrollViewRef,
  onScroll,
  showHeader = true,
  fullScreen = false,
  headerStyle,
  titleStyle,
}: ScreenScaffoldProps) {
  const stableTopInset = useStableTopInset();

  return (
    <AppScreen
      backgroundDimmed={backgroundDimmed}
      backgroundVariant={backgroundVariant}
      backgroundColor={backgroundColor}
      contentStyle={contentContainerStyle}
      footer={footer}
      footerNaked={footerNaked}
      onScroll={onScroll}
      scrollViewRef={scrollViewRef}
      scrollable={scrollable}
    >
      {showHeader ? (
        <Header
          compactBack={compactBack}
          decorativeTitle={decorativeTitle}
          onBack={onBack}
          rightSlot={rightAction}
          style={headerStyle}
          subtitle={subtitle}
          title={title ?? ''}
          titleSlot={titleSlot}
          titleStyle={titleStyle}
          titleVariant={titleVariant}
        />
      ) : fullScreen ? null : (
        <View style={{ height: stableTopInset }} />
      )}
      {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
      <View pointerEvents={loading ? 'none' : 'auto'} style={[loading && styles.loadingContent, { flex: 1 }]}>
        {children}
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  errorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
  },
  loadingContent: {
    opacity: 0.7,
  },
});
