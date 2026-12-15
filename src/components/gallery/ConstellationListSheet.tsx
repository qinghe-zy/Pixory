import { Ionicons } from '@expo/vector-icons';
import {
  FlashList,
  type FlashListRef,
  type ListRenderItemInfo,
  type ViewToken,
} from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import type { PixorySpace } from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import {
  applySheetDragRubberBand,
  resolveSheetSnap,
  type ConstellationCluster,
  type SheetSnapPoints,
  type SheetSnapState,
} from '../../utils/constellationCluster';
import type {
  ConstellationNode,
  ConstellationSourcePoint,
  ConstellationZone,
  ConstellationZoneSummary,
} from '../../utils/constellationLayout';
import {
  DEFAULT_GALLERY_DENSITY_STATE,
  getDensityVisualTokens,
} from '../../utils/galleryDensityPolicy';
import { resolveMasonryAspectInfo } from '../../utils/masonryLayout';
import { ThumbnailTile } from '../ThumbnailTile';
import { ConstellationZoneBar } from './ConstellationZoneBar';

const SHEET_SPRING = {
  damping: 19,
  stiffness: 230,
  mass: 0.9,
} as const;

const MASONRY_TOKENS = getDensityVisualTokens('masonry', DEFAULT_GALLERY_DENSITY_STATE);

const VIEWABILITY_CONFIG = {
  itemVisiblePercentThreshold: 35,
  minimumViewTime: 40,
} as const;

export interface ConstellationListSheetHandle {
  scrollToNodeId: (nodeId: number) => void;
  snapTo: (targetState: SheetSnapState, velocityY?: number) => void;
}

export interface ConstellationListSheetProps {
  visible: boolean;
  space: PixorySpace;
  screenWidth: number;
  screenHeight: number;
  bottomInset: number;
  snapState: SheetSnapState;
  snaps: SheetSnapPoints;
  sheetTranslateYSV: SharedValue<number>;
  nodes: ReadonlyArray<ConstellationNode>;
  zoneSummaries: ReadonlyArray<ConstellationZoneSummary>;
  activeZone: ConstellationZone;
  activeCluster: ConstellationCluster | null;
  onSelectZone: (zone: ConstellationZone) => void;
  onExitCluster: () => void;
  onSnapStateChange: (next: SheetSnapState) => void;
  /** Invoked when tapping an artwork in S1 half-sheet: focuses the star on the observatory above instead of jumping to viewer. */
  onSelectNodeInHalfSheet?: (node: ConstellationNode) => void;
  onOpenImage: (source: ConstellationSourcePoint) => void;
  onRadarViewablesChange: (visibleIds: number[], focusId: number | null) => void;
  onRadarScrollSettled: (focusId: number | null) => void;
}

/**
 * Dual-stop spring-physics darkroom bottom sheet (`S0 hidden <-> S1 50% <-> S2 full-screen`)
 * housing a 2-column masonry FlashList synchronized with the OKLab constellation radar.
 */
