import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { useEffect, useRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../database';
import { colors, layout, radius, spacing, typography } from '../design/tokens';
import { InWindowModal as Modal } from './InWindowModal';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';

export type AppActionSheetTone = 'light' | 'dark' | 'glass';

export interface AppActionSheetItem {
  key: string;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  meta?: string;
  danger?: boolean;
  disabled?: boolean;
  selected?: boolean;
  onPress: () => void;
}

interface AppActionSheetProps {
  visible: boolean;
  title: string;
  message?: string;
  items: AppActionSheetItem[];
  onClose: () => void;
  closeOnSelect?: boolean;
  cancelLabel?: string;
  space?: PixorySpace;
  tone?: AppActionSheetTone;
  overlayOrder?: number;
}

interface SheetPalette {
  overlayBg: string;
  sheetBg: string;
  sheetBorder: string;
  handleBg: string;
  titleColor: string;
  messageColor: string;
  groupBg: string;
  groupBorder: string;
  dividerColor: string;
  iconColor: string;
  labelColor: string;
  metaColor: string;
  chevronColor: string;
  selectedColor: string;
  dangerColor: string;
  rowPressedBg: string;
  cancelBg: string;
  cancelBorder: string;
  cancelText: string;
}

const SHEET_PALETTES: Record<AppActionSheetTone, SheetPalette> = {
  light: {
    overlayBg: 'rgba(12, 16, 22, 0.42)',
    sheetBg: '#F6F6F4',
    sheetBorder: 'rgba(20, 22, 26, 0.08)',
    handleBg: 'rgba(20, 22, 26, 0.18)',
    titleColor: '#16181A',
    messageColor: '#6D727A',
    groupBg: '#FFFFFF',
    groupBorder: 'rgba(20, 22, 26, 0.07)',
    dividerColor: 'rgba(20, 22, 26, 0.07)',
    iconColor: '#23262A',
    labelColor: '#16181A',
    metaColor: '#767B83',
    chevronColor: 'rgba(22, 24, 26, 0.28)',
    selectedColor: '#16181A',
    dangerColor: colors.semantic.danger,
    rowPressedBg: 'rgba(20, 22, 26, 0.045)',
    cancelBg: '#FFFFFF',
    cancelBorder: 'rgba(20, 22, 26, 0.07)',
    cancelText: '#4C5158',
  },
  dark: {
    overlayBg: 'rgba(6, 7, 10, 0.62)',
    sheetBg: '#15161A',
    sheetBorder: 'rgba(255, 255, 255, 0.12)',
    handleBg: 'rgba(255, 255, 255, 0.22)',
    titleColor: '#F3F3EF',
    messageColor: 'rgba(243, 243, 239, 0.56)',
    groupBg: 'rgba(255, 255, 255, 0.055)',
    groupBorder: 'rgba(255, 255, 255, 0.09)',
    dividerColor: 'rgba(255, 255, 255, 0.08)',
    iconColor: '#E8E8E4',
    labelColor: '#F3F3EF',
    metaColor: 'rgba(243, 243, 239, 0.52)',
    chevronColor: 'rgba(243, 243, 239, 0.3)',
    selectedColor: '#F3F3EF',
    dangerColor: '#F06A64',
    rowPressedBg: 'rgba(255, 255, 255, 0.08)',
    cancelBg: 'rgba(255, 255, 255, 0.065)',
    cancelBorder: 'rgba(255, 255, 255, 0.1)',
    cancelText: 'rgba(243, 243, 239, 0.78)',
  },
  glass: {
    overlayBg: 'rgba(8, 10, 14, 0.54)',
    sheetBg: 'rgba(18, 20, 26, 0.94)',
    sheetBorder: 'rgba(255, 255, 255, 0.15)',
    handleBg: 'rgba(255, 255, 255, 0.26)',
    titleColor: '#F5F5F2',
    messageColor: 'rgba(245, 245, 242, 0.6)',
    groupBg: 'rgba(255, 255, 255, 0.075)',
    groupBorder: 'rgba(255, 255, 255, 0.12)',
    dividerColor: 'rgba(255, 255, 255, 0.09)',
    iconColor: '#ECECE8',
    labelColor: '#F5F5F2',
    metaColor: 'rgba(245, 245, 242, 0.56)',
    chevronColor: 'rgba(245, 245, 242, 0.34)',
    selectedColor: '#F5F5F2',
    dangerColor: '#F06A64',
    rowPressedBg: 'rgba(255, 255, 255, 0.1)',
    cancelBg: 'rgba(255, 255, 255, 0.085)',
    cancelBorder: 'rgba(255, 255, 255, 0.13)',
    cancelText: 'rgba(245, 245, 242, 0.84)',
  },
};

export function AppActionSheet({
  visible,
  title,
  message,
  items,
  onClose,
  closeOnSelect = true,
  cancelLabel = '取消',
  space = 'normal',
  tone = 'light',
  overlayOrder = 65,
}: AppActionSheetProps) {
  const insets = useSafeAreaInsets();
  const selectedLockRef = useRef(false);
  const deferredTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const palette = SHEET_PALETTES[tone];
  const hasAnyIcon = items.some((item) => Boolean(item.icon));

  useEffect(() => {
    if (visible) {
      selectedLockRef.current = false;
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      if (deferredTimerRef.current) {
        clearTimeout(deferredTimerRef.current);
        deferredTimerRef.current = null;
      }
    };
  }, []);

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={overlayOrder}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.overlayRoot}>
        {Platform.OS === 'ios' ? (
          <BlurView
            intensity={tone === 'light' ? 18 : 30}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            tint="dark"
          />
        ) : null}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.overlayBg }]} />
        <Pressable
          accessibilityLabel="关闭操作面板"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />

        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.sheetBg,
              borderColor: palette.sheetBorder,
              paddingBottom: Math.max(insets.bottom + spacing[3], spacing[4]),
              paddingLeft: Math.max(layout.pagePaddingHorizontal, insets.left + spacing[3]),
              paddingRight: Math.max(layout.pagePaddingHorizontal, insets.right + spacing[3]),
            },
          ]}
        >
          <View style={[styles.handle, { backgroundColor: palette.handleBg }]} />

          <View style={styles.header}>
            <Text numberOfLines={1} style={[styles.title, { color: palette.titleColor }]}>
              {title}
            </Text>
            {message ? (
              <Text numberOfLines={2} style={[styles.message, { color: palette.messageColor }]}>
                {message}
              </Text>
            ) : null}
          </View>

          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            style={styles.listScroll}
          >
            <View
              style={[
                styles.groupedCard,
                {
                  backgroundColor: palette.groupBg,
                  borderColor: palette.groupBorder,
                },
              ]}
            >
              {items.map((item, idx) => {
                const isLast = idx === items.length - 1;
                return (
                  <View key={item.key}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={item.disabled}
                      onPress={() => {
                        if (closeOnSelect) {
                          if (selectedLockRef.current) {
                            return;
                          }
                          selectedLockRef.current = true;
                          onClose();
                          if (deferredTimerRef.current) {
                            clearTimeout(deferredTimerRef.current);
                          }
                          // Defer callback slightly so the sheet closes cleanly before pushing a route.
                          deferredTimerRef.current = setTimeout(() => {
                            deferredTimerRef.current = null;
                            item.onPress();
                          }, 180);
                        } else {
                          item.onPress();
                        }
                      }}
                      style={({ pressed }) => [
                        styles.row,
                        item.disabled ? styles.disabled : null,
                        pressed && !item.disabled ? { backgroundColor: palette.rowPressedBg } : null,
                      ]}
                    >
                      {hasAnyIcon ? (
                        <View style={styles.iconSlot}>
                          {item.icon ? (
                            <Ionicons
                              color={item.danger ? palette.dangerColor : palette.iconColor}
                              name={item.icon}
                              size={18.5}
                            />
                          ) : null}
                        </View>
                      ) : null}

                      <View style={styles.rowCopy}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.rowLabel,
                            { color: item.danger ? palette.dangerColor : palette.labelColor },
                          ]}
                        >
                          {item.label}
                        </Text>
                        {item.meta ? (
                          <Text numberOfLines={1} style={[styles.rowMeta, { color: palette.metaColor }]}>
                            {item.meta}
                          </Text>
                        ) : null}
                      </View>

                      <Ionicons
                        color={
                          !closeOnSelect && item.selected
                            ? palette.selectedColor
                            : palette.chevronColor
                        }
                        name={
                          closeOnSelect
                            ? 'chevron-forward'
                            : item.selected
                              ? 'checkmark-circle'
                              : 'ellipse-outline'
                        }
                        size={15}
                      />
                    </Pressable>
                    {!isLast ? (
                      <View
                        style={[
                          styles.rowDivider,
                          {
                            backgroundColor: palette.dividerColor,
                            marginLeft: hasAnyIcon ? 50 : spacing[4],
                          },
                        ]}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
          </ScrollView>

          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [
              styles.cancelBar,
              {
                backgroundColor: palette.cancelBg,
                borderColor: palette.cancelBorder,
              },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.cancelText, { color: palette.cancelText }]}>{cancelLabel}</Text>
          </Pressable>
        </View>

        <PersonalStealthCurtain space={space} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlayRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing[3],
    maxHeight: '88%',
    overflow: 'hidden',
    paddingTop: spacing[2],
  },
  handle: {
    alignSelf: 'center',
    borderRadius: radius.pill,
    height: 3.5,
    width: 32,
  },
  header: {
    gap: 2,
    paddingHorizontal: spacing[1],
  },
  title: {
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  message: {
    fontFamily: typography.family.mono,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    lineHeight: 16,
  },
  listScroll: {
    flexShrink: 1,
  },
  groupedCard: {
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    minHeight: 48,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  iconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 22,
  },
  rowCopy: {
    flex: 1,
    gap: 1.5,
    minWidth: 0,
  },
  rowLabel: {
    fontFamily: typography.family.base,
    fontSize: 14.5,
    fontWeight: '500',
  },
  rowMeta: {
    fontFamily: typography.family.base,
    fontSize: 11.5,
    lineHeight: 15,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
  },
  cancelBar: {
    alignItems: 'center',
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 46,
  },
  cancelText: {
    fontFamily: typography.family.base,
    fontSize: 14,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.72,
  },
});
