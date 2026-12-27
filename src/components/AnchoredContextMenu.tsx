import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../database';
import { colors, metrics, radius, spacing, typography } from '../design/tokens';
import {
  GlassMenuOverlay,
  type GallerySurfaceTone,
  glassMenuColors,
  glassMenuStyles,
} from './GlassPillSurface';
import { InWindowModal } from './InWindowModal';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';
import { RootOverlayPortal } from './RootOverlayPortal';
import { resolveContextMenuPosition } from './contextMenuPosition';

export type AnchoredContextMenuAction = {
  danger?: boolean;
  disabled?: boolean;
  icon?: ComponentProps<typeof Ionicons>['name'];
  renderIcon?: (props: { color: string; size: number }) => ReactNode;
  key: string;
  label: string;
  onPress: () => void;
  selected?: boolean;
};

export type AnchoredContextMenuProps = {
  actions: AnchoredContextMenuAction[];
  anchorX: number;
  anchorY: number;
  dismissAccessibilityLabel: string;
  layout?: 'list' | 'grid' | 'wechat';
  onClose: () => void;
  presentation?: 'modal' | 'portal';
  space?: PixorySpace;
  timeLabel?: string;
  tone?: GallerySurfaceTone;
  visible: boolean;
};

type MenuSize = {
  height: number;
  width: number;
};

const GRID_COLUMNS = 4;
const WECHAT_ARROW_SIZE = 7;
const WECHAT_COLORS = {
  surface: '#2C2C2E',
  border: 'rgba(255, 255, 255, 0.08)',
  icon: '#F5F5F7',
  label: 'rgba(255, 255, 255, 0.92)',
  danger: '#FF6B6B',
  selected: '#FBBF24',
  divider: 'rgba(255, 255, 255, 0.08)',
  time: 'rgba(255, 255, 255, 0.52)',
  pressed: 'rgba(255, 255, 255, 0.12)',
} as const;

function chunkGridActions(
  actions: AnchoredContextMenuAction[],
  columns: number,
): AnchoredContextMenuAction[][] {
  const rows: AnchoredContextMenuAction[][] = [];
  for (let index = 0; index < actions.length; index += columns) {
    rows.push(actions.slice(index, index + columns));
  }
  return rows;
}