export const ConstellationListSheet = memo(
  forwardRef<ConstellationListSheetHandle, ConstellationListSheetProps>(
    function ConstellationListSheet(
      {
        visible,
        space,
        screenWidth,
        screenHeight,
        bottomInset,
        snapState,
        snaps,
        sheetTranslateYSV,
        nodes,
        zoneSummaries,
        activeZone,
        activeCluster,
        onSelectZone,
        onExitCluster,
        onSnapStateChange,
        onSelectNodeInHalfSheet,
        onOpenImage,
        onRadarViewablesChange,
        onRadarScrollSettled,
      },
      ref,
    ) {
      const listRef = useRef<FlashListRef<ConstellationNode> | null>(null);
      const isDraggingSheetSV = useSharedValue(false);
      const sheetStartYSV = useSharedValue(snaps.yS0);
      const sheetStateSV = useSharedValue<0 | 1 | 2>(0);

      const snapStateRef = useRef(snapState);
      snapStateRef.current = snapState;
      const lastRadarEmitAtRef = useRef(0);
      const lastFocusIdRef = useRef<number | null>(null);
      const trailingRadarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
      const pendingRadarPayloadRef = useRef<{ visibleIds: number[]; focusId: number | null } | null>(null);
      const scrollSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
      const highlightClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
      const lastCachedViewableRef = useRef<{ visibleIds: number[]; focusId: number | null }>({
        visibleIds: [],
        focusId: null,
      });

      const [highlightedNodeId, setHighlightedNodeId] = useState<number | null>(null);
      const highlightOpacitySV = useSharedValue(0);

      useEffect(() => {
        sheetStateSV.value = snapState === 'S2' ? 2 : snapState === 'S1' ? 1 : 0;
      }, [sheetStateSV, snapState]);

      useEffect(() => {
        return () => {
          if (trailingRadarTimerRef.current) clearTimeout(trailingRadarTimerRef.current);
          if (scrollSettleTimerRef.current) clearTimeout(scrollSettleTimerRef.current);
          if (highlightClearTimerRef.current) clearTimeout(highlightClearTimerRef.current);
          cancelAnimation(sheetTranslateYSV);
          cancelAnimation(highlightOpacitySV);
        };
      }, [highlightOpacitySV, sheetTranslateYSV]);

      // Sort drawer items coherently along the hue wheel -> lightness so radar scans smoothly
      const filteredNodes = useMemo(() => {
        let base: ConstellationNode[];
        if (activeCluster) {
          const idSet = new Set(activeCluster.memberIds);
          base = nodes.filter((n) => idSet.has(n.id));
        } else if (activeZone === 'all') {
          base = [...nodes];
        } else {
          base = nodes.filter((n) => n.zone === activeZone);
        }
        return base.sort((a, b) => {
          const ha = a.hueDeg < 0 ? 999 : a.hueDeg;
          const hb = b.hueDeg < 0 ? 999 : b.hueDeg;
          return ha - hb || a.lightness - b.lightness || a.id - b.id;
        });
      }, [activeCluster, activeZone, nodes]);

      const filteredNodesRef = useRef(filteredNodes);
      filteredNodesRef.current = filteredNodes;

      // Reset list scroll cleanly when zone or cluster changes
      useEffect(() => {
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
      }, [activeCluster?.clusterId, activeZone]);

      // Seed constellation radar immediately upon entering S1 or switching zone/cluster in S1
      useEffect(() => {
        if (!visible || snapState !== 'S1') return;
        if (filteredNodes.length === 0) {
          onRadarViewablesChange([], null);
          return;
        }
        const liveSet = new Set(filteredNodes.map((n) => n.id));
        const cachedValid = lastCachedViewableRef.current.visibleIds.filter((id) => liveSet.has(id));
        if (cachedValid.length > 0 && !activeCluster) {
          onRadarViewablesChange(cachedValid, cachedValid[0]);
        } else {
          const seeded = filteredNodes.slice(0, 6).map((n) => n.id);
          onRadarViewablesChange(seeded, seeded[0] ?? null);
        }
      }, [activeCluster, activeZone, filteredNodes, onRadarViewablesChange, snapState, visible]);

      const animateToSnap = useCallback(
        (targetState: SheetSnapState, velocityY = 0) => {
          const targetY =
            targetState === 'S2' ? snaps.yS2 : targetState === 'S1' ? snaps.yS1 : snaps.yS0;
          if (targetState !== snapStateRef.current) {
            void Haptics.selectionAsync().catch(() => undefined);
          }
          onSnapStateChange(targetState);
          cancelAnimation(sheetTranslateYSV);
          sheetTranslateYSV.value = withSpring(targetY, {
            ...SHEET_SPRING,
            velocity: velocityY,
          });
        },
        [onSnapStateChange, sheetTranslateYSV, snaps.yS0, snaps.yS1, snaps.yS2],
      );

      useImperativeHandle(
        ref,
        () => ({
          snapTo: (targetState, velocityY = 0) => {
            animateToSnap(targetState, velocityY);
          },
          scrollToNodeId: (nodeId: number) => {
            const idx = filteredNodesRef.current.findIndex((n) => n.id === nodeId);
            if (idx < 0) return;
            listRef.current?.scrollToIndex({
              index: idx,
              animated: true,
              viewPosition: 0.3,
            });
            setHighlightedNodeId(nodeId);
            cancelAnimation(highlightOpacitySV);
            highlightOpacitySV.value = 0;
            highlightOpacitySV.value = withSequence(
              withTiming(1, { duration: 140 }),
              withTiming(0.85, { duration: 360 }),
              withTiming(0, { duration: 340 }),
            );
            if (highlightClearTimerRef.current) {
              clearTimeout(highlightClearTimerRef.current);
            }
            highlightClearTimerRef.current = setTimeout(() => {
              highlightClearTimerRef.current = null;
              setHighlightedNodeId((prev) => (prev === nodeId ? null : prev));
            }, 880);
          },
        }),
        [animateToSnap, highlightOpacitySV],
      );

      const handleDragCommitJS = useCallback(
        (nextState: SheetSnapState, vy: number) => {
          animateToSnap(nextState, vy);
        },
        [animateToSnap],
      );

      const headerPanGesture = useMemo(
        () =>
          Gesture.Pan()
            .activeOffsetY([-8, 8])
            .failOffsetX([-24, 24])
            .onStart(() => {
              'worklet';
              cancelAnimation(sheetTranslateYSV);
              isDraggingSheetSV.value = true;
              sheetStartYSV.value = sheetTranslateYSV.value;
            })
            .onUpdate((ev) => {
              'worklet';
              sheetTranslateYSV.value = applySheetDragRubberBand(
                sheetStartYSV.value + ev.translationY,
                snaps.yS2,
                snaps.yS0,
              );
            })
            .onEnd((ev) => {
              'worklet';
              isDraggingSheetSV.value = false;
              const curState: SheetSnapState =
                sheetStateSV.value === 2 ? 'S2' : sheetStateSV.value === 1 ? 'S1' : 'S0';
              const nextState = resolveSheetSnap(
                sheetTranslateYSV.value,
                ev.velocityY,
                snaps,
                curState,
              );
              runOnJS(handleDragCommitJS)(nextState, ev.velocityY);
            })
            .onFinalize(() => {
              'worklet';
              isDraggingSheetSV.value = false;
            }),
        [handleDragCommitJS, isDraggingSheetSV, sheetStartYSV, sheetStateSV, sheetTranslateYSV, snaps],
      );

      const scheduleSettledRadarFocus = useCallback(() => {
        if (scrollSettleTimerRef.current) {
          clearTimeout(scrollSettleTimerRef.current);
        }
        scrollSettleTimerRef.current = setTimeout(() => {
          scrollSettleTimerRef.current = null;
          if (snapStateRef.current === 'S1') {
            onRadarScrollSettled(lastFocusIdRef.current);
          }
        }, 180);
      }, [onRadarScrollSettled]);

      const handleViewableItemsChanged = useCallback(
        (info: { viewableItems: Array<ViewToken<ConstellationNode>> }) => {
          const visibleIds: number[] = [];
          for (const token of info.viewableItems) {
            if (token.isViewable && token.item) {
              visibleIds.push(token.item.id);
            }
          }
          const focusId = visibleIds[0] ?? null;
          lastCachedViewableRef.current = { visibleIds, focusId };
          if (snapStateRef.current !== 'S1') return;
          lastFocusIdRef.current = focusId;
          pendingRadarPayloadRef.current = { visibleIds, focusId };

          const now = Date.now();
          const elapsed = now - lastRadarEmitAtRef.current;
          if (elapsed >= 95) {
            if (trailingRadarTimerRef.current) {
              clearTimeout(trailingRadarTimerRef.current);
              trailingRadarTimerRef.current = null;
            }
            lastRadarEmitAtRef.current = now;
            onRadarViewablesChange(visibleIds, focusId);
          } else if (!trailingRadarTimerRef.current) {
            trailingRadarTimerRef.current = setTimeout(() => {
              trailingRadarTimerRef.current = null;
              if (snapStateRef.current !== 'S1' || !pendingRadarPayloadRef.current) return;
              lastRadarEmitAtRef.current = Date.now();
              onRadarViewablesChange(
                pendingRadarPayloadRef.current.visibleIds,
                pendingRadarPayloadRef.current.focusId,
              );
            }, 95 - elapsed);
          }
        },
        [onRadarViewablesChange],
      );

      const sheetContainerStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: sheetTranslateYSV.value }],
      }));

      const grabberAnimStyle = useAnimatedStyle(() => ({
        backgroundColor: isDraggingSheetSV.value
          ? 'rgba(255, 255, 255, 0.78)'
          : 'rgba(255, 255, 255, 0.36)',
      }));

      const highlightGlowStyle = useAnimatedStyle(() => ({
        opacity: highlightOpacitySV.value,
      }));

      // Match AllImagesScreen 2-column masonry proportions with clean breathing rhythm on darkroom surface
      const sheetMasonryTokens = useMemo(
        () => ({
          ...MASONRY_TOKENS,
          horizontalPadding: 8,
          gap: 6,
          rowGap: 6,
          borderRadius: 10,
          borderWidth: 0,
          hasShadow: false,
        }),
        [],
      );

      const listGapHalf = sheetMasonryTokens.gap / 2;
      const listOuterPad = Math.max(0, sheetMasonryTokens.horizontalPadding - listGapHalf);

      const colWidth = useMemo(() => {
        const usable = screenWidth - sheetMasonryTokens.horizontalPadding * 2 - sheetMasonryTokens.gap;
        return Math.max(120, Math.floor(usable / 2));
      }, [screenWidth, sheetMasonryTokens.gap, sheetMasonryTokens.horizontalPadding]);

      const renderItem = useCallback(
        ({ item, index }: ListRenderItemInfo<ConstellationNode>) => {
          const aspect = resolveMasonryAspectInfo(item.source.width ?? 0, item.source.height ?? 0, {
            columnWidth: colWidth,
            gap: sheetMasonryTokens.gap,
            columns: 2,
            maxHeightRatio: sheetMasonryTokens.maxHeightRatio,
            allowPanoramaSpan: false,
          });
          const isHighlighted = item.id === highlightedNodeId;

          return (
            <View
              style={[
                styles.tileCellWrap,
                {
                  paddingBottom: sheetMasonryTokens.rowGap,
                  paddingHorizontal: listGapHalf,
                },
              ]}
            >
              <ThumbnailTile
                aspectRatio={aspect.renderRatio}
                densityTokens={sheetMasonryTokens}
                hideFavoriteBadge={false}
                image={{
                  id: item.id,
                  thumbnailFileUri: item.previewUri,
                  coverThumbnailFileUri: item.source.coverThumbnailFileUri,
                  originalFilename: item.source.originalFilename,
                  isFavorite: item.isFavorite,
                  mediaType: 'image',
                  durationMs: null,
                  width: item.source.width ?? undefined,
                  height: item.source.height ?? undefined,
                  dominantHex: item.hex,
                  ipName: item.ipName,
                }}
                imageHeight={aspect.imageHeight}
                index={index}
                isTallOverflow={aspect.isTallOverflow}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  if (snapStateRef.current === 'S1' && onSelectNodeInHalfSheet) {
                    onSelectNodeInHalfSheet(item);
                    return;
                  }
                  onOpenImage(item.source);
                }}
                placeholderTone="dark"
                space={space}
              />
              {isHighlighted ? (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.radarHighlightRing,
                    {
                      borderRadius: sheetMasonryTokens.borderRadius,
                      bottom: sheetMasonryTokens.rowGap,
                      left: listGapHalf,
                      right: listGapHalf,
                    },
                    highlightGlowStyle,
                  ]}
                />
              ) : null}
            </View>
          );
        },
        [colWidth, highlightGlowStyle, highlightedNodeId, listGapHalf, onOpenImage, onSelectNodeInHalfSheet, sheetMasonryTokens, space],
      );

      // Cover entire height from S2 down past the measured container bottom so Android nav-bar bleed never reveals a black void.
      // Trim list viewport bottom margin in S1 so FlashList ends at the visible screen bottom (enables scrolling to last items & accurate radar viewables).
      const sheetMaxHeight = Math.max(360, screenHeight - snaps.yS2 + 32);
      const listViewportBottomTrim =
        snapState === 'S1'
          ? Math.max(32, Math.round(snaps.yS1 - snaps.yS2 + 32))
          : 32;
      const isExpanded = snapState !== 'S0';

      return (
        <Animated.View
          collapsable={false}
          pointerEvents={visible ? 'auto' : 'none'}
          style={[
            styles.sheetRoot,
            {
              height: sheetMaxHeight,
            },
            sheetContainerStyle,
          ]}
        >
          {/* Single unified header: minimalist embedded handle + compact zone/cluster strip (handles S0 <-> S1 <-> S2 drag) */}
          <GestureDetector gesture={headerPanGesture}>
            <View
              collapsable={false}
              style={[
                styles.sheetHeaderBlock,
                !isExpanded && { paddingBottom: Math.max(10, bottomInset + 6) },
              ]}
            >
              <Pressable
                accessibilityLabel={
                  snapState === 'S0'
                    ? '展开半屏列表'
                    : snapState === 'S1'
                      ? '展开全屏列表'
                      : '收起半屏列表'
                }
                hitSlop={{ top: 14, bottom: 8, left: 64, right: 64 }}
                onPress={() => animateToSnap(snapState === 'S0' ? 'S1' : snapState === 'S1' ? 'S2' : 'S1')}
                style={styles.grabberHitZone}
              >
                <Animated.View style={[styles.grabberPill, grabberAnimStyle]} />
              </Pressable>

              {activeCluster && isExpanded ? (
                <View style={styles.clusterHeaderRow}>
                  <View style={styles.clusterTitleGroup}>
                    <View style={[styles.clusterDot, { backgroundColor: activeCluster.dominantHex }]} />
                    <Text style={styles.clusterHeaderText}>
                      当前星簇 · {filteredNodes.length} 件
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      onExitCluster();
                    }}
                    style={({ pressed }) => [styles.clusterExitBtn, pressed && styles.pressed]}
                  >
                    <Ionicons color="#F4F4F2" name="return-up-back-outline" size={14} />
                    <Text style={styles.clusterExitText}>返回星域</Text>
                  </Pressable>
                </View>
              ) : (
                <ConstellationZoneBar
                  activeZone={activeZone}
                  compact
                  onSelectZone={(zone) => {
                    onSelectZone(zone);
                  }}
                  zoneSummaries={zoneSummaries}
                />
              )}
            </View>
          </GestureDetector>

          {isExpanded ? <View style={styles.headerHairline} /> : null}

          {/* Pure native scrollable 2-column Masonry FlashList (zero outer Pan interference on Android Fabric) */}
          <View
            pointerEvents={isExpanded ? 'auto' : 'none'}
            style={[
              styles.listArea,
              { marginBottom: listViewportBottomTrim },
              !isExpanded && styles.listAreaHidden,
            ]}
          >
            {filteredNodes.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Ionicons color="rgba(244,244,242,0.34)" name="color-filter-outline" size={26} />
                <Text style={styles.emptyTitle}>该色域暂无作品</Text>
                <Text style={styles.emptyDesc}>尝试切换相邻色域标签，或在图库导入新素材。</Text>
              </View>
            ) : (
              <FlashList
                ref={listRef}
                bounces={false}
                contentContainerStyle={{
                  paddingHorizontal: listOuterPad,
                  paddingTop: spacing[2],
                  paddingBottom: Math.max(48, bottomInset + 40),
                }}
                data={filteredNodes}
                drawDistance={420}
                extraData={highlightedNodeId}
                keyExtractor={(item) => String(item.id)}
                masonry
                numColumns={2}
                onMomentumScrollEnd={scheduleSettledRadarFocus}
                onScrollEndDrag={scheduleSettledRadarFocus}
                onViewableItemsChanged={handleViewableItemsChanged}
                optimizeItemArrangement
                overScrollMode="never"
                renderItem={renderItem}
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                viewabilityConfig={VIEWABILITY_CONFIG}
              />
            )}
          </View>
        </Animated.View>
      );
    },
  ),
);

