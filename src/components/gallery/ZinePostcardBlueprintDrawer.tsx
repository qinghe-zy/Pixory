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
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { typography } from '../../design/tokens';
import {
  getDiscoverableCraftPlugins,
  type PostcardAspectPreset,
  type PostcardCraftBorderId,
  type PostcardStyleCategory,
} from '../../utils/postcardBorderRegistry';
import {
  computePostcardLayout,
  getUniqueOrderedPostcardStylesForPage,
  type PostcardRect,
} from '../../utils/postcardLayoutEngine';
import type {
  ZinePage,
  ZinePostcardStyleId,
  ZinePostcardStyleSpec,
} from '../../utils/zineLayoutEngine';

const SHORT_CLASSIC_LABELS: Partial<Record<ZinePostcardStyleId, string>> = {
  'current-spread': '当前版式',
  'folio-monogram': '大序数',
  'archival-index-plate': '测绘图版',
  'editorial-letterpress': '活版信笺',
  'leica-folio': '徕卡跨页',
  'exhibition-placard': '横幅展签',
  'bauhaus-grid': '包豪斯',
  'kyoto-ma': '京都间',
  'aperture-monograph': '摄影专刊',
  'moma-catalogue': '策展目录',
  'polaroid-specimen': '标本色卡',
  'museum-mat': '展签卡纸',
  'airmail-stamp': '瑞士双栏',
  'darkroom-film': '电影信箱',
  'swiss-asymmetric': '偏心边栏',
  'museum-exhibition': '纪念画卡',
  'archival-frame': '双框档案',
  'gallery-magazine': '艺术画报',
  'contact-film': '胶片印样',
  'polaroid-archive': '双联画册',
  'minimal-hairline': '纯画幅',
};

interface ClassicBlueprintItem {
  spec: ZinePostcardStyleSpec;
  shortLabel: string;
  cardW: number;
  cardH: number;
  slots: PostcardRect[];
  textLines: Array<{ x: number; y: number; w: number; h: number }>;
  rules: Array<{ x: number; y: number; w: number; h: number }>;
}

interface CraftBlueprintItem {
  id: PostcardCraftBorderId;
  label: string;
  glyphKind:
    | 'stamp'
    | 'ticket-v'
    | 'ticket-h'
    | 'airmail'
    | 'film-35mm'
    | 'exlibris'
    | 'octagon'
    | 'arch'
    | 'hangtag'
    | 'slide-120'
    | 'binder-v'
    | 'binder-h'
    | 'press-proof'
    | 'deckle';
  cardW: number;
  cardH: number;
  slots: PostcardRect[];
  textLines: Array<{ x: number; y: number; w: number; h: number }>;
  outerPathD: string;
  fillRule: 'nonzero' | 'evenodd';
  ticketSplit?: { axis: 'horizontal' | 'vertical'; coord: number };
}

export interface ZinePostcardBlueprintDrawerProps {
  visible: boolean;
  drawerHeight: number;
  bottomInset: number;
  page: ZinePage | null;
  ipName: string;
  aspectPreset: PostcardAspectPreset;
  activeCategory: PostcardStyleCategory;
  activeClassicStyleId: ZinePostcardStyleId;
  activeCraftId: PostcardCraftBorderId;
  skiaAvailable: boolean;
  onSelectClassic: (styleId: ZinePostcardStyleId) => void;
  onSelectCraft: (craftId: PostcardCraftBorderId) => void;
  onClose: () => void;
}

/**
 * 45%-height matte darkroom Blueprint Picker drawer (WP4):
 * - Renders live vector wireframe skeletons directly from `computePostcardLayout` & `resolveBorderGeometry`
 *   (ZERO hardcoded static thumbnails!).
 * - Strictly memoized on `[pageKey, aspectPreset, skiaAvailable]` (Guardrail #5) for 60fps open/close.
 * - Supports downward drag on the top handle bar to dismiss smoothly.
 */