export function AnchoredContextMenu({
  actions,
  anchorX,
  anchorY,
  dismissAccessibilityLabel,
  layout = 'list',
  onClose,
  presentation = 'portal',
  space = 'normal',
  timeLabel,
  tone = 'default',
  visible,
}: AnchoredContextMenuProps) {
  const isGlass = tone === 'glass';
  const insets = useSafeAreaInsets();
  const viewport = useWindowDimensions();
  const [menuSize, setMenuSize] = useState<MenuSize>({ height: 0, width: 0 });
  const deferredActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isGrid = layout === 'grid';
  const isWechat = layout === 'wechat';
  const isPortal = presentation === 'portal';
  const gridMenuWidth = Math.min(256, Math.max(224, viewport.width - spacing[4] * 2));
  const wechatColumns = useMemo(() => {
    if (!isWechat) return 0;
    const count = actions.length;
    if (count <= 5) return Math.max(1, count);
    return Math.min(6, Math.ceil(count / 2));
  }, [actions.length, isWechat]);
  const wechatMenuWidth = useMemo(() => {
    if (!isWechat) return 0;
    const maxAllowed = Math.max(240, viewport.width - spacing[3] * 2);
    const idealCellWidth = wechatColumns >= 6 ? 56 : 62;
    const idealWidth = wechatColumns * idealCellWidth + spacing[2] * 2;
    return Math.min(maxAllowed, Math.max(200, idealWidth));
  }, [isWechat, viewport.width, wechatColumns]);

  useEffect(() => {
    if (visible) {
      setMenuSize({ height: 0, width: 0 });
    }
  }, [anchorX, anchorY, layout, visible]);

  useEffect(() => {
    return () => {
      if (deferredActionTimerRef.current !== null) {
        clearTimeout(deferredActionTimerRef.current);
        deferredActionTimerRef.current = null;
      }
    };
  }, []);

  const position = useMemo(
    () =>
      resolveContextMenuPosition({
        anchorX,
        anchorY,
        bottomInset: insets.bottom,
        gap: isWechat ? spacing[2] : isGrid ? spacing[1.5] : undefined,
        horizontalMargin: isGrid || isWechat ? spacing[3] : spacing[2],
        menuHeight: menuSize.height,
        menuWidth: isWechat ? wechatMenuWidth : isGrid ? gridMenuWidth : menuSize.width,
        topInset: insets.top,
        viewportHeight: viewport.height,
        viewportWidth: viewport.width,
      }),
    [
      anchorX,
      anchorY,
      gridMenuWidth,
      insets.bottom,
      insets.top,
      isGrid,
      isWechat,
      menuSize.height,
      menuSize.width,
      viewport.height,
      viewport.width,
      wechatMenuWidth,
    ],
  );
  const actionListMaxHeight = Math.max(
    0,
    position.maxHeight - (!isWechat && timeLabel ? spacing[8] : 0),
  );
  const gridRows = useMemo(
    () =>
      isWechat
        ? chunkGridActions(actions, wechatColumns)
        : isGrid
          ? chunkGridActions(actions, GRID_COLUMNS)
          : [],
    [actions, isGrid, isWechat, wechatColumns],
  );
  const wechatArrowAbove = isWechat && position.top >= anchorY;
  const wechatArrowLeft = useMemo(() => {
    if (!isWechat || wechatMenuWidth <= 0) return 0;
    const rawLeft = anchorX - position.left - WECHAT_ARROW_SIZE;
    return Math.max(18, Math.min(wechatMenuWidth - 18 - WECHAT_ARROW_SIZE * 2, rawLeft));
  }, [anchorX, isWechat, position.left, wechatMenuWidth]);
  const wechatArrowOnRight = isWechat && wechatArrowLeft > wechatMenuWidth / 2;

  const handleActionPress = (action: AnchoredContextMenuAction) => {
    onClose();
    if (deferredActionTimerRef.current !== null) {
      clearTimeout(deferredActionTimerRef.current);
    }
    // Defer navigation slightly: Modal needs fade-out completion; portal closes in-window.
    const delayMs = isPortal ? 60 : 250;
    deferredActionTimerRef.current = setTimeout(() => {
      deferredActionTimerRef.current = null;
      action.onPress();
    }, delayMs);
  };

  const renderMenuBody = () => {
    if (isWechat) {
      const cellWidthPercent = `${100 / Math.max(1, wechatColumns)}%` as const;
      return (
        <View style={styles.wechatBody}>
          {gridRows.map((row, rowIndex) => (
            <View key={`wechat-row-${rowIndex}`} style={styles.wechatRow}>
              {row.map((action) => {
                const iconColor = action.danger
                  ? WECHAT_COLORS.danger
                  : action.selected
                    ? WECHAT_COLORS.selected
                    : WECHAT_COLORS.icon;
                return (
                  <Pressable
                    accessibilityLabel={action.label}
                    accessibilityRole="menuitem"
                    accessibilityState={{
                      disabled: Boolean(action.disabled),
                      selected: Boolean(action.selected),
                    }}
                    disabled={action.disabled}
                    key={action.key}
                    onPress={() => handleActionPress(action)}
                    style={({ pressed }) => [
                      styles.wechatItem,
                      { width: cellWidthPercent },
                      action.disabled && styles.disabled,
                      pressed && !action.disabled && styles.wechatItemPressed,
                    ]}
                  >
                    <View style={styles.wechatIconSlot}>
                      {action.renderIcon ? (
                        action.renderIcon({ color: iconColor, size: 19 })
                      ) : action.icon ? (
                        <Ionicons color={iconColor} name={action.icon} size={19} />
                      ) : null}
                    </View>
                    <Text
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                      numberOfLines={1}
                      style={[
                        styles.wechatLabel,
                        action.selected && styles.wechatLabelSelected,
                        action.danger && styles.wechatLabelDanger,
                      ]}
                    >
                      {action.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      );
    }

    if (isGrid) {
      return (
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          style={[styles.actionList, isGlass && styles.actionListGlass, { maxHeight: actionListMaxHeight }]}
        >
          {gridRows.map((row, rowIndex) => (
            <View key={`row-${rowIndex}`}>
              {rowIndex > 0 ? <View style={[styles.gridRowDivider, isGlass && styles.gridRowDividerGlass]} /> : null}
              <View style={styles.gridRow}>
                {row.map((action) => {
                  const iconColor = action.danger
                    ? isGlass
                      ? glassMenuColors.danger
                      : colors.semantic.danger
                    : action.selected
                      ? colors.text.gold
                      : isGlass
                        ? glassMenuColors.itemIcon
                        : colors.text.primary;
                  return (
                    <Pressable
                      accessibilityLabel={action.label}
                      accessibilityRole="menuitem"
                      accessibilityState={{
                        disabled: Boolean(action.disabled),
                        selected: Boolean(action.selected),
                      }}
                      disabled={action.disabled}
                      key={action.key}
                      onPress={() => handleActionPress(action)}
                      style={({ pressed }) => [
                        styles.gridItem,
                        action.disabled && styles.disabled,
                        pressed && !action.disabled && (isGlass ? glassMenuStyles.pressedRow : styles.gridItemPressed),
                      ]}
                    >
                      <View style={styles.gridIconSlot}>
                        {action.renderIcon ? (
                          action.renderIcon({ color: iconColor, size: metrics.iconSizeSm })
                        ) : action.icon ? (
                          <Ionicons color={iconColor} name={action.icon} size={metrics.iconSizeSm} />
                        ) : null}
                      </View>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.gridLabel,
                          isGlass && styles.gridLabelGlass,
                          action.selected && styles.gridLabelSelected,
                          action.danger && { color: isGlass ? glassMenuColors.danger : colors.semantic.danger },
                        ]}
                      >
                        {action.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}
        </ScrollView>
      );
    }

    return (
      <ScrollView
        showsVerticalScrollIndicator={false}
        style={[styles.actionList, isGlass && styles.actionListGlass, { maxHeight: Math.max(0, position.maxHeight - spacing[8]) }]}
      >
        {actions.map((action, index) => (
          <Pressable
            accessibilityLabel={action.label}
            accessibilityRole="menuitem"
            accessibilityState={{
              disabled: Boolean(action.disabled),
              selected: Boolean(action.selected),
            }}
            disabled={action.disabled}
            key={action.key}
            onPress={() => handleActionPress(action)}
            style={({ pressed }) => [
              styles.actionRow,
              index > 0 && (isGlass ? glassMenuStyles.divider : styles.divider),
              action.disabled && styles.disabled,
              pressed && !action.disabled && (isGlass ? glassMenuStyles.pressedRow : styles.pressed),
            ]}
          >
            {action.renderIcon ? (
              action.renderIcon({
                color: action.danger
                  ? isGlass
                    ? glassMenuColors.danger
                    : colors.semantic.danger
                  : action.selected
                    ? action.key === 'favorite'
                      ? '#F59E0B'
                      : isGlass
                        ? glassMenuColors.itemIconSelected
                        : colors.primary.active
                    : isGlass
                      ? glassMenuColors.itemIcon
                      : colors.text.secondary,
                size: metrics.iconSizeMd,
              })
            ) : action.icon ? (
              <Ionicons
                color={
                  action.danger
                    ? isGlass
                      ? glassMenuColors.danger
                      : colors.semantic.danger
                    : action.selected
                      ? isGlass
                        ? glassMenuColors.itemIconSelected
                        : colors.primary.active
                      : isGlass
                        ? glassMenuColors.itemIcon
                        : colors.text.primary
                }
                name={action.icon}
                size={metrics.iconSizeMd}
              />
            ) : null}
            <Text
              style={[
                styles.actionLabel,
                isGlass && styles.actionLabelGlass,
                action.selected && (isGlass ? styles.selectedActionLabelGlass : styles.selectedActionLabel),
                action.danger && { color: isGlass ? glassMenuColors.danger : colors.semantic.danger },
              ]}
            >
              {action.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    );
  };

  const overlayContent = (
    <View
      style={[
        styles.overlay,
        isWechat
          ? styles.wechatOverlayScrim
          : isGlass
            ? glassMenuStyles.scrim
            : isGrid
              ? styles.gridOverlayScrim
              : styles.listOverlayScrim,
      ]}
    >
      <Pressable
        accessibilityLabel={dismissAccessibilityLabel}
        accessibilityRole="button"
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <View
        accessibilityRole="menu"
        collapsable={false}
        onLayout={(event) => {
          const { height, width } = event.nativeEvent.layout;
          if (height !== menuSize.height || width !== menuSize.width) {
            setMenuSize({ height, width });
          }
        }}
        style={[
          styles.menu,
          isGlass && glassMenuStyles.menu,
          isGrid && [styles.gridMenu, isGlass && styles.gridMenuGlass, { width: gridMenuWidth }],
          isWechat && [styles.wechatMenu, { width: wechatMenuWidth }],
          {
            left: position.left,
            maxHeight: position.maxHeight,
            opacity: menuSize.height > 0 ? 1 : 0,
            top: position.top,
          },
        ]}
      >
        {isWechat && wechatArrowAbove ? (
          <>
            <View
              pointerEvents="none"
              style={[styles.wechatArrowTop, { left: wechatArrowLeft }]}
            />
            {timeLabel ? (
              <Text
                allowFontScaling={false}
                maxFontSizeMultiplier={1}
                numberOfLines={1}
                pointerEvents="none"
                style={[
                  styles.wechatTimeBesideArrow,
                  styles.wechatTimeBesideArrowTop,
                  wechatArrowOnRight
                    ? { right: wechatMenuWidth - wechatArrowLeft + 6, textAlign: 'right' }
                    : { left: wechatArrowLeft + WECHAT_ARROW_SIZE * 2 + 6, textAlign: 'left' },
                ]}
              >
                {timeLabel}
              </Text>
            ) : null}
          </>
        ) : null}
        {isGlass ? <GlassMenuOverlay /> : null}
        {renderMenuBody()}
        {!isWechat && timeLabel ? (
          <View
            accessibilityRole="text"
            style={[
              styles.timeRow,
              isGlass ? glassMenuStyles.divider : styles.divider,
            ]}
          >
            <Text
              style={[
                styles.timeText,
                isGlass && styles.timeTextGlass,
              ]}
            >
              {timeLabel}
            </Text>
          </View>
        ) : null}
        {isWechat && !wechatArrowAbove ? (
          <>
            <View
              pointerEvents="none"
              style={[styles.wechatArrowBottom, { left: wechatArrowLeft }]}
            />
            {timeLabel ? (
              <Text
                allowFontScaling={false}
                maxFontSizeMultiplier={1}
                numberOfLines={1}
                pointerEvents="none"
                style={[
                  styles.wechatTimeBesideArrow,
                  styles.wechatTimeBesideArrowBottom,
                  wechatArrowOnRight
                    ? { right: wechatMenuWidth - wechatArrowLeft + 6, textAlign: 'right' }
                    : { left: wechatArrowLeft + WECHAT_ARROW_SIZE * 2 + 6, textAlign: 'left' },
                ]}
              >
                {timeLabel}
              </Text>
            ) : null}
          </>
        ) : null}
      </View>
      <PersonalStealthCurtain space={space} />
    </View>
  );

  if (isPortal) {
    return (
      <RootOverlayPortal
        interceptBackPress
        onRequestClose={onClose}
        order={50}
        visible={visible}
      >
        {visible ? overlayContent : null}
      </RootOverlayPortal>
    );
  }

  return (
    <InWindowModal
      animationType="none"
      navigationBarTranslucent
      onRequestClose={onClose}
      overlayOrder={50}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      {overlayContent}
    </InWindowModal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
  },
  listOverlayScrim: {
    // Gentle scrim isolates the floating menu card from light cards beneath without needing harsh Android elevation halos.
    backgroundColor: 'rgba(26, 28, 28, 0.08)',
  },
  gridOverlayScrim: {
    // Softer than colors.overlay.scrim so underlying IP cards stay clear while elevating the menu.
    backgroundColor: 'rgba(26, 28, 28, 0.10)',
  },
  wechatOverlayScrim: {
    backgroundColor: 'transparent',
  },
  menu: {
    backgroundColor: colors.background.surface,
    borderColor: 'rgba(15, 17, 21, 0.08)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    // Keep Android elevation 0 so HWUI never draws a blurry dark outer rim around floating white menus.
    elevation: 0,
    // Context menus need a compact readable column; no shared dimension token models this width.
    minWidth: 190,
    overflow: 'hidden',
    position: 'absolute',
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#0F1115',
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.1,
          shadowRadius: 14,
        }
      : null),
  },
  gridMenu: {
    borderColor: colors.border.default,
    elevation: 0,
    minWidth: 0,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  gridMenuGlass: {
    borderColor: glassMenuColors.border,
  },
  gridRow: {
    flexDirection: 'row',
  },
  gridRowDivider: {
    backgroundColor: colors.border.subtle,
    height: StyleSheet.hairlineWidth,
    marginHorizontal: spacing[2],
  },
  gridRowDividerGlass: {
    backgroundColor: glassMenuColors.divider,
  },
  gridItem: {
    alignItems: 'center',
    borderRadius: radius.sm,
    gap: spacing[1],
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[1],
    paddingVertical: spacing[1.5],
    width: '25%',
  },
  gridItemPressed: {
    backgroundColor: colors.background.soft,
  },
  gridIconSlot: {
    alignItems: 'center',
    height: 20,
    justifyContent: 'center',
    width: 20,
  },
  gridLabel: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '500',
    lineHeight: 14,
    textAlign: 'center',
  },
  gridLabelGlass: {
    color: glassMenuColors.itemText,
  },
  gridLabelSelected: {
    color: colors.text.gold,
    fontWeight: '600',
  },
  wechatMenu: {
    backgroundColor: WECHAT_COLORS.surface,
    borderColor: WECHAT_COLORS.border,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
    minWidth: 0,
    overflow: 'visible',
    paddingHorizontal: spacing[2],
    paddingTop: spacing[2],
    paddingBottom: spacing[2],
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: 0.24,
          shadowRadius: 16,
        }
      : null),
  },
  wechatBody: {
    gap: spacing[1],
  },
  wechatRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  wechatItem: {
    alignItems: 'center',
    borderRadius: radius.sm,
    gap: 5,
    justifyContent: 'center',
    minHeight: 54,
    paddingHorizontal: 3,
    paddingVertical: spacing[1.5],
  },
  wechatItemPressed: {
    backgroundColor: WECHAT_COLORS.pressed,
  },
  wechatIconSlot: {
    alignItems: 'center',
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  wechatLabel: {
    color: WECHAT_COLORS.label,
    fontFamily: typography.family.base,
    fontSize: 11,
    fontWeight: '400',
    lineHeight: 14,
    textAlign: 'center',
  },
  wechatLabelSelected: {
    color: WECHAT_COLORS.selected,
    fontWeight: '500',
  },
  wechatLabelDanger: {
    color: WECHAT_COLORS.danger,
  },
  wechatTimeBesideArrow: {
    color: 'rgba(28, 28, 30, 0.58)',
    fontFamily: typography.family.base,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
    includeFontPadding: false,
    lineHeight: 12,
    position: 'absolute',
    // Invisible on white canvas; keeps text crisp if it happens to cross dark body copy.
    textShadowColor: 'rgba(255, 255, 255, 0.92)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 2,
  },
  wechatTimeBesideArrowTop: {
    top: -12,
  },
  wechatTimeBesideArrowBottom: {
    bottom: -12,
  },
  wechatArrowTop: {
    borderBottomColor: WECHAT_COLORS.surface,
    borderBottomWidth: WECHAT_ARROW_SIZE,
    borderLeftColor: 'transparent',
    borderLeftWidth: WECHAT_ARROW_SIZE,
    borderRightColor: 'transparent',
    borderRightWidth: WECHAT_ARROW_SIZE,
    height: 0,
    position: 'absolute',
    top: -WECHAT_ARROW_SIZE + 1,
    width: 0,
  },
  wechatArrowBottom: {
    borderLeftColor: 'transparent',
    borderLeftWidth: WECHAT_ARROW_SIZE,
    borderRightColor: 'transparent',
    borderRightWidth: WECHAT_ARROW_SIZE,
    borderTopColor: WECHAT_COLORS.surface,
    borderTopWidth: WECHAT_ARROW_SIZE,
    bottom: -WECHAT_ARROW_SIZE + 1,
    height: 0,
    position: 'absolute',
    width: 0,
  },
  actionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[4],
  },
  actionList: {
    backgroundColor: colors.background.surface,
    flexShrink: 1,
  },
  actionListGlass: {
    backgroundColor: 'transparent',
  },
  actionLabel: {
    ...typography.textStyles.body,
    color: colors.text.primary,
    flex: 1,
  },
  actionLabelGlass: {
    color: glassMenuColors.itemText,
  },
  selectedActionLabel: {
    color: colors.primary.active,
  },
  selectedActionLabelGlass: {
    color: glassMenuColors.itemTextActive,
    fontWeight: '600',
  },
  divider: {
    borderTopColor: colors.border.subtle,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  timeRow: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    minHeight: spacing[8],
    paddingHorizontal: spacing[4],
  },
  timeText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
  },
  timeTextGlass: {
    color: glassMenuColors.sectionTitle,
  },
  disabled: {
    opacity: 0.34,
  },
  pressed: {
    backgroundColor: colors.background.soft,
  },
});


