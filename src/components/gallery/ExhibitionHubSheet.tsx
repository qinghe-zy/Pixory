import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect, useMemo } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureDetector, ScrollView } from 'react-native-gesture-handler';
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
  Rect,
  Stop,
} from 'react-native-svg';

import { colors, radius, spacing, typography } from '../../design/tokens';
import { useTwoStageSheet } from '../../hooks/useTwoStageSheet';
import {
  GLOBAL_EXHIBITION_FILTERS,
  resolveExhibitionHubItems,
  resolveGlobalExhibitionSections,
  resolveIpConstellationHubItem,
  type ExhibitionHubGlyphType,
  type ExhibitionHubModeId,
  type ExhibitionHubScope,
  type GlobalExhibitionPoolFilter,
  type ResolvedExhibitionHubItem,
} from '../../utils/exhibitionHubRegistry';
import { InWindowModal } from '../InWindowModal';

export interface ExhibitionHubSheetProps {
  visible: boolean;
  scope?: ExhibitionHubScope;
  ipName?: string;
  staticImageCount: number;
  lastUsedMode: ExhibitionHubModeId | null;
  /** Real extracted 5-color pigment palette for single-IP 60dp breathing spectrum strip */
  paletteHexes?: readonly string[];
  /** Optional global pool curation filter (global scope only) */
  globalFilter?: GlobalExhibitionPoolFilter;
  onChangeGlobalFilter?: (filter: GlobalExhibitionPoolFilter) => void;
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
              <Stop offset="0" stopColor="#EAE4D8" stopOpacity={dimmed ? '0.10' : '0.28'} />
              <Stop offset="0.72" stopColor="#EAE4D8" stopOpacity={dimmed ? '0.02' : '0.07'} />
              <Stop offset="1" stopColor="#EAE4D8" stopOpacity="0" />
            </SvgLinearGradient>
          </Defs>
          <Rect fill="url(#hubBeam)" height={30} rx={3} width={44} x={24} y={7} />
          <Rect fill={fillSoft} height={22} rx={1.5} stroke={stroke} strokeWidth={1} width={18} x={37} y={11} />
          <Rect fill="none" height={16} rx={1} stroke={strokeSoft} strokeWidth={0.8} width={12} x={14} y={14} />
          <Rect fill="none" height={16} rx={1} stroke={strokeSoft} strokeWidth={0.8} width={12} x={66} y={14} />
        </>
      ) : null}

      {type === 'komorebi-clock' ? (
        <>
          <Rect fill={fillSoft} height={34} rx={3} stroke={stroke} strokeWidth={1} width={60} x={16} y={5} />
          <Rect fill="none" height={22} rx={1} stroke={strokeSoft} strokeWidth={0.85} width={22} x={22} y={11} />
          <Line stroke="#EFE2C6" strokeOpacity={dimmed ? 0.14 : 0.40} strokeWidth={2} x1={19} x2={34} y1={14} y2={31} />
          <Line stroke="#EFE2C6" strokeOpacity={dimmed ? 0.10 : 0.30} strokeWidth={2} x1={27} x2={42} y1={9} y2={26} />
          <Line stroke={strokeSoft} strokeWidth={0.7} x1={50} x2={50} y1={10} y2={34} />
          <Line stroke={stroke} strokeLinecap="round" strokeWidth={1.6} x1={55} x2={69} y1={18} y2={18} />
          <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={1.1} x1={55} x2={66} y1={24} y2={24} />
          <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={1} x1={55} x2={62} y1={29} y2={29} />
        </>
      ) : null}

      {type === 'scatter-deck' ? (
        <>
          <Rect fill={fillSoft} height={22} rx={1.5} stroke={strokeSoft} strokeWidth={0.9} transform="rotate(-11 26 23)" width={18} x={17} y={12} />
          <Rect fill={fillSoft} height={22} rx={1.5} stroke={strokeSoft} strokeWidth={0.9} transform="rotate(9 64 23)" width={18} x={55} y={12} />
          <Rect fill="rgba(244,244,242,0.16)" height={24} rx={1.5} stroke={stroke} strokeWidth={1.1} transform="rotate(-2 46 22)" width={20} x={36} y={10} />
          <Rect fill="none" height={14} rx={0.8} stroke={strokeSoft} strokeWidth={0.8} width={14} x={39} y={13} />
        </>
      ) : null}

      {type === 'constellation-map' ? (
        <>
          <Circle cx={46} cy={22} fill="none" r={16} stroke={strokeSoft} strokeDasharray="2 2.5" strokeWidth={0.85} />
          <Circle cx={46} cy={22} fill="none" r={8.5} stroke={strokeSoft} strokeWidth={0.75} />
          <Line stroke={strokeSoft} strokeWidth={0.75} x1={34} x2={46} y1={16} y2={22} />
          <Line stroke={strokeSoft} strokeWidth={0.75} x1={46} x2={58} y1={22} y2={14} />
          <Line stroke={strokeSoft} strokeWidth={0.75} x1={46} x2={53} y1={22} y2={32} />
          <Circle cx={46} cy={22} fill={stroke} r={2.2} />
          <Circle cx={34} cy={16} fill="#E5CF9E" fillOpacity={dimmed ? 0.25 : 0.8} r={1.8} />
          <Circle cx={58} cy={14} fill={stroke} r={1.6} />
          <Circle cx={53} cy={32} fill={stroke} r={1.5} />
          <Circle cx={33} cy={29} fill={strokeSoft} r={1.3} />
        </>
      ) : null}

      {type === 'monograph-folio' ? (
        <>
          <Rect fill={fillSoft} height={30} rx={2} stroke={stroke} strokeWidth={1} width={22} x={24} y={7} />
          <Rect fill={fillSoft} height={30} rx={2} stroke={stroke} strokeWidth={1} width={22} x={46} y={7} />
          <Rect fill="none" height={15} rx={0.8} stroke={strokeSoft} strokeWidth={0.85} width={14} x={28} y={11} />
          <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={1.1} x1={50} x2={64} y1={14} y2={14} />
          <Line stroke={strokeSoft} strokeLinecap="round" strokeWidth={0.9} x1={50} x2={61} y1={19} y2={19} />
          <Rect fill="none" height={8} rx={0.8} stroke={strokeSoft} strokeWidth={0.8} width={14} x={50} y={24} />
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

      {type === 'chromatic-harp' ? (
        <>
          {[18, 22, 26, 30, 34, 38, 42, 46, 50, 54, 58, 62, 66, 70, 74].map((x, idx) => {
            const dist = Math.abs(idx - 7);
            const h = Math.max(12, 28 - dist * 2.1);
            const y = 22 - h * 0.5 - (dist < 3 ? 2 : 0);
            const active = dist <= 1;
            return (
              <Rect
                fill={active ? '#E5CF9E' : stroke}
                fillOpacity={dimmed ? 0.2 : active ? 0.85 : 0.35 + (idx % 3) * 0.14}
                height={h}
                key={`h-${x}`}
                rx={0.6}
                width={2.2}
                x={x - 1.1}
                y={y}
              />
            );
          })}
        </>
      ) : null}

      {type === 'photomosaic-grid' ? (
        <>
          <Rect fill="none" height={32} rx={2} stroke={stroke} strokeWidth={1} width={44} x={24} y={6} />
          {[0, 1, 2, 3, 4].flatMap((c) =>
            [0, 1, 2, 3].map((r) => (
              <Rect
                fill={c === 2 && r === 1 ? '#E5CF9E' : stroke}
                fillOpacity={dimmed ? 0.12 : 0.14 + ((c * 3 + r * 5) % 6) * 0.08}
                height={5.6}
                key={`m-${c}-${r}`}
                rx={0.5}
                stroke={strokeSoft}
                strokeWidth={0.4}
                width={6.8}
                x={27 + c * 8}
                y={9 + r * 7}
              />
            )),
          )}
        </>
      ) : null}
    </Svg>
  );
});

