import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useEffect, useMemo } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient as SvgLinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

import { colors, spacing, typography } from '../../design/tokens';
import {
  resolveExhibitionHubItems,
  type ExhibitionHubGlyphType,
  type ExhibitionHubModeId,
} from '../../utils/exhibitionHubRegistry';
import { InWindowModal } from '../InWindowModal';

export interface ExhibitionHubSheetProps {
  visible: boolean;
  ipName?: string;
  staticImageCount: number;
  lastUsedMode: ExhibitionHubModeId | null;
  onSelectMode: (mode: ExhibitionHubModeId) => void;
  onClose: () => void;
}

const HubBlueprintGlyph = memo(function HubBlueprintGlyph({
  type,
  dimmed,
}: {
  type: ExhibitionHubGlyphType;
  dimmed: boolean;
}) {
  const stroke = dimmed ? 'rgba(244,244,242,0.22)' : 'rgba(244,244,242,0.72)';
  const strokeSoft = dimmed ? 'rgba(244,244,242,0.12)' : 'rgba(244,244,242,0.26)';
  const fillSoft = dimmed ? 'rgba(244,244,242,0.04)' : 'rgba(244,244,242,0.10)';

  return (
    <Svg height={44} viewBox="0 0 92 44" width={92}>
      {type === 'spotlight' ? (
        <>
          <Defs>
            <SvgLinearGradient id="hubBeam" x1="0.5" x2="0.5" y1="0" y2="1">
              <Stop offset="0" stopColor="#FDE6B8" stopOpacity={dimmed ? '0.12' : '0.36'} />
              <Stop offset="0.68" stopColor="#FDE6B8" stopOpacity={dimmed ? '0.03' : '0.09'} />
              <Stop offset="1" stopColor="#FDE6B8" stopOpacity="0" />
            </SvgLinearGradient>
          </Defs>
          <Path d="M40 2 L52 2 L76 42 L16 42 Z" fill="url(#hubBeam)" />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.4} x1={42} x2={50} y1={3} y2={3} />
          <Rect fill={fillSoft} height={22} rx={1.5} stroke={stroke} strokeWidth={1} width={18} x={37} y={13} />
          <Rect fill="none" height={16} rx={1} stroke={strokeSoft} strokeWidth={0.8} width={12} x={14} y={16} />
          <Rect fill="none" height={16} rx={1} stroke={strokeSoft} strokeWidth={0.8} width={12} x={66} y={16} />
        </>
      ) : null}

      {type === 'komorebi-clock' ? (
        <>
          <Rect fill={fillSoft} height={34} rx={3} stroke={stroke} strokeWidth={1} width={60} x={16} y={5} />
          <Rect fill="none" height={22} rx={1} stroke={strokeSoft} strokeWidth={0.85} width={22} x={22} y={11} />
          <Line stroke="#F5D89B" strokeOpacity={dimmed ? 0.16 : 0.45} strokeWidth={2.2} x1={19} x2={34} y1={14} y2={31} />
          <Line stroke="#F5D89B" strokeOpacity={dimmed ? 0.12 : 0.34} strokeWidth={2.2} x1={27} x2={42} y1={9} y2={26} />
          <Line stroke={strokeSoft} strokeWidth={0.7} x1={50} x2={50} y1={10} y2={34} />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.6} x1={55} x2={69} y1={18} y2={18} />
          <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={1.1} x1={55} x2={66} y1={24} y2={24} />
          <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={1} x1={55} x2={62} y1={29} y2={29} />
        </>
      ) : null}

      {type === 'acrylic-foil' ? (
        <>
          <Rect fill="none" height={30} rx={4} stroke={strokeSoft} strokeWidth={0.9} width={26} x={37} y={9} />
          <Rect fill={fillSoft} height={30} rx={4} stroke={stroke} strokeWidth={1.1} width={26} x={32} y={5} />
          <Rect fill="none" height={19} rx={1.5} stroke={strokeSoft} strokeWidth={0.85} width={16} x={37} y={9} />
          <Line stroke="#F3D8A0" strokeLinecap="round" strokeOpacity={dimmed ? 0.2 : 0.72} strokeWidth={1.2} x1={38} x2={52} y1={31.5} y2={31.5} />
          <Line stroke="#FFFFFF" strokeLinecap="round" strokeOpacity={dimmed ? 0.12 : 0.48} strokeWidth={1.2} x1={35} x2={45} y1={8} y2={18} />
        </>
      ) : null}

      {type === 'scatter-deck' ? (
        <>
          <Rect
            fill={fillSoft}
            height={22}
            rx={1.5}
            stroke={strokeSoft}
            strokeWidth={0.9}
            transform="rotate(-11 26 23)"
            width={18}
            x={17}
            y={12}
          />
          <Rect
            fill={fillSoft}
            height={22}
            rx={1.5}
            stroke={strokeSoft}
            strokeWidth={0.9}
            transform="rotate(9 64 23)"
            width={18}
            x={55}
            y={12}
          />
          <Rect
            fill="rgba(244,244,242,0.16)"
            height={24}
            rx={1.5}
            stroke={stroke}
            strokeWidth={1.1}
            transform="rotate(-2 46 22)"
            width={20}
            x={36}
            y={10}
          />
          <Rect fill="none" height={14} rx={0.8} stroke={strokeSoft} strokeWidth={0.8} width={14} x={39} y={13} />
        </>
      ) : null}

      {type === 'diptych-spread' ? (
        <>
          <Rect fill={fillSoft} height={28} rx={2} stroke={stroke} strokeWidth={1} width={26} x={19} y={8} />
          <Rect fill={fillSoft} height={28} rx={2} stroke={stroke} strokeWidth={1} width={26} x={47} y={8} />
          <Line stroke={strokeSoft} strokeDasharray="2 2" strokeWidth={0.85} x1={46} x2={46} y1={6} y2={38} />
        </>
      ) : null}

      {type === 'contact-film' ? (
        <>
          <Rect fill="none" height={32} rx={2} stroke={stroke} strokeWidth={1} width={60} x={16} y={6} />
          {[22, 32, 42, 52, 62, 70].map((cx) => (
            <Circle cx={cx} cy={9.5} fill={strokeSoft} key={`t-${cx}`} r={1.2} />
          ))}
          {[22, 32, 42, 52, 62, 70].map((cx) => (
            <Circle cx={cx} cy={34.5} fill={strokeSoft} key={`b-${cx}`} r={1.2} />
          ))}
          <Rect fill={fillSoft} height={15} rx={1} stroke={strokeSoft} strokeWidth={0.85} width={14} x={21} y={14.5} />
          <Rect fill={fillSoft} height={15} rx={1} stroke={stroke} strokeWidth={0.95} width={14} x={39} y={14.5} />
          <Rect fill={fillSoft} height={15} rx={1} stroke={strokeSoft} strokeWidth={0.85} width={14} x={57} y={14.5} />
        </>
      ) : null}
    </Svg>
  );
});