export const ZinePostcardBlueprintDrawer = memo(function ZinePostcardBlueprintDrawer({
  visible,
  drawerHeight,
  bottomInset,
  page,
  ipName,
  aspectPreset,
  activeCategory,
  activeClassicStyleId,
  activeCraftId,
  skiaAvailable,
  onSelectClassic,
  onSelectCraft,
  onClose,
}: ZinePostcardBlueprintDrawerProps) {
  const { width: screenWidth } = useWindowDimensions();
  const drawerEnterSV = useSharedValue(0);

  useEffect(() => {
    drawerEnterSV.value = visible
      ? withSpring(1, { damping: 22, stiffness: 260, mass: 0.85 })
      : 0;
  }, [drawerEnterSV, visible]);

  const drawerAnimStyle = useAnimatedStyle(() => ({
    opacity: 0.4 + drawerEnterSV.value * 0.6,
    transform: [{ translateY: (1 - drawerEnterSV.value) * 32 }],
  }));

  const pageKey = useMemo(() => {
    if (!page) return 'empty';
    return `${page.pageId}:${page.template}:${page.images.map((i) => `${i.id}_${i.width ?? 0}x${i.height ?? 0}`).join(',')}`;
  }, [page]);

  // Guardrail #5: Cache all blueprint geometry strictly on [pageKey, aspectPreset, skiaAvailable]
  // Use >= 68px virtual canvas width (above computePostcardLayout 60px floor) so 9:16 blueprints never clip!
  const { classicItems, craftItems } = useMemo(() => {
    if (!page || page.images.length === 0) {
      return { classicItems: [] as ClassicBlueprintItem[], craftItems: [] as CraftBlueprintItem[] };
    }
    const isHoriz = aspectPreset === '3:2';
    const isSquare = aspectPreset === '1:1';
    const isTall = aspectPreset === '9:16';
    const baseW = isHoriz ? 108 : isSquare ? 90 : isTall ? 68 : 84;
    const baseH = isHoriz ? 72 : isSquare ? 90 : isTall ? 120 : 112;

    const eligibleClassic = getUniqueOrderedPostcardStylesForPage(page, aspectPreset);
    const classics: ClassicBlueprintItem[] = eligibleClassic.map((spec) => {
      const geo = computePostcardLayout({
        page,
        styleSpec: spec,
        ipName,
        showPlateCode: true,
        cardWidth: baseW,
        cardHeight: baseH,
        topSafeInsetRatio: isTall ? 0.23 : 0,
      });
      return {
        spec,
        shortLabel: SHORT_CLASSIC_LABELS[spec.id] ?? spec.label.slice(0, 4),
        cardW: baseW,
        cardH: baseH,
        slots: geo.slots.map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h })),
        textLines: geo.textBlocks.slice(0, 4).map((tb) => ({
          x: tb.align === 'center' ? tb.x + tb.w * 0.2 : tb.align === 'right' ? tb.x + tb.w * 0.35 : tb.x,
          y: tb.y + tb.h * 0.42,
          w: Math.max(8, tb.w * (tb.align === 'center' ? 0.6 : 0.65)),
          h: Math.max(1.2, tb.tier === 'title' ? 2.1 : 1.2),
        })),
        rules: geo.chromeElements
          .filter((c) => c.kind === 'line' || c.kind === 'thick-rule' || c.kind === 'spine-seam')
          .slice(0, 4)
          .map((c) => ({ x: c.x, y: c.y, w: Math.max(0.8, c.w), h: Math.max(0.8, c.h) })),
      };
    });

    const discoverableCrafts = getDiscoverableCraftPlugins(page.images, { skiaAvailable });
    const dummySpec = eligibleClassic[0] ?? {
      id: 'museum-mat' as const,
      architecture: 'gallery-plinth' as const,
      label: '边框',
      paperBg: '#F4F1EA',
      inkPrimary: '#171614',
      inkSecondary: '#5D5A54',
      inkMuted: '#8D8981',
      borderColor: 'rgba(255,255,255,0.28)',
      isDark: false,
    };

    const crafts: CraftBlueprintItem[] = discoverableCrafts.map((plugin) => {
      const targetAsp = plugin.eligibility(page.images, aspectPreset)
        ? aspectPreset
        : plugin.resolvePreferredAspect(page.images);
      const cw = targetAsp === '3:2' ? 108 : targetAsp === '1:1' ? 90 : targetAsp === '9:16' ? 68 : 84;
      const ch = targetAsp === '3:2' ? 72 : targetAsp === '1:1' ? 90 : targetAsp === '9:16' ? 120 : 112;
      const borderGeo = plugin.resolveBorderGeometry({
        width: cw,
        height: ch,
        aspect: targetAsp,
        isDarkPaper: false,
        borderInkColor: 'rgba(244,244,242,0.55)',
        mutedInkColor: 'rgba(244,244,242,0.4)',
        seed: page.images[0]?.id ?? 1,
        topSafeInsetRatio: targetAsp === '9:16' ? 0.23 : 0,
      });
      const layoutGeo = computePostcardLayout({
        page,
        styleSpec: dummySpec,
        ipName,
        showPlateCode: true,
        cardWidth: cw,
        cardHeight: ch,
        topSafeInsetRatio: targetAsp === '9:16' ? 0.23 : 0,
        craftBorder: borderGeo,
      });
      return {
        id: plugin.id,
        label: plugin.label,
        glyphKind: borderGeo.skeletonGlyph.kind,
        cardW: cw,
        cardH: ch,
        slots: layoutGeo.slots.map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h })),
        textLines: layoutGeo.textBlocks.slice(0, 4).map((tb) => ({
          x:
            tb.align === 'center'
              ? tb.x + tb.w * 0.2
              : tb.align === 'right'
                ? tb.x + tb.w * 0.35
                : tb.x,
          y: tb.y + tb.h * 0.45,
          w: Math.max(8, tb.w * (tb.align === 'center' ? 0.6 : 0.62)),
          h: Math.max(1.2, tb.tier === 'title' ? 2 : 1.2),
        })),
        outerPathD: borderGeo.outerClipPathD,
        fillRule: borderGeo.fillRule,
        ticketSplit: borderGeo.ticketSplit
          ? { axis: borderGeo.ticketSplit.axis, coord: borderGeo.ticketSplit.splitCoord }
          : undefined,
      };
    });

    return { classicItems: classics, craftItems: crafts };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey, aspectPreset, skiaAvailable, ipName]);

  const handleDragDismiss = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([10, 999])
        .onEnd((ev) => {
          'worklet';
          if (ev.translationY > 36 || ev.velocityY > 380) {
            runOnJS(onClose)();
          }
        }),
    [onClose],
  );

  if (!visible) return null;

  const colGap = 8;
  const sidePad = 14;
  const tileWidth = Math.floor((screenWidth - sidePad * 2 - colGap * 3) / 4);

  return (
    <Animated.View
      style={[
        styles.drawerShell,
        {
          height: drawerHeight,
          paddingBottom: Math.max(bottomInset, 10),
        },
        drawerAnimStyle,
      ]}
    >
      <GestureDetector gesture={handleDragDismiss}>
        <View style={styles.handleHeader}>
          <View style={styles.handlePill} />
          <View style={styles.headerMetaRow}>
            <Text style={styles.headerTitle}>版式蓝图总览</Text>
            <Pressable
              accessibilityLabel="收起版式蓝图"
              hitSlop={10}
              onPress={onClose}
              style={({ pressed }) => [pressed && styles.pressed]}
            >
              <Text style={styles.headerDone}>完成</Text>
            </Pressable>
          </View>
        </View>
      </GestureDetector>

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingHorizontal: sidePad }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Craft Paper Borders Section */}
        {craftItems.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionEyebrow}>边框 · BORDERS</Text>
            <View style={[styles.gridWrap, { gap: colGap }]}>
              {craftItems.map((item) => {
                const selected = activeCategory === 'craft' && activeCraftId === item.id;
                const boxScale = Math.min((tileWidth - 14) / item.cardW, 74 / item.cardH);
                const drawW = Math.round(item.cardW * boxScale);
                const drawH = Math.round(item.cardH * boxScale);
                return (
                  <Pressable
                    accessibilityLabel={`边框样式：${item.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={item.id}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      onSelectCraft(item.id);
                    }}
                    style={({ pressed }) => [
                      styles.tileCard,
                      { width: tileWidth },
                      selected && styles.tileCardSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.blueprintStage}>
                      <Svg
                        height={drawH}
                        viewBox={`0 0 ${item.cardW} ${item.cardH}`}
                        width={drawW}
                      >
                        <Path
                          d={item.outerPathD}
                          fill="rgba(244, 244, 242, 0.08)"
                          fillRule={item.fillRule}
                          stroke={selected ? '#F4F4F2' : 'rgba(244, 244, 242, 0.56)'}
                          strokeWidth={1.1}
                        />
                        {item.glyphKind === 'airmail' ? (
                          <Rect
                            fill="none"
                            height={item.cardH - 8}
                            stroke="rgba(244, 244, 242, 0.42)"
                            strokeDasharray="3 2"
                            strokeWidth={1.5}
                            width={item.cardW - 8}
                            x={4}
                            y={4}
                          />
                        ) : null}
                        {item.glyphKind === 'exlibris' || item.glyphKind === 'octagon' ? (
                          <Rect
                            fill="none"
                            height={item.cardH - 12}
                            rx={item.glyphKind === 'exlibris' ? 2 : 0}
                            stroke="rgba(244, 244, 242, 0.42)"
                            strokeWidth={0.8}
                            width={item.cardW - 12}
                            x={6}
                            y={6}
                          />
                        ) : null}
                        {item.glyphKind === 'hangtag' ? (
                          <Line
                            stroke="rgba(244, 244, 242, 0.55)"
                            strokeDasharray="2.2 1.8"
                            strokeWidth={0.85}
                            x1={8}
                            x2={item.cardW - 8}
                            y1={Math.round(Math.min(item.cardW, item.cardH) * 0.145)}
                            y2={Math.round(Math.min(item.cardW, item.cardH) * 0.145)}
                          />
                        ) : null}
                        {item.glyphKind === 'press-proof' ? (
                          <>
                            <Line
                              stroke="rgba(244, 244, 242, 0.58)"
                              strokeWidth={0.9}
                              x1={item.cardW * 0.5 - 3}
                              x2={item.cardW * 0.5 + 3}
                              y1={3.5}
                              y2={3.5}
                            />
                            <Line
                              stroke="rgba(244, 244, 242, 0.58)"
                              strokeWidth={0.9}
                              x1={item.cardW * 0.5}
                              x2={item.cardW * 0.5}
                              y1={1.5}
                              y2={5.5}
                            />
                            <Rect
                              fill="rgba(244, 244, 242, 0.48)"
                              height={2}
                              width={14}
                              x={7}
                              y={2.5}
                            />
                          </>
                        ) : null}
                        {item.glyphKind === 'slide-120' ? (
                          <Rect
                            fill="none"
                            height={item.cardH - 20}
                            rx={2}
                            stroke="rgba(244, 244, 242, 0.52)"
                            strokeWidth={0.9}
                            width={item.cardW - 16}
                            x={8}
                            y={11}
                          />
                        ) : null}
                        {item.glyphKind === 'binder-v' ? (
                          <Line
                            stroke="rgba(244, 244, 242, 0.55)"
                            strokeDasharray="2.2 1.8"
                            strokeWidth={0.85}
                            x1={Math.round(
                              Math.max(2.4, Math.min(item.cardW, item.cardH) * 0.0185) * 4.35,
                            )}
                            x2={Math.round(
                              Math.max(2.4, Math.min(item.cardW, item.cardH) * 0.0185) * 4.35,
                            )}
                            y1={4}
                            y2={item.cardH - 4}
                          />
                        ) : null}
                        {item.glyphKind === 'binder-h' ? (
                          <Line
                            stroke="rgba(244, 244, 242, 0.55)"
                            strokeDasharray="2.2 1.8"
                            strokeWidth={0.85}
                            x1={4}
                            x2={item.cardW - 4}
                            y1={Math.round(
                              Math.max(2.4, Math.min(item.cardW, item.cardH) * 0.0185) * 4.35,
                            )}
                            y2={Math.round(
                              Math.max(2.4, Math.min(item.cardW, item.cardH) * 0.0185) * 4.35,
                            )}
                          />
                        ) : null}
                        {item.glyphKind === 'deckle' ? (
                          <Rect
                            fill="none"
                            height={item.cardH - 5}
                            stroke="rgba(244, 244, 242, 0.45)"
                            strokeDasharray="2 1.5"
                            strokeWidth={1.6}
                            width={item.cardW - 5}
                            x={2.5}
                            y={2.5}
                          />
                        ) : null}
                        {item.ticketSplit ? (
                          item.ticketSplit.axis === 'horizontal' ? (
                            <Line
                              stroke="rgba(244, 244, 242, 0.65)"
                              strokeDasharray="2.5 2"
                              strokeWidth={0.9}
                              x1={4}
                              x2={item.cardW - 4}
                              y1={item.ticketSplit.coord}
                              y2={item.ticketSplit.coord}
                            />
                          ) : (
                            <Line
                              stroke="rgba(244, 244, 242, 0.65)"
                              strokeDasharray="2.5 2"
                              strokeWidth={0.9}
                              x1={item.ticketSplit.coord}
                              x2={item.ticketSplit.coord}
                              y1={4}
                              y2={item.cardH - 4}
                            />
                          )
                        ) : null}
                        {item.slots.map((slot, sIdx) => (
                          <Rect
                            fill="rgba(244, 244, 242, 0.28)"
                            height={slot.h}
                            key={`cs-${sIdx}`}
                            rx={1}
                            width={slot.w}
                            x={slot.x}
                            y={slot.y}
                          />
                        ))}
                        {item.textLines.map((ln, lIdx) => (
                          <Rect
                            fill="rgba(244, 244, 242, 0.52)"
                            height={ln.h}
                            key={`cl-${lIdx}`}
                            rx={0.5}
                            width={ln.w}
                            x={ln.x}
                            y={ln.y}
                          />
                        ))}
                      </Svg>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[styles.tileLabel, selected && styles.tileLabelSelected]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Classic Editorial Architectures Section */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionEyebrow}>排版 · LAYOUTS</Text>
          <View style={[styles.gridWrap, { gap: colGap }]}>
            {classicItems.map((item) => {
              const selected = activeCategory === 'classic' && activeClassicStyleId === item.spec.id;
              const boxScale = Math.min((tileWidth - 14) / item.cardW, 74 / item.cardH);
              const drawW = Math.round(item.cardW * boxScale);
              const drawH = Math.round(item.cardH * boxScale);
              return (
                <Pressable
                  accessibilityLabel={`排版样式：${item.shortLabel}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={item.spec.id}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    onSelectClassic(item.spec.id);
                  }}
                  style={({ pressed }) => [
                    styles.tileCard,
                    { width: tileWidth },
                    selected && styles.tileCardSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.blueprintStage}>
                    <Svg
                      height={drawH}
                      viewBox={`0 0 ${item.cardW} ${item.cardH}`}
                      width={drawW}
                    >
                      <Rect
                        fill="rgba(244, 244, 242, 0.06)"
                        height={item.cardH - 1}
                        rx={1.5}
                        stroke={selected ? '#F4F4F2' : 'rgba(244, 244, 242, 0.42)'}
                        strokeWidth={1}
                        width={item.cardW - 1}
                        x={0.5}
                        y={0.5}
                      />
                      {item.rules.map((r, rIdx) => (
                        <Rect
                          fill="rgba(244, 244, 242, 0.36)"
                          height={r.h}
                          key={`cr-${rIdx}`}
                          width={r.w}
                          x={r.x}
                          y={r.y}
                        />
                      ))}
                      {item.slots.map((slot, sIdx) => (
                        <Rect
                          fill="rgba(244, 244, 242, 0.28)"
                          height={slot.h}
                          key={`ms-${sIdx}`}
                          rx={1}
                          width={slot.w}
                          x={slot.x}
                          y={slot.y}
                        />
                      ))}
                      {item.textLines.map((ln, lIdx) => (
                        <Rect
                          fill="rgba(244, 244, 242, 0.52)"
                          height={ln.h}
                          key={`ml-${lIdx}`}
                          rx={0.5}
                          width={ln.w}
                          x={ln.x}
                          y={ln.y}
                        />
                      ))}
                      {selected ? (
                        <Circle cx={item.cardW - 5} cy={5} fill="#F4F4F2" r={1.8} />
                      ) : null}
                    </Svg>
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[styles.tileLabel, selected && styles.tileLabelSelected]}
                  >
                    {item.shortLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  drawerShell: {
    backgroundColor: '#141417',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 35,
  },
  handleHeader: {
    alignItems: 'center',
    paddingBottom: 6,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  handlePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    borderRadius: 99,
    height: 4,
    marginBottom: 8,
    width: 36,
  },
  headerMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
  },
  headerTitle: {
    color: 'rgba(244, 244, 242, 0.88)',
    fontFamily: typography.family.sansMedium,
    fontSize: 12.5,
    includeFontPadding: false,
  },
  headerDone: {
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
    fontSize: 12.5,
    includeFontPadding: false,
  },
  scrollContent: {
    gap: 14,
    paddingBottom: 14,
    paddingTop: 4,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionEyebrow: {
    color: 'rgba(244, 244, 242, 0.48)',
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    includeFontPadding: false,
    letterSpacing: 1.1,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  tileCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 5,
    paddingHorizontal: 4,
    paddingVertical: 7,
  },
  tileCardSelected: {
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    borderColor: '#F4F4F2',
    borderWidth: 1.25,
  },
  blueprintStage: {
    alignItems: 'center',
    height: 76,
    justifyContent: 'center',
    width: '100%',
  },
  tileLabel: {
    color: 'rgba(244, 244, 242, 0.64)',
    fontFamily: typography.family.sans,
    fontSize: 10.5,
    includeFontPadding: false,
  },
  tileLabelSelected: {
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
  },
  pressed: {
    opacity: 0.74,
  },
});