const HubCard = memo(function HubCard({
  item,
  layout = 'grid',
  onSelectMode,
}: {
  item: ResolvedExhibitionHubItem;
  layout?: 'grid' | 'wide';
  onSelectMode: (mode: ExhibitionHubModeId) => void;
}) {
  const dimmed = !item.available;
  const isWide = layout === 'wide';
  return (
    <Pressable
      accessibilityLabel={`${item.title}：${item.subtitle}`}
      accessibilityRole="button"
      accessibilityState={{ disabled: dimmed }}
      disabled={dimmed}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => undefined);
        onSelectMode(item.id);
      }}
      style={({ pressed }) => [
        isWide ? styles.wideCard : styles.card,
        item.isLastUsed && styles.cardLastUsed,
        dimmed && styles.cardDisabled,
        pressed && !dimmed && styles.cardPressed,
      ]}
    >
      {item.isLastUsed ? (
        <View style={styles.lastUsedBadge}>
          <Text style={styles.lastUsedBadgeText}>上次</Text>
        </View>
      ) : item.isNew ? (
        <View style={styles.newBadge}>
          <Text style={styles.newBadgeText}>NEW</Text>
        </View>
      ) : null}

      <View style={isWide ? styles.glyphBoxWide : styles.glyphBox}>
        <HubBlueprintGlyph dimmed={dimmed} type={item.glyphType} />
      </View>

      {isWide ? (
        <View style={styles.wideCopyCol}>
          <Text numberOfLines={1} style={[styles.cardTitle, dimmed && styles.textDimmed]}>
            {item.title}
          </Text>
          <Text numberOfLines={1} style={[styles.cardSubtitle, dimmed && styles.textDimmed]}>
            {item.disabledReason ?? item.subtitle}
          </Text>
        </View>
      ) : (
        <>
          <Text numberOfLines={1} style={[styles.cardTitle, dimmed && styles.textDimmed]}>
            {item.title}
          </Text>
          <Text numberOfLines={1} style={[styles.cardSubtitle, dimmed && styles.textDimmed]}>
            {item.disabledReason ?? item.subtitle}
          </Text>
        </>
      )}
    </Pressable>
  );
});

