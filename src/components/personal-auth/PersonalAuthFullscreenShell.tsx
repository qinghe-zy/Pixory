import { Ionicons } from '@expo/vector-icons';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, radius, spacing, typography } from '../../design/tokens';

const unlockPatternImage = require('../../../assets/black.png');

type AuthShellScrollContextValue = {
  setScrollEnabled: (enabled: boolean) => void;
};

const AuthShellScrollContext = createContext<AuthShellScrollContextValue | null>(null);

export function useAuthShellScrollLock() {
  return useContext(AuthShellScrollContext);
}

export interface PersonalAuthFullscreenShellProps {
  title: string;
  description?: string;
  iconName?: keyof typeof Ionicons.glyphMap;
  topActionIcon?: 'close' | 'back';
  onTopAction: () => void;
  topActionDisabled?: boolean;
  stepLabel?: string;
  feedbackSlot?: ReactNode;
  footerSlot?: ReactNode;
  children: ReactNode;
}

export function PersonalAuthFullscreenShell({
  title,
  description,
  iconName = 'lock-closed-outline',
  topActionIcon = 'close',
  onTopAction,
  topActionDisabled = false,
  stepLabel,
  feedbackSlot,
  footerSlot,
  children,
}: PersonalAuthFullscreenShellProps) {
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, spacing[4]);
  const bottomPadding = Math.max(insets.bottom, spacing[5]);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const scrollCtxValue = useMemo(() => ({ setScrollEnabled }), []);

  return (
    <AuthShellScrollContext.Provider value={scrollCtxValue}>
    <View
      style={[
        styles.root,
        {
          paddingTop: topPadding,
          paddingBottom: bottomPadding,
        },
      ]}
    >
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Image
          resizeMode="stretch"
          source={unlockPatternImage}
          style={styles.patternBackdrop}
        />
      </View>

      <View style={styles.topBar}>
        <Pressable
          accessibilityLabel={topActionIcon === 'back' ? '返回' : '关闭'}
          accessibilityRole="button"
          disabled={topActionDisabled}
          hitSlop={10}
          onPress={onTopAction}
          style={({ pressed }) => [
            styles.topActionButton,
            topActionDisabled && styles.disabled,
            pressed && !topActionDisabled && styles.pressed,
          ]}
        >
          <Ionicons
            color={colors.text.primary}
            name={topActionIcon === 'back' ? 'chevron-back' : 'close'}
            size={22}
          />
        </Pressable>

        {stepLabel ? (
          <View style={styles.stepPill}>
            <Text style={styles.stepText}>{stepLabel}</Text>
          </View>
        ) : null}
      </View>

      <ScrollView
        bounces={false}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={scrollEnabled}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.centerColumn}>
          <View style={styles.headerBlock}>
            <View style={styles.iconCircle}>
              <Ionicons color={colors.primary.active} name={iconName} size={24} />
            </View>
            <Text style={styles.title}>{title}</Text>
            {description ? <Text style={styles.description}>{description}</Text> : null}
          </View>

          <View style={styles.feedbackSlot}>{feedbackSlot}</View>

          <View style={styles.bodyBlock}>{children}</View>
        </View>
      </ScrollView>

      {footerSlot ? <View style={styles.footerBlock}>{footerSlot}</View> : null}
    </View>
    </AuthShellScrollContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.background.page,
  },
  patternBackdrop: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.08,
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 52,
    paddingHorizontal: spacing[4],
  },
  topActionButton: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  stepPill: {
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  stepText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  scrollContent: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[3],
  },
  centerColumn: {
    alignItems: 'center',
    maxWidth: 380,
    width: '100%',
  },
  headerBlock: {
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[2],
    paddingHorizontal: spacing[2],
  },
  iconCircle: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 52,
    justifyContent: 'center',
    marginBottom: spacing[1],
    width: 52,
  },
  title: {
    ...typography.textStyles.pageTitle,
    color: colors.text.title,
    textAlign: 'center',
  },
  description: {
    ...typography.textStyles.body,
    color: colors.text.secondary,
    fontSize: typography.size.caption + 1,
    lineHeight: 20,
    textAlign: 'center',
  },
  feedbackSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[2],
    minHeight: 34,
    paddingHorizontal: spacing[2],
    width: '100%',
  },
  bodyBlock: {
    alignItems: 'center',
    gap: spacing[3],
    width: '100%',
  },
  footerBlock: {
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[5],
    paddingTop: spacing[2],
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.72,
  },
});
