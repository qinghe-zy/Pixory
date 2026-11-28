import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../database';
import { colors, layout, metrics, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import { InWindowModal as Modal } from './InWindowModal';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';

const actionSheetPatternImage = require('../../assets/black.png');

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
}

export function AppActionSheet({ visible, title, message, items, onClose, closeOnSelect = true, cancelLabel = '取消', space = 'normal' }: AppActionSheetProps) {
  const insets = useSafeAreaInsets();
  const selectedLockRef = useRef(false);
  const deferredTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    <Modal animationType="fade" onRequestClose={onClose} statusBarTranslucent transparent visible={visible}>
      <View style={styles.overlay}>
        <Pressable accessibilityLabel="关闭操作面板" accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View
          style={[
            styles.sheet,
            {
              paddingBottom: insets.bottom + spacing[3],
              paddingLeft: Math.max(layout.pagePaddingHorizontal, insets.left + spacing[3]),
              paddingRight: Math.max(layout.pagePaddingHorizontal, insets.right + spacing[3]),
            },
          ]}
        >
          <Image resizeMode="stretch" source={actionSheetPatternImage} style={styles.patternImage} />
          <View style={styles.handle} />
          <View style={styles.copy}>
            <Text numberOfLines={2} style={styles.title}>{title}</Text>
            {message ? <Text numberOfLines={3} style={styles.message}>{message}</Text> : null}
          </View>
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
            style={styles.listScroll}
          >
            {items.map((item) => (
              <Pressable
                accessibilityRole="button"
                disabled={item.disabled}
                key={item.key}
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
                    // Defer navigation so the Modal fade-out animation completes
                    // before a route change can unmount this component tree.
                    deferredTimerRef.current = setTimeout(() => {
                      deferredTimerRef.current = null;
                      item.onPress();
                    }, 250);
                  } else {
                    item.onPress();
                  }
                }}
                style={({ pressed }) => [
                  styles.row,
                  item.disabled ? styles.disabled : null,
                  pressed && !item.disabled ? styles.pressed : null,
                ]}
              >
                {item.icon ? (
                  <View style={[styles.iconWrap, item.danger ? styles.dangerIconWrap : null]}>
                    <Ionicons
                      color={item.danger ? colors.semantic.danger : '#1a1c1c'}
                      name={item.icon}
                      size={18}
                    />
                  </View>
                ) : null}
                <View style={styles.rowCopy}>
                  <Text numberOfLines={1} style={[styles.rowLabel, item.danger ? styles.dangerText : null]}>{item.label}</Text>
                  {item.meta ? <Text numberOfLines={1} style={styles.rowMeta}>{item.meta}</Text> : null}
                </View>
                <Ionicons
                  color={!closeOnSelect && item.selected ? '#1a1c1c' : colors.text.tertiary}
                  name={closeOnSelect ? 'chevron-forward' : item.selected ? 'checkmark-circle' : 'ellipse-outline'}
                  size={15}
                />
              </Pressable>
            ))}
          </ScrollView>
          <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
            <Text style={styles.cancelText}>{cancelLabel}</Text>
          </Pressable>
        </View>
        <PersonalStealthCurtain space={space} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    backgroundColor: 'rgba(22, 30, 40, 0.32)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    ...shadows.floating,
    backgroundColor: colors.background.page,
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    gap: rhythm.listCardGap,
    maxHeight: '88%',
    overflow: 'hidden',
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: spacing[2],
  },
  listScroll: {
    flexShrink: 1,
  },
  patternImage: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.24,
  },
  handle: {
    alignSelf: 'center',
    backgroundColor: colors.border.strong,
    borderRadius: radius.pill,
    height: 4,
    width: 38,
  },
  copy: {
    gap: rhythm.microGap,
    paddingTop: spacing[1],
  },
  title: {
    ...typography.textStyles.navTitle,
    color: colors.text.title,
  },
  message: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
  },
  list: {
    gap: rhythm.microGap,
  },
  row: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: rhythm.listCardGap,
    minHeight: 54,
    paddingHorizontal: spacing[3],
  },
  iconWrap: {
    alignItems: 'center',
    backgroundColor: '#f3f3f4',
    borderRadius: radius.sm,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  dangerIconWrap: {
    backgroundColor: colors.semantic.dangerBackground,
  },
  rowCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  rowLabel: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.title,
  },
  rowMeta: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  dangerText: {
    color: colors.semantic.danger,
  },
  cancel: {
    alignItems: 'center',
    minHeight: metrics.minTouchSize,
    justifyContent: 'center',
  },
  cancelText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.42,
  },
  pressed: {
    opacity: 0.78,
  },
});