const BalancedHubGrid = memo(function BalancedHubGrid({
  items,
  keyPrefix,
  onSelectMode,
}: {
  items: readonly ResolvedExhibitionHubItem[];
  keyPrefix: string;
  onSelectMode: (mode: ExhibitionHubModeId) => void;
}) {
  const hasOddLead = items.length % 2 === 1;
  const leadItem = hasOddLead ? items[0] : null;
  const pairedItems = hasOddLead ? items.slice(1) : items;
  const rowStarts: number[] = [];
  for (let i = 0; i < pairedItems.length; i += 2) {
    rowStarts.push(i);
  }
  return (
    <>
      {leadItem ? (
        <HubCard item={leadItem} key={`${keyPrefix}-lead-${leadItem.id}`} layout="wide" onSelectMode={onSelectMode} />
      ) : null}
      {rowStarts.map((rowStart) => (
        <View key={`${keyPrefix}-row-${rowStart}`} style={styles.gridRow}>
          {pairedItems.slice(rowStart, rowStart + 2).map((item) => (
            <HubCard item={item} key={item.id} onSelectMode={onSelectMode} />
          ))}
        </View>
      ))}
    </>
  );
});

/**
 * Unified darkroom Exhibition Hub sheet ("策展展厅") — WP3 / Gate 1:
 * - Global scope (`scope="global"`): semantic 2-section layout ("空间与陈列" 1 wide + 1x2;
 *   "编目与观察" 2x2) with optional curated pool filter chips.
 * - Single-IP scope (`scope="ip"`): compact 60dp 5-color breathing spectrum bar
 *   (mini constellation dot-matrix), quiet mono divider header, and balanced 1 wide + 2x2 grid.
 */
