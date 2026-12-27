import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { memo, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import { resolvePersonalCoverBlurRadius } from '../../constants/privacy';
import { getViewerShellOrigin } from '../../navigation/galleryHeroCoordinator';
import {
  IP_HERO_FOCAL_POSITION,
  registerIpHeroCard,
  registerIpHeroHiddenSharedValue,
  triggerIpHeroTransition,
  updateIpHeroCoverAspect,
} from '../../navigation/ipHeroCoordinator';
import type {
  IpExhibitionMeta,
  IpLibraryFilter,
  IpListItem,
  IpSortOrder,
  PixorySpace,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { useStableTopInset } from '../../hooks/useStableTopInset';
import {
  ArchivalMetaText,
  formatArchivalCompactSize,
  formatArchivalShortDate,
} from '../ArchivalMetaText';
import { HomeEmptyState } from '../HomeEmptyState';
import { HomeGallerySkeleton } from './HomeGallerySkeleton';
import { UnprintedPlatePlaceholder } from './UnprintedPlatePlaceholder';
import { IpSortMenuButton } from '../IpSortMenuButton';
import { PageStateBlock } from '../PageStateBlock';
import { ScreenScaffold } from '../ScreenScaffold';
import { SecureImage } from '../SecureImage';

const FILTER_OPTIONS: ReadonlyArray<{ key: IpLibraryFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'favorite', label: '收藏' },
  { key: 'recent', label: '最近更新' },
];

type EditorialRow =
  | { type: 'feature'; item: IpListItem; id: string; isFirst: boolean }
  | { type: 'pair'; items: [IpListItem, IpListItem | null]; id: string };

export interface HomeGallerySpreadViewProps {
  items: IpListItem[];
  exhibitionMetaById: Record<number, IpExhibitionMeta>;
  space: PixorySpace;
  isActive: boolean;
  isLoading: boolean;
  showSkeleton?: boolean;
  isLoadingMore: boolean;
  errorMessage: string | null;
  activeFilter: IpLibraryFilter;
  activeSortOrder: IpSortOrder;
  totalIpCount: number;
  needsOrganizingCount: number;
  isNeedsPanelVisible: boolean;
  floatingFooterHeight: number;
  footer?: ReactNode;
  onChangeFilter: (filter: IpLibraryFilter) => void;
  onChangeSortOrder: (order: IpSortOrder) => void;
  onCreateIp: () => void;
  onOpenGlobalSearch: () => void;
  onOpenGlobalAssets?: () => void;
  onOpenExhibitionHub?: () => void;
  onOpenDiptych: () => void;
  onOpenNeedsOrganizing: () => void;
  onDismissNeedsPanel: () => void;
  onOpenIp: (ipId: number) => void;
  onOptionsPress: (ip: IpListItem, pageX: number, pageY: number) => void;
  onLoadMore: () => void;
  onReload: () => void;
}

function resolveDecodeSize(kind: 'feature' | 'pair', isBlurred: boolean): { width: number; height: number } {
  const windowWidth = Dimensions.get('window').width || 390;
  const scale = Math.min(Math.max(PixelRatio.get(), 1), 2);
  const blurFactor = isBlurred ? 0.7 : 1;
  if (kind === 'feature') {
    const width = Math.max(200, Math.min(760, Math.round(windowWidth * scale * blurFactor)));
    return { width, height: Math.max(120, Math.round((width * 10) / 16)) };
  }
  const width = Math.max(140, Math.min(400, Math.round((windowWidth / 2) * scale * blurFactor)));
  return { width, height: Math.max(160, Math.round((width * 5) / 4)) };
}

interface EditorialPlateProps {
  ip: IpListItem;
  meta?: IpExhibitionMeta;
  variant: 'feature' | 'pair';
  isFirst?: boolean;
  heroHiddenIpIdSV: SharedValue<number>;
  space: PixorySpace;
  onOpenIp: (ipId: number) => void;
  onOptionsPress: (ip: IpListItem, pageX: number, pageY: number) => void;
}

const EditorialPlate = memo(function EditorialPlate({
  ip,
  meta,
  variant,
  isFirst = false,
  heroHiddenIpIdSV,
  space,
  onOpenIp,
  onOptionsPress,
}: EditorialPlateProps) {
  const reducedMotion = useReducedMotion();
  const coverFrameRef = useRef<View | null>(null);
  const coverAspectRef = useRef<number | null>(null);
  const lastOpenTapTsRef = useRef(0);

  // Clear cached natural aspect ratio when cell recycles or cover image changes
  useEffect(() => {
    coverAspectRef.current = null;
  }, [ip.coverThumbnailFileUri, ip.id]);
  const coverVisibilityStyle = useAnimatedStyle(
    () => ({
      opacity: heroHiddenIpIdSV.value === ip.id ? 0 : 1,
    }),
    [heroHiddenIpIdSV, ip.id],
  );
  const handleCoverLoad = useCallback(
    (event: { source?: { width?: number; height?: number } }) => {
      const w = event?.source?.width;
      const h = event?.source?.height;
      if (w && h && w > 0 && h > 0) {
        const ratio = w / h;
        coverAspectRef.current = ratio;
        updateIpHeroCoverAspect(space, ip.id, ratio);
      }
    },
    [ip.id, space],
  );
  const coverBlurRadius =
    space === 'personal' && (ip.coverBlurEnabled ?? true)
      ? resolvePersonalCoverBlurRadius(ip.coverBlurRadius)
      : undefined;
  const decodeSize = useMemo(
    () => resolveDecodeSize(variant, coverBlurRadius !== undefined),
    [coverBlurRadius, variant],
  );
  const totalCount = ip.imageCount + ip.videoCount;
  const paletteHexes = meta?.paletteHexes ?? [];
  const previewUris = meta?.previewThumbnailUris ?? [];

  const measureCoverFrame = useCallback(
    () =>
      new Promise<{ x: number; y: number; width: number; height: number } | null>((resolve) => {
        const node = coverFrameRef.current;
        if (!node || typeof node.measureInWindow !== 'function') {
          resolve(null);
          return;
        }
        node.measureInWindow((x, y, width, height) => {
          if (width >= 24 && height >= 24) {
            const origin = getViewerShellOrigin();
            resolve({
              x: x - origin.x,
              y: y - origin.y,
              width,
              height,
            });
          } else {
            resolve(null);
          }
        });
      }),
    [],
  );

  useEffect(() => registerIpHeroCard(space, ip.id, measureCoverFrame), [ip.id, measureCoverFrame, space]);

  const handleOpenWithHero = useCallback(() => {
    const now = Date.now();
    if (now - lastOpenTapTsRef.current < 320) {
      return;
    }
    lastOpenTapTsRef.current = now;
    if (!reducedMotion && ip.coverThumbnailFileUri && coverFrameRef.current?.measureInWindow) {
      coverFrameRef.current.measureInWindow((x, y, width, height) => {
        if (width >= 24 && height >= 24) {
          const origin = getViewerShellOrigin();
          triggerIpHeroTransition({
            direction: 'open',
            ipId: ip.id,
            space,
            coverUri: ip.coverThumbnailFileUri!,
            coverAspectRatio: coverAspectRef.current,
            coverBlurRadius,
            sourceRect: {
              x: x - origin.x,
              y: y - origin.y,
              width,
              height,
            },
            sourceRadius: 4,
            accentColor: paletteHexes[0],
            previewIp: {
              id: ip.id,
              name: ip.name,
              description: ip.description,
              isFavorite: ip.isFavorite,
              imageCount: ip.imageCount,
              videoCount: ip.videoCount,
              groupCount: ip.groupCount,
              coverThumbnailFileUri: ip.coverThumbnailFileUri,
              coverBlurEnabled: ip.coverBlurEnabled ?? true,
              coverBlurRadius: ip.coverBlurRadius ?? null,
              accentColor: paletteHexes[0] ?? null,
            },
          });
        }
        onOpenIp(ip.id);
      });
      return;
    }
    onOpenIp(ip.id);
  }, [
    coverBlurRadius,
    ip.coverBlurEnabled,
    ip.coverBlurRadius,
    ip.coverThumbnailFileUri,
    ip.description,
    ip.groupCount,
    ip.id,
    ip.imageCount,
    ip.isFavorite,
    ip.name,
    ip.videoCount,
    onOpenIp,
    paletteHexes,
    reducedMotion,
    space,
  ]);

  const handleLongPress = (e: { nativeEvent: { pageX: number; pageY: number } }) => {
    onOptionsPress(ip, e.nativeEvent.pageX, e.nativeEvent.pageY);
  };

  if (variant === 'feature') {
    return (
      <View style={[styles.featurePlate, isFirst && styles.featurePlateFirst]}>
        <Animated.View
          collapsable={false}
          ref={coverFrameRef}
          style={coverVisibilityStyle}
        >
          <Pressable
            accessibilityLabel={`进入 ${ip.name}，共 ${totalCount} 项`}
            accessibilityRole="button"
            android_ripple={null}
            onLongPress={handleLongPress}
            onPress={handleOpenWithHero}
            style={({ pressed }) => [
              styles.featureImageFrame,
              pressed && (reducedMotion ? styles.pressedFrameReduced : styles.pressedFrame),
            ]}
            unstable_pressDelay={55}
          >
            {ip.coverThumbnailFileUri ? (
              <SecureImage
                blurRadius={coverBlurRadius}
                contentFit="cover"
                contentPosition={IP_HERO_FOCAL_POSITION}
                decodeFormat="rgb"
                decodeTargetSize={decodeSize}
                onLoad={handleCoverLoad}
                priority={isFirst ? 'high' : 'normal'}
                recyclingKey={`gallery-home-f-${space}-${ip.id}:${ip.coverThumbnailFileUri}`}
                space={space}
                style={StyleSheet.absoluteFill}
                uri={ip.coverThumbnailFileUri}
              />
            ) : (
              <UnprintedPlatePlaceholder variantSeed={ip.id} />
            )}
            {ip.isPinned ? (
              <View pointerEvents="none" style={styles.subtlePinBadge}>
                <MaterialIcons color={colors.gallery.inkPrimary} name="push-pin" size={11} />
              </View>
            ) : null}
          </Pressable>
        </Animated.View>

        {/* Continuous 2.5dp pigment spectrum bar extracted from IP assets */}
        {paletteHexes.length > 0 ? (
          <View style={styles.dnaHairlineRow}>
            {paletteHexes.slice(0, 5).map((hex) => (
              <View key={hex} style={[styles.dnaSegment, { backgroundColor: hex }]} />
            ))}
          </View>
        ) : null}

        <View style={styles.featureCaptionBlock}>
          <View style={styles.captionTitleRow}>
            <Pressable
              onLongPress={handleLongPress}
              onPress={handleOpenWithHero}
              style={styles.captionTitleHit}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.featureTitle,
                  typography.resolveGalleryTitleFontStyle(ip.name, 19, {
                    allowLatinSerif: true,
                  }),
                ]}
              >
                {ip.name}
              </Text>
              {ip.isFavorite ? (
                <Ionicons color={colors.gallery.inkPrimary} name="star" size={12} />
              ) : null}
            </Pressable>
            <Pressable
              accessibilityLabel={`更多操作：${ip.name}`}
              accessibilityRole="button"
              hitSlop={12}
              onPress={(e) => onOptionsPress(ip, e.nativeEvent.pageX, e.nativeEvent.pageY)}
              style={({ pressed }) => [styles.moreIconButton, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.inkMuted} name="ellipsis-horizontal" size={16} />
            </Pressable>
          </View>

          {ip.description ? (
            <Text numberOfLines={1} style={styles.featureDescription}>
              {ip.description}
            </Text>
          ) : null}

          <View style={styles.featureArchivalRow}>
            <Text numberOfLines={1} style={styles.archivalMono}>
              {`${totalCount} ${totalCount === 1 ? 'PLATE' : 'PLATES'} · ${formatArchivalCompactSize(ip.totalBytes)} · ${formatArchivalShortDate(ip.updatedAt)}`}
            </Text>
            {previewUris.length > 1 ? (
              <View style={styles.microContactStrip}>
                {previewUris.slice(0, 3).map((uri, idx) => (
                  <View key={`${ip.id}-m-${idx}`} style={styles.microContactFrame}>
                    <SecureImage
                      blurRadius={coverBlurRadius}
                      contentFit="cover"
                      decodeFormat="rgb"
                      decodeTargetSize={{ width: 64, height: 64 }}
                      recyclingKey={`gallery-home-micro-${space}-${ip.id}-${idx}`}
                      space={space}
                      style={StyleSheet.absoluteFill}
                      uri={uri}
                    />
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.pairPlate}>
      <Animated.View
        collapsable={false}
        ref={coverFrameRef}
        style={coverVisibilityStyle}
      >
        <Pressable
          accessibilityLabel={`进入 ${ip.name}，共 ${totalCount} 项`}
          accessibilityRole="button"
          android_ripple={null}
          onLongPress={handleLongPress}
          onPress={handleOpenWithHero}
          style={({ pressed }) => [
            styles.pairImageFrame,
            pressed && (reducedMotion ? styles.pressedFrameReduced : styles.pressedFrame),
          ]}
          unstable_pressDelay={55}
        >
          {ip.coverThumbnailFileUri ? (
            <SecureImage
              blurRadius={coverBlurRadius}
              contentFit="cover"
              contentPosition={IP_HERO_FOCAL_POSITION}
              decodeFormat="rgb"
              decodeTargetSize={decodeSize}
              onLoad={handleCoverLoad}
              recyclingKey={`gallery-home-p-${space}-${ip.id}:${ip.coverThumbnailFileUri}`}
              space={space}
              style={StyleSheet.absoluteFill}
              uri={ip.coverThumbnailFileUri}
            />
          ) : (
            <UnprintedPlatePlaceholder compact variantSeed={ip.id} />
          )}
          {ip.isPinned ? (
            <View pointerEvents="none" style={styles.subtlePinBadge}>
              <MaterialIcons color={colors.gallery.inkPrimary} name="push-pin" size={10} />
            </View>
          ) : null}
        </Pressable>
      </Animated.View>

      {paletteHexes.length > 0 ? (
        <View style={styles.dnaHairlineRowCompact}>
          {paletteHexes.slice(0, 5).map((hex) => (
            <View key={hex} style={[styles.dnaSegment, { backgroundColor: hex }]} />
          ))}
        </View>
      ) : null}

      <View style={styles.pairCaptionBlock}>
        <View style={styles.captionTitleRow}>
          <Pressable
            onLongPress={handleLongPress}
            onPress={handleOpenWithHero}
            style={styles.captionTitleHit}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.pairTitle,
                typography.resolveGalleryTitleFontStyle(ip.name, 14.5, {
                  allowLatinSerif: true,
                }),
              ]}
            >
              {ip.name}
            </Text>
          </Pressable>
          <Pressable
            accessibilityLabel={`更多操作：${ip.name}`}
            accessibilityRole="button"
            hitSlop={10}
            onPress={(e) => onOptionsPress(ip, e.nativeEvent.pageX, e.nativeEvent.pageY)}
            style={({ pressed }) => [styles.moreIconButton, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.inkMuted} name="ellipsis-horizontal" size={14} />
          </Pressable>
        </View>
        <Text numberOfLines={1} style={styles.archivalMonoCompact}>
          {`${totalCount} ${totalCount === 1 ? 'PLATE' : 'PLATES'} · ${formatArchivalCompactSize(ip.totalBytes)}`}
        </Text>
      </View>
    </View>
  );
});

/**
 * Achromatic architectural gallery home screen ("画廊模式").
 * UI stays completely color-neutral so the user's artwork carries 100% of the visual chroma.
 */
export const HomeGallerySpreadView = memo(function HomeGallerySpreadView({
  items,
  exhibitionMetaById,
  space,
  isActive,
  isLoading,
  showSkeleton = isLoading,
  isLoadingMore,
  errorMessage,
  activeFilter,
  activeSortOrder,
  totalIpCount,
  needsOrganizingCount,
  isNeedsPanelVisible,
  floatingFooterHeight,
  footer,
  onChangeFilter,
  onChangeSortOrder,
  onCreateIp,
  onOpenGlobalSearch,
  onOpenGlobalAssets,
  onOpenExhibitionHub,
  onOpenDiptych,
  onOpenNeedsOrganizing,
  onDismissNeedsPanel,
  onOpenIp,
  onOptionsPress,
  onLoadMore,
  onReload,
}: HomeGallerySpreadViewProps) {
  const stableTopInset = useStableTopInset();
  // Pure UI-thread SharedValue hides/reveals active Hero card at 0ms with zero FlatList re-render flash
  const heroHiddenIpIdSV = useSharedValue(-1);

  useEffect(() => {
    heroHiddenIpIdSV.value = -1;
    return registerIpHeroHiddenSharedValue(space, heroHiddenIpIdSV);
  }, [heroHiddenIpIdSV, space]);

  // Editorial rhythm: item 0 is a wide monograph feature, then pairs of 4:5 folios,
  // punctuated every 5th item by another wide feature plate for breathing room.
  const rows = useMemo<EditorialRow[]>(() => {
    const out: EditorialRow[] = [];
    let i = 0;
    while (i < items.length) {
      if (i === 0 || (i >= 5 && (i - 5) % 5 === 0)) {
        out.push({
          type: 'feature',
          item: items[i],
          id: `ed-f-${items[i].id}`,
          isFirst: i === 0,
        });
        i += 1;
      } else {
        const left = items[i];
        const right = i + 1 < items.length ? items[i + 1] : null;
        out.push({
          type: 'pair',
          items: [left, right],
          id: `ed-p-${left.id}-${right?.id ?? 'none'}`,
        });
        i += right ? 2 : 1;
      }
    }
    return out;
  }, [items]);

  const isLibraryCompletelyEmpty = !isLoading && !errorMessage && items.length === 0 && activeFilter === 'all';
  const isFilterEmpty = !isLoading && !errorMessage && items.length === 0 && !isLibraryCompletelyEmpty;

  const listHeader = useMemo(
    () => (
      <View style={styles.headerBlock}>
        {/* Architectural monochrome masthead */}
        <View style={styles.mastheadRow}>
          <View style={styles.brandBlock}>
            <Text style={styles.brandTitle}>Pixory</Text>
            <Text style={styles.brandMono}>
              {space === 'personal' ? 'PRIVATE ARCHIVE' : `${String(totalIpCount).padStart(2, '0')} ARCHIVES`}
            </Text>
          </View>

          <View style={styles.mastheadActions}>
            <Pressable
              accessibilityLabel="全局搜索"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onOpenGlobalSearch}
              style={({ pressed }) => [styles.iconActionButton, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.inkPrimary} name="search-outline" size={19} />
            </Pressable>

            <Pressable
              accessibilityLabel="全库展厅"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onOpenExhibitionHub ?? onOpenDiptych}
              style={({ pressed }) => [styles.iconActionButton, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.inkPrimary} name="easel-outline" size={18} />
            </Pressable>

            <Pressable
              accessibilityLabel="新建 IP"
              accessibilityRole="button"
              hitSlop={6}
              onPress={onCreateIp}
              style={({ pressed }) => [styles.createOutlineButton, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.paperSurface} name="add" size={15} />
              <Text style={styles.createOutlineText}>新建</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.mastheadHairline} />

        {/* Restrained filter & sort bar */}
        <View style={styles.filterBarRow}>
          <View style={styles.filterTabs}>
            {FILTER_OPTIONS.map((opt) => {
              const active = activeFilter === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  hitSlop={6}
                  onPress={() => onChangeFilter(opt.key)}
                  style={styles.filterTabItem}
                >
                  <Text style={[styles.filterTabText, active && styles.filterTabTextActive]}>
                    {opt.label}
                  </Text>
                  <View style={[styles.filterUnderline, active && styles.filterUnderlineActive]} />
                </Pressable>
              );
            })}
          </View>

          <View style={styles.filterRightActions}>
            {onOpenGlobalAssets ? (
              <Pressable
                accessibilityLabel="跨 IP 全部素材"
                accessibilityRole="button"
                hitSlop={6}
                onPress={onOpenGlobalAssets}
                style={({ pressed }) => [styles.textLinkButton, pressed && styles.pressed]}
              >
                <Text style={styles.textLinkLabel}>全部素材</Text>
              </Pressable>
            ) : null}
            <IpSortMenuButton orderBy={activeSortOrder} onChange={onChangeSortOrder} />
          </View>
        </View>

        {/* Quiet archival pending-triage notice */}
        {isNeedsPanelVisible ? (
          <View style={styles.needsStrip}>
            <Pressable onPress={onOpenNeedsOrganizing} style={styles.needsStripMain}>
              <Text style={styles.needsStripMono}>INBOX</Text>
              <ArchivalMetaText
                numberOfLines={1}
                style={styles.needsStripText}
                text={`${needsOrganizingCount} 项素材待归档整理`}
              />
              <Ionicons color={colors.gallery.inkSecondary} name="arrow-forward" size={14} />
            </Pressable>
            <Pressable
              accessibilityLabel="暂时忽略待整理提示"
              accessibilityRole="button"
              hitSlop={10}
              onPress={onDismissNeedsPanel}
              style={styles.needsDismissBtn}
            >
              <Ionicons color={colors.gallery.inkMuted} name="close" size={15} />
            </Pressable>
          </View>
        ) : null}
      </View>
    ),
    [
      activeFilter,
      activeSortOrder,
      isNeedsPanelVisible,
      needsOrganizingCount,
      onChangeFilter,
      onChangeSortOrder,
      onCreateIp,
      onDismissNeedsPanel,
      onOpenDiptych,
      onOpenExhibitionHub,
      onOpenGlobalAssets,
      onOpenGlobalSearch,
      onOpenNeedsOrganizing,
      space,
      totalIpCount,
    ],
  );

  const renderRow = useCallback(
    ({ item }: ListRenderItemInfo<EditorialRow>) => {
      if (item.type === 'feature') {
        return (
          <EditorialPlate
            heroHiddenIpIdSV={heroHiddenIpIdSV}
            ip={item.item}
            isFirst={item.isFirst}
            meta={exhibitionMetaById[item.item.id]}
            onOpenIp={onOpenIp}
            onOptionsPress={onOptionsPress}
            space={space}
            variant="feature"
          />
        );
      }

      return (
        <View style={styles.pairRow}>
          <View style={styles.pairCol}>
            <EditorialPlate
              heroHiddenIpIdSV={heroHiddenIpIdSV}
              ip={item.items[0]}
              meta={exhibitionMetaById[item.items[0].id]}
              onOpenIp={onOpenIp}
              onOptionsPress={onOptionsPress}
              space={space}
              variant="pair"
            />
          </View>
          <View style={styles.pairCol}>
            {item.items[1] ? (
              <EditorialPlate
                heroHiddenIpIdSV={heroHiddenIpIdSV}
                ip={item.items[1]}
                meta={exhibitionMetaById[item.items[1].id]}
                onOpenIp={onOpenIp}
                onOptionsPress={onOptionsPress}
                space={space}
                variant="pair"
              />
            ) : null}
          </View>
        </View>
      );
    },
    [exhibitionMetaById, heroHiddenIpIdSV, onOpenIp, onOptionsPress, space],
  );

  return (
    <ScreenScaffold
      backgroundColor={colors.gallery.paperCanvas}
      contentContainerStyle={{ gap: 0, paddingBottom: 0, paddingHorizontal: 0 }}
      footer={footer}
      fullScreen
      showHeader={false}
    >
      <FlatList
        contentContainerStyle={[
          styles.listContent,
          {
            paddingBottom: floatingFooterHeight + spacing[6],
            paddingTop: stableTopInset + spacing[2],
          },
          items.length === 0 && styles.emptyListContent,
        ]}
        data={rows}
        initialNumToRender={4}
        keyExtractor={(row) => row.id}
        ListEmptyComponent={
          isLoading ? (
            showSkeleton ? <HomeGallerySkeleton active={isActive} /> : null
          ) : isLibraryCompletelyEmpty ? (
            <HomeEmptyState onCreate={onCreateIp} />
          ) : isFilterEmpty && activeFilter === 'favorite' ? (
            <HomeEmptyState
              actionLabel="返回全部"
              description="编辑任意 IP 并开启收藏，即可在此集中陈列。"
              onCreate={() => onChangeFilter('all')}
              title="暂无收藏 IP"
            />
          ) : (
            <PageStateBlock
              emptyActionLabel="返回全部"
              emptyDescription="当前筛选条件下没有符合的 IP 档案。"
              emptyIconName="archive-outline"
              emptyTitle="暂无匹配档案"
              errorMessage={errorMessage}
              errorTitle="档案列表不可用"
              isEmpty={isFilterEmpty}
              loading={false}
              onEmptyAction={() => onChangeFilter('all')}
              onRetry={onReload}
            >
              <View />
            </PageStateBlock>
          )
        }
        ListFooterComponent={
          isLoadingMore ? (
            <ActivityIndicator color={colors.gallery.inkPrimary} style={styles.loadingMore} />
          ) : null
        }
        ListHeaderComponent={listHeader}
        maxToRenderPerBatch={3}
        onEndReached={onLoadMore}
        onEndReachedThreshold={0.5}
        removeClippedSubviews={false}
        renderItem={renderRow}
        showsVerticalScrollIndicator={false}
        style={styles.list}
        windowSize={5}
      />
    </ScreenScaffold>
  );
});

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing[4],
  },
  emptyListContent: {
    flexGrow: 1,
  },
  headerBlock: {
    marginBottom: spacing[5],
  },
  mastheadRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[3],
  },
  brandBlock: {
    gap: 2,
  },
  brandTitle: {
    ...typography.textStyles.brandWordmark,
    color: colors.gallery.inkPrimary,
    fontSize: 26,
    lineHeight: 32,
  },
  brandMono: {
    ...typography.textStyles.galleryMono,
    color: colors.gallery.inkMuted,
    fontSize: 10,
    letterSpacing: 1.1,
    lineHeight: 13,
  },
  mastheadActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  iconActionButton: {
    alignItems: 'center',
    borderColor: colors.gallery.hairline,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  createOutlineButton: {
    alignItems: 'center',
    backgroundColor: colors.gallery.inkPrimary,
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 3,
    height: 34,
    paddingHorizontal: 12,
  },
  createOutlineText: {
    color: colors.gallery.paperSurface,
    fontFamily: typography.family.sansMedium,
    fontSize: 12,
    fontWeight: '600',
  },
  mastheadHairline: {
    backgroundColor: colors.gallery.hairline,
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  filterBarRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing[3],
  },
  filterTabs: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[5],
  },
  filterTabItem: {
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  filterTabText: {
    color: colors.gallery.inkMuted,
    fontFamily: typography.family.sans,
    fontSize: 13,
    fontWeight: '500',
  },
  filterTabTextActive: {
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.sansMedium,
    fontWeight: '600',
  },
  filterUnderline: {
    backgroundColor: 'transparent',
    height: 1.5,
    width: '100%',
  },
  filterUnderlineActive: {
    backgroundColor: colors.gallery.inkPrimary,
  },
  filterRightActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  textLinkButton: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  textLinkLabel: {
    color: colors.gallery.inkSecondary,
    fontFamily: typography.family.sansMedium,
    fontSize: 12,
    fontWeight: '500',
  },
  needsStrip: {
    alignItems: 'center',
    borderBottomColor: colors.gallery.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.gallery.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing[3],
    paddingVertical: 10,
  },
  needsStripMain: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing[2],
  },
  needsStripMono: {
    ...typography.textStyles.galleryMono,
    color: colors.gallery.inkPrimary,
    fontFamily: typography.family.monoBold,
    fontSize: 10,
    fontWeight: '400',
    letterSpacing: 0.8,
  },
  needsStripText: {
    color: colors.gallery.inkSecondary,
    flex: 1,
    fontFamily: typography.family.sans,
    fontSize: 12,
  },
  needsDismissBtn: {
    paddingLeft: spacing[2],
  },
  featurePlate: {
    marginBottom: 28,
  },
  featurePlateFirst: {
    marginTop: 2,
  },
  featureImageFrame: {
    aspectRatio: 16 / 10,
    backgroundColor: colors.gallery.paperSubtle,
    borderColor: colors.gallery.hairline,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    width: '100%',
  },
  dnaHairlineRow: {
    flexDirection: 'row',
    gap: 1.5,
    height: 2.5,
    marginTop: 8,
    width: '100%',
  },
  dnaHairlineRowCompact: {
    flexDirection: 'row',
    gap: 1,
    height: 2,
    marginTop: 6,
    width: '100%',
  },
  dnaSegment: {
    flex: 1,
  },
  featureCaptionBlock: {
    gap: 4,
    marginTop: 10,
  },
  captionTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  captionTitleHit: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    paddingRight: 8,
  },
  featureTitle: {
    color: colors.list.inkPrimary,
    fontFamily: typography.family.sansMedium,
    fontSize: 19,
    fontWeight: '600',
    includeFontPadding: false,
    lineHeight: 24,
  },
  featureDescription: {
    color: colors.list.inkSecondary,
    fontFamily: typography.family.sans,
    fontSize: 12.5,
    includeFontPadding: false,
    lineHeight: 18,
  },
  featureArchivalRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  archivalMono: {
    // Pure ASCII archival spec ("58 PLATES · 1.1 GB · 12/16"): crisp JetBrainsMono tabular numerals
    color: colors.list.inkMuted,
    flex: 1,
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    fontWeight: '400',
    includeFontPadding: false,
    letterSpacing: 0.4,
    lineHeight: 14,
  },
  microContactStrip: {
    flexDirection: 'row',
    gap: 4,
    marginLeft: spacing[3],
  },
  microContactFrame: {
    backgroundColor: colors.gallery.paperSubtle,
    borderColor: colors.gallery.hairline,
    borderRadius: 2,
    borderWidth: StyleSheet.hairlineWidth,
    height: 20,
    overflow: 'hidden',
    width: 20,
  },
  pairRow: {
    flexDirection: 'row',
    gap: 14,
    marginBottom: 26,
  },
  pairCol: {
    flex: 1,
  },
  pairPlate: {
    flex: 1,
  },
  pairImageFrame: {
    aspectRatio: 4 / 5,
    backgroundColor: colors.gallery.paperSubtle,
    borderColor: colors.gallery.hairline,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    width: '100%',
  },
  pairCaptionBlock: {
    gap: 3,
    marginTop: 8,
  },
  pairTitle: {
    color: colors.list.inkPrimary,
    fontFamily: typography.family.sansMedium,
    fontSize: 14,
    fontWeight: '600',
    includeFontPadding: false,
    letterSpacing: -0.2,
    lineHeight: 19,
  },
  archivalMonoCompact: {
    // Pure ASCII archival spec ("58 PLATES · 1.1 GB"): crisp JetBrainsMono tabular numerals
    color: colors.list.inkMuted,
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    fontWeight: '400',
    includeFontPadding: false,
    letterSpacing: 0.3,
    lineHeight: 14,
  },
  subtlePinBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderRadius: 10,
    height: 20,
    justifyContent: 'center',
    position: 'absolute',
    right: 8,
    top: 8,
    width: 20,
  },
  moreIconButton: {
    paddingHorizontal: 2,
    paddingVertical: 2,
  },
  loadingMore: {
    marginVertical: spacing[5],
  },
  pressed: {
    opacity: 0.65,
  },
  pressedFrame: {
    transform: [{ scale: 0.985 }],
  },
  pressedFrameReduced: {
    opacity: 0.88,
  },
});
