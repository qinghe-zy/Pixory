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
  layout?: 'list' | 'grid';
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
  const isPortal = presentation === 'portal';
  const gridMenuWidth = Math.min(256, Math.max(224, viewport.width - spacing[4] * 2));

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
        gap: isGrid ? spacing[1.5] : undefined,
        horizontalMargin: isGrid ? spacing[3] : spacing[2],
        menuHeight: menuSize.height,
        menuWidth: isGrid ? gridMenuWidth : menuSize.width,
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
      menuSize.height,
      menuSize.width,
      viewport.height,
      viewport.width,
    ],
  );
  const actionListMaxHeight = Math.max(0, position.maxHeight - (timeLabel ? spacing[8] : 0));
  const gridRows = useMemo(
    () => (isGrid ? chunkGridActions(actions, GRID_COLUMNS) : []),
    [actions, isGrid],
  );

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
        isGlass ? glassMenuStyles.scrim : isGrid ? styles.gridOverlayScrim : styles.listOverlayScrim,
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
          {
            left: position.left,
            maxHeight: position.maxHeight,
            opacity: menuSize.height > 0 ? 1 : 0,
            top: position.top,
          },
        ]}
      >
        {isGlass ? <GlassMenuOverlay /> : null}
        {renderMenuBody()}
        {timeLabel ? (
          <View accessibilityRole="text" style={[styles.timeRow, isGlass ? glassMenuStyles.divider : styles.divider]}>
            <Text style={[styles.timeText, isGlass && styles.timeTextGlass]}>{timeLabel}</Text>
          </View>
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