export const ExhibitionHubSheet = memo(function ExhibitionHubSheet({
  visible,
  scope = 'ip',
  ipName,
  staticImageCount,
  lastUsedMode,
  paletteHexes = [],
  globalFilter = 'curated',
  onChangeGlobalFilter,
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

  const ipItems = useMemo(
    () => resolveExhibitionHubItems(staticImageCount, lastUsedMode),
    [lastUsedMode, staticImageCount],
  );
  const ipConstellationItem = useMemo(
    () => resolveIpConstellationHubItem(staticImageCount, lastUsedMode),
    [lastUsedMode, staticImageCount],
  );
  const globalSections = useMemo(
    () => resolveGlobalExhibitionSections(staticImageCount, lastUsedMode),
    [lastUsedMode, staticImageCount],
  );

  const maxSheetHeight = Math.max(360, screenHeight - insets.top - 42);
  const collapsedSheetHeight = Math.min(maxSheetHeight, Math.max(320, Math.round((screenHeight - insets.top) * 0.56)));
  const twoStage = useTwoStageSheet({
    visible,
    collapsedHeight: collapsedSheetHeight,
    expandedHeight: maxSheetHeight,
    enabled: true,
    onClose,
  });
  const spectrumSwatches = paletteHexes.length > 0 ? paletteHexes.slice(0, 5) : ['#6B7482', '#8B7D6B', '#6A7B76', '#9B8977', '#5E6672'];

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
              paddingBottom: Math.max(insets.bottom + spacing[3], spacing[5]),
            },
            sheetStyle,
            twoStage.sheetAnimatedStyle,
          ]}
        >
          <GestureDetector gesture={twoStage.headerPanGesture}>
            <View>
              <Pressable
                accessibilityLabel={twoStage.isExpanded ? '收起至半屏' : '展开全部展厅'}
                accessibilityRole="button"
                hitSlop={8}
                onPress={twoStage.toggleDetent}
                style={styles.handleWrap}
              >
                <View style={styles.handleBar} />
              </Pressable>

              <View style={styles.headerRow}>
                <View style={styles.headerTitleGroup}>
                  <Text numberOfLines={1} style={styles.headerTitle}>
                    {scope === 'global' ? '全库展厅' : '策展展厅'}
                  </Text>
                  <Text numberOfLines={1} style={styles.headerSub}>
                    {scope === 'global'
                      ? `ALL ARCHIVES · ${staticImageCount} 幅静图`
                      : ipName
                        ? `${ipName} · ${staticImageCount} 幅静图`
                        : `${staticImageCount} 幅静图`}
                  </Text>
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
            </View>
          </GestureDetector>

          {/* Optional quiet global curation slice chips */}
          {scope === 'global' && onChangeGlobalFilter ? (
            <View style={styles.filterRow}>
              {GLOBAL_EXHIBITION_FILTERS.map((opt) => {
                const active = globalFilter === opt.id;
                return (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    key={opt.id}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      onChangeGlobalFilter(opt.id);
                    }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <GestureDetector gesture={twoStage.bodyPanGesture}>
            <View
              onLayout={(e) => twoStage.onScrollViewportLayout(e.nativeEvent.layout.height)}
              style={styles.scrollStage}
            >
              <ScrollView
                bounces={false}
                contentContainerStyle={styles.gridWrap}
                onContentSizeChange={twoStage.onScrollContentSizeChange}
                scrollEnabled={twoStage.scrollEnabled}
                showsVerticalScrollIndicator={false}
              >
            {scope === 'global' ? (
              globalSections.map((section, sIdx) => (
                <View key={section.id} style={[styles.sectionBlock, sIdx > 0 && styles.sectionBlockSpaced]}>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>{section.title}</Text>
                    <Text style={styles.sectionEyebrow}>{section.eyebrow}</Text>
                  </View>
                  <BalancedHubGrid
                    items={section.items}
                    keyPrefix={section.id}
                    onSelectMode={onSelectMode}
                  />
                </View>
              ))
            ) : (
              <>
                {/* Compact 60dp 5-color breathing spectrum strip + mini constellation dot-matrix */}
                <Pressable
                  accessibilityLabel={`打开本 IP 色彩星图：${ipConstellationItem.subtitle}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !ipConstellationItem.available }}
                  disabled={!ipConstellationItem.available}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    onSelectMode('chromatic-constellation');
                  }}
                  style={({ pressed }) => [
                    styles.spectrumStripCard,
                    ipConstellationItem.isLastUsed && styles.cardLastUsed,
                    !ipConstellationItem.available && styles.cardDisabled,
                    pressed && ipConstellationItem.available && styles.cardPressed,
                  ]}
                >
                  {/* Subtle 5-color breathing ribbon anchored along bottom hairline */}
                  <View pointerEvents="none" style={styles.spectrumHairlineBar}>
                    {spectrumSwatches.map((hex, i) => (
                      <View
                        key={`sp-${hex}-${i}`}
                        style={[styles.spectrumHairlineSeg, { backgroundColor: hex }]}
                      />
                    ))}
                  </View>

                  <View style={styles.miniConstellationGlyph}>
                    <Svg height={30} viewBox="0 0 38 30" width={38}>
                      <Circle cx={19} cy={15} fill="none" r={11.5} stroke="rgba(244,244,242,0.22)" strokeDasharray="2 2" strokeWidth={0.8} />
                      <Line stroke="rgba(244,244,242,0.24)" strokeWidth={0.75} x1={11} x2={19} y1={11} y2={15} />
                      <Line stroke="rgba(244,244,242,0.24)" strokeWidth={0.75} x1={19} x2={27} y1={15} y2={10} />
                      <Line stroke="rgba(244,244,242,0.24)" strokeWidth={0.75} x1={19} x2={24} y1={15} y2={22} />
                      <Circle cx={19} cy={15} fill={spectrumSwatches[0]} r={2.3} />
                      <Circle cx={11} cy={11} fill={spectrumSwatches[1] ?? '#EAE4D8'} r={1.8} />
                      <Circle cx={27} cy={10} fill={spectrumSwatches[2] ?? '#EAE4D8'} r={1.7} />
                      <Circle cx={24} cy={22} fill={spectrumSwatches[3] ?? '#EAE4D8'} r={1.6} />
                    </Svg>
                  </View>

                  <View style={styles.spectrumCopyCol}>
                    <Text numberOfLines={1} style={styles.spectrumTitle}>
                      色彩星图
                    </Text>
                    <Text numberOfLines={1} style={styles.spectrumSub}>
                      {ipConstellationItem.disabledReason ?? 'OKLab 二维光谱观察台 · 24× 焦点缩放'}
                    </Text>
                  </View>

                  <Ionicons color="rgba(244,244,242,0.42)" name="chevron-forward" size={15} />
                </Pressable>

                {/* Quiet mono divider separating the 60dp spectrum strip from spatial exhibition cards */}
                <View style={styles.ipSpacesSection}>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>空间与编目</Text>
                    <Text style={styles.sectionEyebrow}>EXHIBITION SPACES</Text>
                  </View>
                  <BalancedHubGrid
                    items={ipItems}
                    keyPrefix="hub"
                    onSelectMode={onSelectMode}
                  />
                </View>
              </>
            )}
              </ScrollView>
              {twoStage.showPeekFade ? (
                <LinearGradient
                  colors={['rgba(18, 19, 22, 0)', 'rgba(18, 19, 22, 0.92)']}
                  pointerEvents="none"
                  style={styles.peekFade}
                />
              ) : null}
            </View>
          </GestureDetector>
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
    backgroundColor: 'rgba(18, 19, 22, 0.97)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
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
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    borderRadius: 2,
    height: 3.5,
    width: 34,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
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
    color: 'rgba(244, 244, 242, 0.44)',
    flexShrink: 1,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  closeBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderRadius: 14,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 6,
    paddingBottom: spacing[3],
    paddingHorizontal: spacing[4],
  },
  filterChip: {
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  filterChipActive: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
    borderColor: 'rgba(242, 240, 236, 0.94)',
  },
  filterChipText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 244, 242, 0.62)',
  },
  filterChipTextActive: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  gridWrap: {
    gap: 10,
    paddingBottom: spacing[1],
    paddingHorizontal: spacing[4],
  },
  scrollStage: {
    flexShrink: 1,
    position: 'relative',
  },
  peekFade: {
    bottom: 0,
    height: 28,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 3,
  },
  sectionBlock: {
    gap: 9,
  },
  sectionBlockSpaced: {
    marginTop: 8,
  },
  ipSpacesSection: {
    gap: 9,
    marginTop: 6,
  },
  sectionHeaderRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  sectionTitle: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(244, 244, 242, 0.72)',
    fontFamily: typography.family.sansMedium,
    letterSpacing: 0.4,
  },
  sectionEyebrow: {
    color: 'rgba(244, 244, 242, 0.34)',
    fontFamily: typography.family.mono,
    fontSize: 9,
    letterSpacing: 1.1,
  },
  spectrumStripCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.045)',
    borderColor: 'rgba(255, 255, 255, 0.09)',
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    height: 60,
    overflow: 'hidden',
    paddingHorizontal: 12,
    position: 'relative',
  },
  spectrumHairlineBar: {
    bottom: 0,
    flexDirection: 'row',
    height: 2,
    left: 0,
    opacity: 0.72,
    position: 'absolute',
    right: 0,
  },
  spectrumHairlineSeg: {
    flex: 1,
    height: '100%',
  },
  miniConstellationGlyph: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 38,
  },
  spectrumCopyCol: {
    flex: 1,
    gap: 2,
  },
  spectrumTitle: {
    ...typography.createControlLabelStyle(13.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  spectrumSub: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 244, 242, 0.50)',
  },
  gridRow: {
    flexDirection: 'row',
    gap: 10,
  },
  card: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.085)',
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    paddingBottom: 11,
    paddingHorizontal: 12,
    paddingTop: 11,
    position: 'relative',
  },
  wideCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.045)',
    borderColor: 'rgba(255, 255, 255, 0.09)',
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    minHeight: 68,
    paddingHorizontal: 12,
    paddingVertical: 10,
    position: 'relative',
  },
  wideCopyCol: {
    flex: 1,
    paddingRight: 34,
  },
  cardLastUsed: {
    backgroundColor: 'rgba(245, 224, 182, 0.075)',
    borderColor: 'rgba(245, 224, 182, 0.30)',
  },
  cardDisabled: {
    opacity: 0.44,
  },
  cardPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    transform: [{ scale: 0.985 }],
  },
  lastUsedBadge: {
    backgroundColor: 'rgba(245, 224, 182, 0.15)',
    borderColor: 'rgba(245, 224, 182, 0.32)',
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    position: 'absolute',
    right: 8,
    top: 8,
    zIndex: 2,
  },
  lastUsedBadgeText: {
    ...typography.createControlLabelStyle(9.5),
    color: '#EDE0C2',
    fontFamily: typography.family.sansMedium,
  },
  newBadge: {
    backgroundColor: 'rgba(244, 244, 242, 0.12)',
    borderColor: 'rgba(244, 244, 242, 0.28)',
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    position: 'absolute',
    right: 8,
    top: 8,
    zIndex: 2,
  },
  newBadgeText: {
    ...typography.createControlLabelStyle(8.5),
    color: 'rgba(244, 244, 242, 0.88)',
    fontFamily: typography.family.mono,
    letterSpacing: 0.4,
  },
  glyphBox: {
    alignItems: 'center',
    height: 44,
    justifyContent: 'center',
    marginBottom: 7,
  },
  glyphBoxWide: {
    alignItems: 'center',
    height: 44,
    justifyContent: 'center',
    width: 92,
  },
  cardTitle: {
    ...typography.createControlLabelStyle(13),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    marginBottom: 2,
  },
  cardSubtitle: {
    ...typography.createControlLabelStyle(10.5),
    color: 'rgba(244, 244, 242, 0.48)',
  },
  textDimmed: {
    color: 'rgba(244, 244, 242, 0.34)',
  },
  pressed: {
    opacity: 0.65,
  },
});
