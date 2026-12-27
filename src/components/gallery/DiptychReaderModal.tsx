import { Feather, Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ListRenderItemInfo,
  type ViewToken,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  imageRepository,
  runWithDatabaseSpace,
  type ImageListItem,
  type PixorySpace,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import {
  loadDiptychCollection,
  type DarkroomArchiveSpread,
  type DiptychChapterMode,
  type DiptychCollectionBundle,
  type DiptychPairSpread,
} from '../../services/diptychCurationService';
import { InWindowModal } from '../InWindowModal';
import { useOnRouteResume } from '../RootOverlayPortal';
import { getAssetMutationVersion } from '../../services/assetMutationEvents';
import {
  loadZineExportPreferences,
  saveZineExportPreferences,
} from '../../services/mediaExperiencePreferences';
import { SecureImage } from '../SecureImage';
import { LightboxCompareModal } from '../viewer/LightboxCompareModal';
import { SilverDevelopImage } from './SilverDevelopImage';
import { ZineBookGutterOverlay } from './ZinePaperMaterialLayers';

const CHAPTER_TABS: ReadonlyArray<{ id: DiptychChapterMode; label: string }> = [
  { id: 'composition', label: '构图双联' },
  { id: 'complementary', label: '补色双联' },
  { id: 'darkroom', label: '尘封显影' },
];

type SpreadEntry = DiptychPairSpread | DarkroomArchiveSpread;

export interface DiptychReaderModalProps {
  visible: boolean;
  space: PixorySpace;
  ipId?: number | null;
  onClose: () => void;
  onOpenImage?: (image: ImageListItem) => void;
  onToast?: (message: string) => void;
  onMutated?: () => void;
}

/**
 * Fullscreen quiet Diptych visual book & Silver-Gelatin Darkroom Archive:
 * - Horizontal paging book layout with a single 0.5px spine hairline between paired works.
 * - Restrained monospace archival delta line at bottom (e.g. `Δ 构图匹配 92% · 跨 IP · 相隔 147 天`).
 * - Zero gacha buttons, zero scratch-off gimmicks.
 */
export const DiptychReaderModal = memo(function DiptychReaderModal({
  visible,
  space,
  ipId = null,
  onClose,
  onOpenImage,
  onToast,
  onMutated,
}: DiptychReaderModalProps) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isLandscape = screenWidth > screenHeight;

  const [chapter, setChapter] = useState<DiptychChapterMode>('composition');
  const [bundle, setBundle] = useState<DiptychCollectionBundle | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [comparePair, setComparePair] = useState<{ a: ImageListItem; b: ImageListItem } | null>(null);
  const [bookGutterEnabled, setBookGutterEnabled] = useState(false);
  const [spreadSize, setSpreadSize] = useState<{ w: number; h: number } | null>(null);
  const listRef = useRef<FlatList<SpreadEntry>>(null);

  useEffect(() => {
    if (!visible) {
      setBookGutterEnabled(false);
      return;
    }
    let cancelled = false;
    setBookGutterEnabled(false);
    void loadZineExportPreferences(space).then((prefs) => {
      if (!cancelled) {
        setBookGutterEnabled(prefs.physicalCraft.bookGutter);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [space, visible]);

  useEffect(() => {
    if (!visible) {
      setComparePair(null);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setBundle(null);
    setActiveIndex(0);

    void runWithDatabaseSpace(space, (db) => loadDiptychCollection(db, { space, ipId }))
      .then((res) => {
        if (cancelled) return;
        setBundle(res);
        // Automatically start on first non-empty chapter
        if (res.composition.length > 0) setChapter('composition');
        else if (res.complementary.length > 0) setChapter('complementary');
        else setChapter('darkroom');
      })
      .catch(() => {
        if (!cancelled) {
          setBundle({ composition: [], complementary: [], darkroom: [] });
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ipId, space, visible]);

  const activeSpreads = useMemo<SpreadEntry[]>(() => {
    if (!bundle) return [];
    if (chapter === 'composition') return bundle.composition;
    if (chapter === 'complementary') return bundle.complementary;
    return bundle.darkroom;
  }, [bundle, chapter]);

  useEffect(() => {
    if (activeSpreads.length > 0 && activeIndex >= activeSpreads.length) {
      setActiveIndex(activeSpreads.length - 1);
    }
  }, [activeIndex, activeSpreads.length]);

  const reconcileOnResume = useCallback(async () => {
    if (!bundle) return;
    const allIds = new Set<number>();
    bundle.composition.forEach((s) => {
      allIds.add(s.left.id);
      allIds.add(s.right.id);
    });
    bundle.complementary.forEach((s) => {
      allIds.add(s.left.id);
      allIds.add(s.right.id);
    });
    bundle.darkroom.forEach((s) => {
      allIds.add(s.image.id);
    });
    if (allIds.size === 0) return;

    try {
      const liveRows = await runWithDatabaseSpace(space, (db) =>
        imageRepository.findByIds(db, Array.from(allIds)),
      );
      const liveById = new Map<number, ImageListItem>();
      liveRows.forEach((row) => {
        if (!row.deletedAt) {
          liveById.set(row.id, row);
        }
      });

      setBundle((prev) => {
        if (!prev) return prev;
        const filterPairs = (pairs: DiptychPairSpread[]) =>
          pairs
            .map((p) => {
              const left = liveById.get(p.left.id);
              const right = liveById.get(p.right.id);
              if (!left || !right) return null;
              return { ...p, left, right };
            })
            .filter((p): p is DiptychPairSpread => p !== null);

        const nextDarkroom = prev.darkroom
          .map((d) => {
            const img = liveById.get(d.image.id);
            if (!img) return null;
            return { ...d, image: img };
          })
          .filter((d): d is DarkroomArchiveSpread => d !== null);

        return {
          composition: filterPairs(prev.composition),
          complementary: filterPairs(prev.complementary),
          darkroom: nextDarkroom,
        };
      });
    } catch {
      // Non-critical silent reconciliation
    }
  }, [bundle, space]);

  useOnRouteResume(
    visible,
    () => {
      void reconcileOnResume();
    },
    () => getAssetMutationVersion(space),
  );

  const handleToggleBookGutter = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    const next = !bookGutterEnabled;
    setBookGutterEnabled(next);
    onToast?.(next ? '已开启精装书脊折痕' : '已关闭精装书脊折痕');
    void loadZineExportPreferences(space).then((prefs) =>
      saveZineExportPreferences(space, {
        physicalCraft: { ...prefs.physicalCraft, bookGutter: next },
      }),
    );
  }, [bookGutterEnabled, onToast, space]);

  const handleChangeChapter = (next: DiptychChapterMode) => {
    if (next === chapter) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setChapter(next);
    setActiveIndex(0);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 60 }).current;
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: Array<ViewToken> }) => {
      const first = viewableItems[0]?.index;
      if (typeof first === 'number') {
        setActiveIndex(first);
      }
    },
    [],
  );

  const pageHeight = Math.max(300, screenHeight - insets.top - insets.bottom - 120);

  const renderSpread = useCallback(
    ({ item, index }: ListRenderItemInfo<SpreadEntry>) => {
      if (item.mode === 'darkroom') {
        return (
          <View style={[styles.page, { height: pageHeight, width: screenWidth }]}>
            <View style={styles.darkroomStage}>
              <SilverDevelopImage
                active={index === activeIndex}
                onPress={() => {
                  if (onOpenImage) {
                    onOpenImage(item.image);
                  }
                }}
                space={space}
                style={styles.darkroomImage}
                uri={item.image.originalFileUri || item.image.thumbnailFileUri || ''}
              />
            </View>

            <View style={styles.captionFooter}>
              <Text numberOfLines={1} style={styles.captionMono}>
                {item.archivalCaption}
              </Text>
              <Text numberOfLines={1} style={styles.captionSub}>
                {item.image.ipName ? `${item.image.ipName} · ` : ''}
                {item.image.originalFilename}
              </Text>
            </View>
          </View>
        );
      }

      // Quiet Diptych book spread with a single 0.5px spine hairline
      return (
        <View style={[styles.page, { height: pageHeight, width: screenWidth }]}>
          <View
            onLayout={(e) => {
              const { width: w, height: h } = e.nativeEvent.layout;
              if (w > 0 && h > 0) {
                setSpreadSize((prev) =>
                  prev && Math.abs(prev.w - w) < 1 && Math.abs(prev.h - h) < 1
                    ? prev
                    : { w, h },
                );
              }
            }}
            style={[
              styles.diptychBook,
              { flexDirection: isLandscape ? 'row' : 'column' },
            ]}
          >
            <Pressable
              accessibilityLabel={`查看作品 ${item.left.originalFilename}`}
              accessibilityRole="button"
              onPress={() => {
                if (onOpenImage) {
                  onOpenImage(item.left);
                }
              }}
              style={styles.diptychHalf}
            >
              <SecureImage
                contentFit="contain"
                priority="high"
                space={space}
                style={StyleSheet.absoluteFill}
                uri={item.left.originalFileUri || item.left.thumbnailFileUri || ''}
              />
              {item.left.ipName ? (
                <View pointerEvents="none" style={styles.cornerIpTag}>
                  <Text
                    allowFontScaling={false}
                    maxFontSizeMultiplier={1}
                    numberOfLines={1}
                    style={[
                      styles.cornerIpText,
                      typography.resolveGalleryTitleFontStyle(item.left.ipName, 10.5, {
                        allowLatinSerif: true,
                        disableOpticalBump: true,
                      }),
                    ]}
                  >
                    {item.left.ipName}
                  </Text>
                </View>
              ) : null}
            </Pressable>

            {/* Single 0.5px archival book spine hairline */}
            <View style={isLandscape ? styles.spineVert : styles.spineHoriz} />

            <Pressable
              accessibilityLabel={`查看作品 ${item.right.originalFilename}`}
              accessibilityRole="button"
              onPress={() => {
                if (onOpenImage) {
                  onOpenImage(item.right);
                }
              }}
              style={styles.diptychHalf}
            >
              <SecureImage
                contentFit="contain"
                priority="high"
                space={space}
                style={StyleSheet.absoluteFill}
                uri={item.right.originalFileUri || item.right.thumbnailFileUri || ''}
              />
              {item.right.ipName ? (
                <View pointerEvents="none" style={styles.cornerIpTag}>
                  <Text
                    allowFontScaling={false}
                    maxFontSizeMultiplier={1}
                    numberOfLines={1}
                    style={[
                      styles.cornerIpText,
                      typography.resolveGalleryTitleFontStyle(item.right.ipName, 10.5, {
                        allowLatinSerif: true,
                        disableOpticalBump: true,
                      }),
                    ]}
                  >
                    {item.right.ipName}
                  </Text>
                </View>
              ) : null}
            </Pressable>

            {bookGutterEnabled ? (
              <ZineBookGutterOverlay
                height={spreadSize?.h ?? Math.max(200, pageHeight - 72)}
                isDarkPaper
                orientation={isLandscape ? 'horizontal' : 'vertical'}
                width={spreadSize?.w ?? Math.max(200, screenWidth - spacing[4] * 2)}
              />
            ) : null}
          </View>

          <View style={styles.captionFooterRow}>
            <View style={styles.captionFooterLeft}>
              <Text numberOfLines={1} style={styles.captionMono}>
                {item.archivalCaption}
              </Text>
              <Text numberOfLines={1} style={styles.captionSub}>
                {`${String(index + 1).padStart(2, '0')} / ${String(activeSpreads.length).padStart(2, '0')}`}
              </Text>
            </View>
            <Pressable
              accessibilityLabel="在灯箱中精细对比这一对作品"
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setComparePair({ a: item.left, b: item.right });
              }}
              style={({ pressed }) => [styles.comparePillBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="contrast-outline" size={14} />
              <Text style={styles.comparePillText}>灯箱对比</Text>
            </Pressable>
          </View>
        </View>
      );
    },
    [
      activeIndex,
      activeSpreads.length,
      bookGutterEnabled,
      isLandscape,
      onOpenImage,
      pageHeight,
      screenWidth,
      space,
      spreadSize,
    ],
  );

  if (!visible) return null;

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={40}
      visible={visible}
    >
      <View style={styles.root}>
        {/* Minimal darkroom top bar */}
        <View
          style={[
            styles.topBar,
            { paddingTop: Math.max(insets.top + spacing[2], spacing[4]) },
          ]}
        >
          <Pressable
            accessibilityLabel="关闭双联对页"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="close" size={20} />
          </Pressable>

          <View style={styles.chapterTabs}>
            {CHAPTER_TABS.map((tab) => {
              const active = tab.id === chapter;
              return (
                <Pressable
                  key={tab.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  hitSlop={6}
                  onPress={() => handleChangeChapter(tab.id)}
                  style={styles.chapterTabBtn}
                >
                  <Text style={[styles.chapterTabText, active && styles.chapterTabTextActive]}>
                    {tab.label}
                  </Text>
                  <View style={[styles.chapterUnderline, active && styles.chapterUnderlineActive]} />
                </Pressable>
              );
            })}
          </View>

          {chapter !== 'darkroom' ? (
            <Pressable
              accessibilityLabel={bookGutterEnabled ? '关闭精装书脊折痕' : '开启精装书脊折痕'}
              accessibilityRole="switch"
              accessibilityState={{ checked: bookGutterEnabled }}
              hitSlop={10}
              onPress={handleToggleBookGutter}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <Ionicons
                color={bookGutterEnabled ? colors.gallery.darkroomInk : 'rgba(244, 244, 242, 0.46)'}
                name={bookGutterEnabled ? 'book' : 'book-outline'}
                size={18}
              />
            </Pressable>
          ) : (
            <View style={styles.topBarRightSpacer} />
          )}
        </View>

        {isLoading ? (
          <View style={styles.centerState}>
            <ActivityIndicator color={colors.gallery.darkroomInk} size="small" />
            <Text style={styles.stateMono}>INDEXING ARCHIVE</Text>
          </View>
        ) : activeSpreads.length === 0 ? (
          <View style={styles.centerState}>
            <Feather color={colors.gallery.darkroomMuted} name="columns" size={26} />
            <Text style={styles.emptyTitle}>当前章节暂无可配对作品</Text>
            <Text style={styles.emptyDesc}>
              {chapter === 'composition'
                ? '待视觉结构指纹索引覆盖更多作品后，跨 IP 构图双联将自动浮现。'
                : chapter === 'complementary'
                  ? '导入更多具有鲜明主色调的作品后，可自动匹配 180° 互补色双联。'
                  : '当前空间暂无可显影的图片档案。'}
            </Text>
          </View>
        ) : (
          <FlatList
            data={activeSpreads}
            getItemLayout={(_data, idx) => ({
              index: idx,
              length: screenWidth,
              offset: screenWidth * idx,
            })}
            horizontal
            keyExtractor={(item) => item.id}
            onViewableItemsChanged={onViewableItemsChanged}
            pagingEnabled
            ref={listRef}
            renderItem={renderSpread}
            showsHorizontalScrollIndicator={false}
            viewabilityConfig={viewabilityConfig}
          />
        )}

        <View style={{ height: Math.max(insets.bottom, spacing[3]) }} />

        <LightboxCompareModal
          imageA={comparePair?.a ?? null}
          imageB={comparePair?.b ?? null}
          onClose={() => setComparePair(null)}
          onMutated={onMutated}
          onOpenViewer={onOpenImage}
          onToast={onToast}
          space={space}
          visible={Boolean(comparePair)}
        />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.gallery.darkroomBg,
    flex: 1,
  },
  topBar: {
    alignItems: 'center',
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[3],
    paddingHorizontal: spacing[3],
  },
  closeBtn: {
    alignItems: 'center',
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  topBarRightSpacer: {
    width: 36,
  },
  chapterTabs: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[5],
  },
  chapterTabBtn: {
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  chapterTabText: {
    color: colors.gallery.darkroomMuted,
    fontSize: 13,
    fontWeight: '500',
  },
  chapterTabTextActive: {
    color: colors.gallery.darkroomInk,
    fontWeight: '600',
  },
  chapterUnderline: {
    backgroundColor: 'transparent',
    height: 1.5,
    width: '100%',
  },
  chapterUnderlineActive: {
    backgroundColor: colors.gallery.darkroomInk,
  },
  page: {
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[4],
  },
  diptychBook: {
    flex: 1,
    gap: 0,
  },
  diptychHalf: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  spineHoriz: {
    backgroundColor: colors.gallery.spineLineDark,
    height: StyleSheet.hairlineWidth,
    marginVertical: spacing[3],
    width: '100%',
  },
  spineVert: {
    backgroundColor: colors.gallery.spineLineDark,
    height: '100%',
    marginHorizontal: spacing[3],
    width: StyleSheet.hairlineWidth,
  },
  cornerIpTag: {
    backgroundColor: 'rgba(10, 10, 12, 0.56)',
    borderRadius: 2,
    bottom: 8,
    left: 8,
    maxWidth: '65%',
    paddingHorizontal: 6,
    paddingVertical: 2,
    position: 'absolute',
  },
  cornerIpText: {
    ...typography.textStyles.galleryMono,
    color: 'rgba(244, 244, 242, 0.72)',
    fontSize: 9.5,
  },
  darkroomStage: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: spacing[2],
  },
  darkroomImage: {
    flex: 1,
    width: '100%',
  },
  captionFooter: {
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 3,
    marginTop: spacing[3],
    paddingTop: spacing[3],
  },
  captionFooterRow: {
    alignItems: 'center',
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[3],
    justifyContent: 'space-between',
    marginTop: spacing[3],
    paddingTop: spacing[3],
  },
  captionFooterLeft: {
    flex: 1,
    gap: 2,
  },
  captionMono: {
    ...typography.textStyles.galleryMono,
    color: colors.gallery.darkroomInk,
    fontSize: 11,
    letterSpacing: 0.2,
  },
  captionSub: {
    ...typography.textStyles.galleryMono,
    color: colors.gallery.darkroomMuted,
    fontSize: 10,
  },
  comparePillBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
  },
  comparePillText: {
    color: colors.gallery.darkroomInk,
    fontSize: 11.5,
    fontWeight: '500',
  },
  centerState: {
    alignItems: 'center',
    flex: 1,
    gap: spacing[3],
    justifyContent: 'center',
    paddingHorizontal: spacing[8],
  },
  stateMono: {
    ...typography.textStyles.galleryMono,
    color: colors.gallery.darkroomMuted,
    fontSize: 10.5,
    letterSpacing: 1.2,
  },
  emptyTitle: {
    color: colors.gallery.darkroomInk,
    fontSize: 15,
    fontWeight: '500',
  },
  emptyDesc: {
    color: colors.gallery.darkroomMuted,
    fontSize: 12.5,
    lineHeight: 19,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.65,
  },
});
