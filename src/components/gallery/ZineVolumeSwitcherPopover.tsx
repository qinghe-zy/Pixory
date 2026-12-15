import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useEffect } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import type { PixorySpace } from '../../database';
import { typography } from '../../design/tokens';
import type { ZineEditionMode, ZineVolumeSummary } from '../../utils/zineLayoutEngine';
import { InWindowModal } from '../InWindowModal';
import { SecureImage } from '../SecureImage';
import type { ZinePaperTheme } from './ZinePageRenderer';

export interface ZineVolumeSwitcherPopoverProps {
  visible: boolean;
  topOffset: number;
  volumes: ReadonlyArray<ZineVolumeSummary>;
  activeEditionMode: ZineEditionMode;
  activeVolumeIndex: number;
  space: PixorySpace;
  theme: ZinePaperTheme;
  onSelectVolume: (volumeIndex: number) => void;
  onSelectMixEdition: () => void;
  onClose: () => void;
}

const POPOVER_W = 248;

/**
 * Paper-matched minimalist volume catalog popover anchored beneath the Zine top bar.
 * Displays deterministic chronological volumes (`VOL.01`, `VOL.02`, ...) with cover thumb,
 * date span & spectrum dots, plus a dedicated "随机混编特辑" (MIX) action.
 */
export const ZineVolumeSwitcherPopover = memo(function ZineVolumeSwitcherPopover({
  visible,
  topOffset,
  volumes,
  activeEditionMode,
  activeVolumeIndex,
  space,
  theme,
  onSelectVolume,
  onSelectMixEdition,
  onClose,
}: ZineVolumeSwitcherPopoverProps) {
  const { width: screenWidth } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const animProgress = useSharedValue(0);

  useEffect(() => {
    if (!visible) {
      animProgress.value = 0;
      return;
    }
    animProgress.value = reducedMotion
      ? 1
      : withSpring(1, { damping: 20, stiffness: 280, mass: 0.8 });
  }, [animProgress, reducedMotion, visible]);

  const cardAnimStyle = useAnimatedStyle(() => ({
    opacity: animProgress.value,
    transform: [
      { translateY: (1 - animProgress.value) * -6 },
      { scale: 0.94 + animProgress.value * 0.06 },
    ],
  }));

  if (!visible) return null;

  const left = Math.max(
    12,
    Math.min(screenWidth - POPOVER_W - 12, Math.round((screenWidth - POPOVER_W) * 0.5)),
  );

  return (
    <InWindowModal animationType="none" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.root}>
        <Pressable
          accessibilityLabel="关闭分册目录"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />

        <Animated.View
          style={[
            styles.card,
            {
              backgroundColor: theme.bg,
              borderColor: theme.hairline,
              left,
              top: topOffset,
              width: POPOVER_W,
            },
            cardAnimStyle,
          ]}
        >
          <View style={[styles.headerRow, { borderBottomColor: theme.hairline }]}>
            <Text style={[styles.headerTitle, { color: theme.inkMuted }]}>
              MONOGRAPH VOLUMES · {volumes.length}
            </Text>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} style={styles.listScroll}>
            {volumes.map((vol) => {
              const selected =
                activeEditionMode === 'volume' && activeVolumeIndex === vol.volumeIndex;
              const coverUri =
                vol.coverImage.thumbnailFileUri || vol.coverImage.originalFileUri || '';
              return (
                <Pressable
                  accessibilityLabel={`${vol.label}，${vol.imageCount} 张，${vol.dateRangeLabel}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={vol.label}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    onSelectVolume(vol.volumeIndex);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.volumeRow,
                    {
                      borderBottomColor: theme.hairline,
                      backgroundColor: selected ? theme.cardBg : 'transparent',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <View
                    style={[
                      styles.thumbBox,
                      { borderColor: theme.hairline, backgroundColor: theme.cardBg },
                    ]}
                  >
                    {coverUri ? (
                      <SecureImage
                        contentFit="cover"
                        space={space}
                        style={StyleSheet.absoluteFill}
                        transition={0}
                        uri={coverUri}
                      />
                    ) : null}
                  </View>

                  <View style={styles.volumeMeta}>
                    <View style={styles.volumeTopLine}>
                      <Text style={[styles.volumeCode, { color: theme.inkPrimary }]}>
                        {vol.label}
                      </Text>
                      <Text style={[styles.volumeCount, { color: theme.inkMuted }]}>
                        {vol.imageCount}P
                      </Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[styles.volumeDate, { color: theme.inkSecondary }]}
                    >
                      {vol.dateRangeLabel}
                    </Text>
                    {vol.paletteHexes.length > 0 ? (
                      <View style={styles.dotRow}>
                        {vol.paletteHexes.slice(0, 4).map((hex, i) => (
                          <View
                            key={`${hex}-${i}`}
                            style={[styles.dot, { backgroundColor: hex }]}
                          />
                        ))}
                      </View>
                    ) : null}
                  </View>

                  {selected ? (
                    <Ionicons color={theme.inkPrimary} name="checkmark" size={14} />
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>

          <Pressable
            accessibilityLabel="切换至随机混编特辑"
            accessibilityRole="button"
            accessibilityState={{ selected: activeEditionMode === 'mix' }}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              onSelectMixEdition();
              onClose();
            }}
            style={({ pressed }) => [
              styles.mixFooterRow,
              {
                borderTopColor: theme.hairline,
                backgroundColor: activeEditionMode === 'mix' ? theme.cardBg : 'transparent',
              },
              pressed && styles.pressed,
            ]}
          >
            <Ionicons color={theme.inkPrimary} name="shuffle-outline" size={14} />
            <Text style={[styles.mixFooterText, { color: theme.inkPrimary }]}>
              随机混编特辑
            </Text>
            <Text style={[styles.mixBadge, { color: theme.inkMuted }]}>MIX</Text>
          </Pressable>
        </Animated.View>
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  card: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 10,
    overflow: 'hidden',
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 18,
  },
  headerRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  headerTitle: {
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 1.1,
  },
  listScroll: {
    maxHeight: 248,
  },
  volumeRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    minHeight: 54,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  thumbBox: {
    borderRadius: 2,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    overflow: 'hidden',
    width: 28,
  },
  volumeMeta: {
    flex: 1,
    gap: 2,
  },
  volumeTopLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  volumeCode: {
    fontFamily: typography.family.numeric,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.6,
  },
  volumeCount: {
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  volumeDate: {
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    letterSpacing: 0.3,
  },
  dotRow: {
    flexDirection: 'row',
    gap: 4,
    marginTop: 2,
  },
  dot: {
    borderRadius: 99,
    height: 4,
    width: 4,
  },
  mixFooterRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 7,
    height: 42,
    paddingHorizontal: 12,
  },
  mixFooterText: {
    flex: 1,
    fontFamily: typography.family.sansMedium,
    fontSize: 12,
    includeFontPadding: false,
  },
  mixBadge: {
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    includeFontPadding: false,
    letterSpacing: 1,
  },
  pressed: {
    opacity: 0.72,
  },
});
