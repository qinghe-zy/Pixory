import { useEffect, type ReactNode } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

import type { PixorySpace } from '../database';
import type { PageBackgroundVariant } from '../design/backgrounds';
import { colors, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import { aiLightColors } from './ai/aiLightTheme';
import { InWindowModal } from './InWindowModal';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';
import { PrimaryButton } from './PrimaryButton';
import { RootOverlayPortal, useRouteFocus } from './RootOverlayPortal';

interface AppDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  primaryLabel: string;
  onPrimary: () => void;
  onClose: () => void;
  secondaryLabel?: string | null;
  tertiaryLabel?: string;
  onTertiary?: () => void;
  danger?: boolean;
  children?: ReactNode;
  primaryDisabled?: boolean;
  actionLayout?: 'stack' | 'primaryThenSplit' | 'horizontal';
  compactActions?: boolean;
  backgroundVariant?: PageBackgroundVariant;
  accent?: 'default' | 'ai';
  dismissible?: boolean;
  appearance?: 'default' | 'opaqueMonochrome';
  tone?: 'light' | 'dark';
  presentation?: 'modal' | 'portal';
  scrollable?: boolean;
  space?: PixorySpace;
}

export function AppDialog({
  visible,
  title,
  message,
  primaryLabel,
  onPrimary,
  onClose,
  secondaryLabel = '取消',
  tertiaryLabel,
  onTertiary,
  danger = false,
  children,
  primaryDisabled = false,
  actionLayout = 'horizontal',
  compactActions = false,
  accent = 'default',
  dismissible = true,
  appearance = 'opaqueMonochrome',
  tone = 'light',
  presentation = 'modal',
  scrollable = true,
  space = 'normal',
}: AppDialogProps) {
  const isPortal = presentation === 'portal';
  const isRouteFocused = useRouteFocus();
  const isDark = tone === 'dark';

  useEffect(() => {
    if (!isPortal || !visible || !isRouteFocused) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (dismissible) {
        onClose();
      }
      return true;
    });
    return () => subscription.remove();
  }, [dismissible, isPortal, isRouteFocused, onClose, visible]);

  const isOpaqueMonochrome = appearance === 'opaqueMonochrome';
  const splitSecondaryActions = actionLayout === 'primaryThenSplit' && Boolean(tertiaryLabel && onTertiary);
  const primaryTone = accent === 'ai' ? (danger ? 'danger' : 'ai') : (danger ? 'danger' : 'default');
  const secondaryTone = accent === 'ai' ? 'ai' : 'default';
  const computedActionLayout = actionLayout !== 'stack' ? actionLayout : ((secondaryLabel && !tertiaryLabel) ? 'horizontal' : 'stack');

  if (!visible) {
    return null;
  }

  const renderActionButton = (opts: {
    label: string;
    onPress: () => void;
    variant: 'solid' | 'outline';
    disabled?: boolean;
    isDanger?: boolean;
    buttonTone: 'default' | 'dark' | 'danger' | 'ai';
  }) => {
    if (isDark) {
      const isSolid = opts.variant === 'solid';
      return (
        <Pressable
          accessibilityRole="button"
          disabled={opts.disabled}
          onPress={opts.onPress}
          style={({ pressed }) => [
            styles.darkActionBtn,
            compactActions && styles.darkActionBtnCompact,
            isSolid
              ? opts.isDanger
                ? styles.darkActionSolidDanger
                : styles.darkActionSolidPrimary
              : styles.darkActionOutline,
            opts.disabled && styles.darkActionDisabled,
            pressed && !opts.disabled && styles.darkActionPressed,
          ]}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.darkActionText,
              isSolid
                ? opts.isDanger
                  ? styles.darkActionTextDangerSolid
                  : styles.darkActionTextPrimarySolid
                : styles.darkActionTextOutline,
            ]}
          >
            {opts.label}
          </Text>
        </Pressable>
      );
    }

    if (opts.variant === 'solid') {
      return (
        <PrimaryButton
          compact={compactActions}
          disabled={opts.disabled}
          label={opts.label}
          onPress={opts.onPress}
          shape={isOpaqueMonochrome ? 'rectangular' : 'default'}
          tone={danger ? 'danger' : opts.buttonTone}
          variant="solid"
        />
      );
    }

    return (
      <PrimaryButton
        compact={compactActions}
        disabled={opts.disabled}
        label={opts.label}
        onPress={opts.onPress}
        shape={isOpaqueMonochrome ? 'rectangular' : 'default'}
        tone={opts.buttonTone}
        variant="outline"
      />
    );
  };

  const dialogContent = (
    <KeyboardAvoidingView
      behavior="padding"
      style={styles.keyboardAvoiding}
    >
      <View style={[styles.overlay, isDark && styles.darkOverlay]}>
        {isDark && Platform.OS === 'ios' ? (
          <BlurView intensity={26} pointerEvents="none" style={StyleSheet.absoluteFill} tint="dark" />
        ) : null}
        {dismissible ? <Pressable accessibilityLabel="关闭弹窗" accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} /> : null}
        <View
          style={[
            styles.panel,
            accent === 'ai' ? styles.aiPanel : null,
            isOpaqueMonochrome && !isDark ? styles.opaqueMonochromePanel : null,
            isDark ? styles.darkPanel : null,
          ]}
        >
          <View style={styles.header}>
            <Text
              style={[
                styles.title,
                accent === 'ai' ? styles.aiTitle : danger ? (isDark ? styles.darkDangerTitle : styles.dangerTitle) : null,
                isDark && !danger ? styles.darkTitle : null,
              ]}
            >
              {title}
            </Text>
          </View>
          {scrollable ? (
            <ScrollView
              bounces={false}
              contentContainerStyle={styles.scrollContentContainer}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled={true}
              showsVerticalScrollIndicator={true}
              style={styles.scrollArea}
            >
              {message ? (
                <Text style={[styles.message, accent === 'ai' ? styles.aiMessage : null, isDark ? styles.darkMessage : null]}>
                  {message}
                </Text>
              ) : null}
              {children ? <View style={styles.body}>{children}</View> : null}
            </ScrollView>
          ) : (
            <>
              {message ? (
                <Text style={[styles.message, accent === 'ai' ? styles.aiMessage : null, isDark ? styles.darkMessage : null]}>
                  {message}
                </Text>
              ) : null}
              {children ? <View style={styles.body}>{children}</View> : null}
            </>
          )}
          <View style={[styles.actions, compactActions ? styles.compactActions : null, computedActionLayout === 'horizontal' ? styles.secondaryActionRow : null]}>
            {computedActionLayout === 'horizontal' ? (
              <>
                {secondaryLabel ? (
                  <View style={styles.secondaryActionItem}>
                    {renderActionButton({
                      label: secondaryLabel,
                      onPress: onClose,
                      variant: 'outline',
                      buttonTone: isOpaqueMonochrome ? 'dark' : secondaryTone,
                    })}
                  </View>
                ) : null}
                <View style={styles.secondaryActionItem}>
                  {renderActionButton({
                    label: primaryLabel,
                    onPress: onPrimary,
                    variant: 'solid',
                    disabled: primaryDisabled,
                    isDanger: danger,
                    buttonTone: danger ? 'danger' : isOpaqueMonochrome ? 'dark' : primaryTone,
                  })}
                </View>
              </>
            ) : (
              <>
                {renderActionButton({
                  label: primaryLabel,
                  onPress: onPrimary,
                  variant: 'solid',
                  disabled: primaryDisabled,
                  isDanger: danger,
                  buttonTone: danger ? 'danger' : isOpaqueMonochrome ? 'dark' : primaryTone,
                })}
                {splitSecondaryActions ? (
                  <View style={styles.secondaryActionRow}>
                    <View style={styles.secondaryActionItem}>
                      {renderActionButton({
                        label: tertiaryLabel ?? '',
                        onPress: onTertiary ?? onClose,
                        variant: 'outline',
                        buttonTone: isOpaqueMonochrome ? 'dark' : secondaryTone,
                      })}
                    </View>
                    <View style={styles.secondaryActionItem}>
                      {secondaryLabel
                        ? renderActionButton({
                            label: secondaryLabel,
                            onPress: onClose,
                            variant: 'outline',
                            buttonTone: isOpaqueMonochrome ? 'dark' : secondaryTone,
                          })
                        : null}
                    </View>
                  </View>
                ) : (
                  <>
                    {tertiaryLabel && onTertiary
                      ? renderActionButton({
                          label: tertiaryLabel,
                          onPress: onTertiary,
                          variant: 'outline',
                          buttonTone: isOpaqueMonochrome ? 'dark' : secondaryTone,
                        })
                      : null}
                    {secondaryLabel
                      ? renderActionButton({
                          label: secondaryLabel,
                          onPress: onClose,
                          variant: 'outline',
                          buttonTone: isOpaqueMonochrome ? 'dark' : secondaryTone,
                        })
                      : null}
                  </>
                )}
              </>
            )}
          </View>
        </View>
      </View>
      {!isPortal ? <PersonalStealthCurtain space={space} /> : null}
    </KeyboardAvoidingView>
  );

  if (isPortal) {
    return (
      <RootOverlayPortal order={70} visible={visible}>
        {dialogContent}
      </RootOverlayPortal>
    );
  }

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={dismissible ? onClose : undefined}
      overlayOrder={70}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      {dialogContent}
    </InWindowModal>
  );
}