/**
 * Unified darkroom Exhibition Hub sheet ("策展展厅").
 * Presents all 6 gallery/tactile/optical experiences in a single calm 2x3 blueprint grid
 * with adaptive ScrollView clamping for compact screens and large system font scales.
 */
export const ExhibitionHubSheet = memo(function ExhibitionHubSheet({
  visible,
  ipName,
  staticImageCount,
  lastUsedMode,
  onSelectMode,
  onClose,
}: ExhibitionHubSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  const progress = useSharedValue(0);

  useEffect(() => {
    if (!visible) {
      progress.value = 0;
      return;
    }
    if (reducedMotion) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: 185,
      easing: Easing.out(Easing.cubic),
    });
  }, [progress, reducedMotion, visible]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    opacity: 0.45 + progress.value * 0.55,
    transform: [{ translateY: (1 - progress.value) * 32 }],
  }));

  const items = useMemo(
    () => resolveExhibitionHubItems(staticImageCount, lastUsedMode),
    [lastUsedMode, staticImageCount],
  );

  const maxSheetHeight = Math.max(320, screenHeight - insets.top - 48);

  return (
    <InWindowModal
      animationType="none"
      onRequestClose={onClose}
      overlayOrder={36}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable
            accessibilityLabel="关闭策展展厅"
            accessibilityRole="button"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheet,
            {
              maxHeight: maxSheetHeight,
              paddingBottom: Math.max(insets.bottom + spacing[3], spacing[5]),
            },
            sheetStyle,
          ]}
        >
          {/* Compact grab handle & quiet header */}
          <View style={styles.handleWrap}>
            <View style={styles.handleBar} />
          </View>

          <View style={styles.headerRow}>
            <View style={styles.headerTitleGroup}>
              <Text numberOfLines={1} style={styles.headerTitle}>
                策展展厅
              </Text>
              {ipName ? (
                <Text numberOfLines={1} style={styles.headerSub}>
                  {`${ipName} · ${staticImageCount} 幅静图`}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityLabel="关闭策展展厅"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <Ionicons color="rgba(244,244,242,0.72)" name="close" size={18} />
            </Pressable>
          </View>

          {/* Explicit 2-column rows (flex:1) so narrow 320-360dp Android screens never collapse into 1 column */}
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.gridWrap}
            showsVerticalScrollIndicator={false}
          >
            {[0, 2, 4].map((rowStart) => (
              <View key={`hub-row-${rowStart}`} style={styles.gridRow}>
                {items.slice(rowStart, rowStart + 2).map((item) => {
                  const dimmed = !item.available;
                  return (
                    <Pressable
                      accessibilityLabel={`${item.title}：${item.subtitle}`}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: dimmed }}
                      disabled={dimmed}
                      key={item.id}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        onSelectMode(item.id);
                      }}
                      style={({ pressed }) => [
                        styles.card,
                        item.isLastUsed && styles.cardLastUsed,
                        dimmed && styles.cardDisabled,
                        pressed && !dimmed && styles.cardPressed,
                      ]}
                    >
                      {item.isLastUsed ? (
                        <View style={styles.lastUsedBadge}>
                          <Text style={styles.lastUsedBadgeText}>上次</Text>
                        </View>
                      ) : null}

                      <View style={styles.glyphBox}>
                        <HubBlueprintGlyph dimmed={dimmed} type={item.glyphType} />
                      </View>

                      <Text numberOfLines={1} style={[styles.cardTitle, dimmed && styles.textDimmed]}>
                        {item.title}
                      </Text>
                      <Text numberOfLines={1} style={[styles.cardSubtitle, dimmed && styles.textDimmed]}>
                        {item.disabledReason ?? item.subtitle}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>
        </Animated.View>
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(6, 7, 10, 0.56)',
  },
  sheet: {
    backgroundColor: 'rgba(20, 20, 23, 0.97)',
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  handleWrap: {
    alignItems: 'center',
    paddingBottom: 4,
    paddingTop: 10,
  },
  handleBar: {
    backgroundColor: 'rgba(255, 255, 255, 0.26)',
    borderRadius: 2,
    height: 3.5,
    width: 34,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[3],
    paddingHorizontal: spacing[4],
    paddingTop: 4,
  },
  headerTitleGroup: {
    alignItems: 'baseline',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    paddingRight: spacing[2],
  },
  headerTitle: {
    ...typography.createControlLabelStyle(15),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    letterSpacing: 0.4,
  },
  headerSub: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(244, 244, 242, 0.44)',
    flexShrink: 1,
  },
  closeBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 14,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  gridWrap: {
    gap: 10,
    paddingBottom: spacing[1],
    paddingHorizontal: spacing[4],
  },
  gridRow: {
    flexDirection: 'row',
    gap: 10,
  },
  card: {
    backgroundColor: 'rgba(255, 255, 255, 0.045)',
    borderColor: 'rgba(255, 255, 255, 0.09)',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    paddingBottom: 12,
    paddingHorizontal: 12,
    paddingTop: 12,
    position: 'relative',
  },
  cardLastUsed: {
    backgroundColor: 'rgba(245, 224, 182, 0.085)',
    borderColor: 'rgba(245, 224, 182, 0.34)',
  },
  cardDisabled: {
    opacity: 0.46,
  },
  cardPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    transform: [{ scale: 0.985 }],
  },
  lastUsedBadge: {
    backgroundColor: 'rgba(245, 224, 182, 0.18)',
    borderColor: 'rgba(245, 224, 182, 0.38)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 2,
    position: 'absolute',
    right: 8,
    top: 8,
    zIndex: 2,
  },
  lastUsedBadgeText: {
    ...typography.createControlLabelStyle(10),
    color: '#F5DFB0',
    fontFamily: typography.family.sansMedium,
  },
  glyphBox: {
    alignItems: 'center',
    height: 46,
    justifyContent: 'center',
    marginBottom: 8,
  },
  cardTitle: {
    ...typography.createControlLabelStyle(13.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    marginBottom: 3,
  },
  cardSubtitle: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 244, 242, 0.50)',
  },
  textDimmed: {
    color: 'rgba(244, 244, 242, 0.34)',
  },
  pressed: {
    opacity: 0.65,
  },
});