const styles = StyleSheet.create({
  sheetRoot: {
    backgroundColor: colors.gallery.sheetDarkBg,
    borderColor: colors.gallery.sheetDarkHairline,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 55,
  },
  sheetHeaderBlock: {
    paddingBottom: 8,
  },
  grabberHitZone: {
    alignItems: 'center',
    height: 16,
    justifyContent: 'center',
    paddingTop: 4,
  },
  grabberPill: {
    borderRadius: 99,
    height: 3,
    width: 28,
  },
  headerHairline: {
    backgroundColor: colors.gallery.sheetDarkHairline,
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  clusterHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 34,
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
  },
  clusterTitleGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  clusterDot: {
    borderColor: 'rgba(255,255,255,0.28)',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    height: 10,
    width: 10,
  },
  clusterHeaderText: {
    ...typography.createControlLabelStyle(12.5),
    color: colors.gallery.darkroomInk,
  },
  clusterExitBtn: {
    alignItems: 'center',
    backgroundColor: colors.gallery.sheetDarkWell,
    borderColor: colors.gallery.sheetDarkHairline,
    borderRadius: radius.xs,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  clusterExitText: {
    ...typography.createControlLabelStyle(11.5),
    color: colors.gallery.darkroomInk,
  },
  listArea: {
    flex: 1,
  },
  listAreaHidden: {
    opacity: 0,
  },
  tileCellWrap: {
    position: 'relative',
  },
  radarHighlightRing: {
    borderColor: colors.gallery.darkroomInk,
    borderWidth: 2,
    bottom: MASONRY_TOKENS.rowGap,
    position: 'absolute',
    top: 0,
  },
  emptyWrap: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[2],
    justifyContent: 'center',
    paddingHorizontal: 36,
    paddingBottom: 60,
  },
  emptyTitle: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    fontSize: 14,
  },
  emptyDesc: {
    color: 'rgba(244, 244, 242, 0.50)',
    fontFamily: typography.family.sans,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
});