const styles = StyleSheet.create({
  keyboardAvoiding: {
    flex: 1,
  },
  overlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(22, 30, 40, 0.36)',
    flex: 1,
    justifyContent: 'center',
    padding: spacing[5],
  },
  panel: {
    ...shadows.floating,
    backgroundColor: '#f9f9f9',
    borderColor: colors.border.default,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    gap: rhythm.entryCardGap,
    maxWidth: 360,
    maxHeight: '68%',
    padding: spacing[5],
    width: '100%',
  },
  aiPanel: {
    backgroundColor: aiLightColors.surface,
    borderColor: aiLightColors.hairline,
    borderRadius: radius.lg,
  },
  opaqueMonochromePanel: {
    backgroundColor: '#f9f9f9',
    borderColor: '#1a1c1c',
    borderRadius: 8,
    shadowOpacity: 0,
  },
  header: {
    minHeight: 0,
  },
  scrollArea: {
    flexShrink: 1,
    maxHeight: 280,
  },
  scrollContentContainer: {
    gap: rhythm.cardContentGap,
    paddingVertical: 1,
  },
  copy: {
    gap: rhythm.cardContentGap,
  },
  title: {
    ...typography.textStyles.navTitle,
    color: colors.text.title,
  },
  dangerTitle: {
    color: colors.semantic.danger,
  },
  aiTitle: {
    color: aiLightColors.ink,
  },
  message: {
    ...typography.textStyles.body,
    color: colors.text.body,
    lineHeight: 22,
  },
  actions: {
    gap: rhythm.cardContentGap,
  },
  aiMessage: {
    color: aiLightColors.mutedReadable,
  },
  compactActions: {
    gap: spacing[2],
  },
  secondaryActionRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  secondaryActionItem: {
    flex: 1,
    minWidth: 0,
  },
  body: {
    gap: rhythm.listCardGap,
  },
  darkOverlay: {
    backgroundColor: 'rgba(6, 7, 10, 0.68)',
  },
  darkPanel: {
    backgroundColor: '#18191E',
    borderColor: 'rgba(255, 255, 255, 0.13)',
    borderRadius: radius.xl,
    shadowOpacity: 0,
  },
  darkTitle: {
    color: '#F4F4F2',
  },
  darkDangerTitle: {
    color: '#F06A64',
  },
  darkMessage: {
    color: 'rgba(244, 244, 242, 0.74)',
  },
  darkActionBtn: {
    alignItems: 'center',
    borderRadius: radius.md,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: spacing[3],
  },
  darkActionBtnCompact: {
    minHeight: 40,
  },
  darkActionSolidPrimary: {
    backgroundColor: '#F2F2EE',
  },
  darkActionSolidDanger: {
    backgroundColor: '#D64942',
  },
  darkActionOutline: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  darkActionDisabled: {
    opacity: 0.42,
  },
  darkActionPressed: {
    opacity: 0.78,
  },
  darkActionText: {
    fontFamily: typography.family.base,
    fontSize: 14,
    fontWeight: '600',
  },
  darkActionTextPrimarySolid: {
    color: '#121316',
  },
  darkActionTextDangerSolid: {
    color: '#FFFFFF',
  },
  darkActionTextOutline: {
    color: '#E8E8E4',
  },
});

