import { Feather, Ionicons, MaterialIcons } from '@expo/vector-icons';
import { memo, useCallback, useMemo, type ReactNode } from 'react';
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

import { resolvePersonalCoverBlurRadius } from '../../constants/privacy';
import type {
  IpExhibitionMeta,
  IpLibraryFilter,
  IpListItem,
  IpSortOrder,
  PixorySpace,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { useStableTopInset } from '../../hooks/useStableTopInset';
import { formatFileSize, formatUpdatedLabel, getIpInitials } from '../../utils/formatters';
import { HomeEmptyState } from '../HomeEmptyState';
import { HomeGallerySkeleton } from './HomeGallerySkeleton';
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
  space: PixorySpace;
  onOpenIp: (ipId: number) => void;
  onOptionsPress: (ip: IpListItem, pageX: number, pageY: number) => void;
}

const EditorialPlate = memo(function EditorialPlate({
  ip,
  meta,
  variant,
  isFirst = false,
  space,
  onOpenIp,
  onOptionsPress,
}: EditorialPlateProps) {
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

  const handleLongPress = (e: { nativeEvent: { pageX: number; pageY: number } }) => {
    onOptionsPress(ip, e.nativeEvent.pageX, e.nativeEvent.pageY);
  };

  if (variant === 'feature') {
    return (
      <View style={[styles.featurePlate, isFirst && styles.featurePlateFirst]}>
        <Pressable
          accessibilityLabel={`进入 ${ip.name}，共 ${totalCount} 项`}
          accessibilityRole="button"
          onLongPress={handleLongPress}
          onPress={() => onOpenIp(ip.id)}
          style={({ pressed }) => [styles.featureImageFrame, pressed && styles.pressedFrame]}
        >
          {ip.coverThumbnailFileUri ? (
            <SecureImage
              blurRadius={coverBlurRadius}
              contentFit="cover"
              decodeFormat="rgb"
              decodeTargetSize={decodeSize}
              priority={isFirst ? 'high' : 'normal'}
              recyclingKey={`gallery-home-f-${space}-${ip.id}:${ip.coverThumbnailFileUri}`}
              space={space}
              style={StyleSheet.absoluteFill}
              uri={ip.coverThumbnailFileUri}
            />
          ) : (
            <View style={styles.fallbackCanvas}>
              <Text style={styles.fallbackInitials}>{getIpInitials(ip.name)}</Text>
            </View>
          )}
          {ip.isPinned ? (
            <View pointerEvents="none" style={styles.subtlePinBadge}>
              <MaterialIcons color={colors.gallery.inkPrimary} name="push-pin" size={11} />
            </View>
          ) : null}
        </Pressable>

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
              onPress={() => onOpenIp(ip.id)}
              style={styles.captionTitleHit}
            >
              <Text numberOfLines={1} style={styles.featureTitle}>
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
              {`${totalCount} 项 · ${formatFileSize(ip.totalBytes)} · ${formatUpdatedLabel(ip.updatedAt)}`}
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
      <Pressable
        accessibilityLabel={`进入 ${ip.name}，共 ${totalCount} 项`}
        accessibilityRole="button"
        onLongPress={handleLongPress}
        onPress={() => onOpenIp(ip.id)}
        style={({ pressed }) => [styles.pairImageFrame, pressed && styles.pressedFrame]}
      >
        {ip.coverThumbnailFileUri ? (
          <SecureImage
            blurRadius={coverBlurRadius}
            contentFit="cover"
            decodeFormat="rgb"
            decodeTargetSize={decodeSize}
            recyclingKey={`gallery-home-p-${space}-${ip.id}:${ip.coverThumbnailFileUri}`}
            space={space}
            style={StyleSheet.absoluteFill}
            uri={ip.coverThumbnailFileUri}
          />
        ) : (
          <View style={styles.fallbackCanvas}>
            <Text style={[styles.fallbackInitials, { fontSize: 22 }]}>{getIpInitials(ip.name)}</Text>
          </View>
        )}
        {ip.isPinned ? (
          <View pointerEvents="none" style={styles.subtlePinBadge}>
            <MaterialIcons color={colors.gallery.inkPrimary} name="push-pin" size={10} />
          </View>
        ) : null}
      </Pressable>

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
            onPress={() => onOpenIp(ip.id)}
            style={styles.captionTitleHit}
          >
            <Text numberOfLines={1} style={styles.pairTitle}>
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
          {`${totalCount} 项 · ${formatFileSize(ip.totalBytes)}`}
        </Text>
      </View>
    </View>
  );
});

/**
 * Achromatic architectural gallery home screen ("画廊模式").
 * UI stays completely color-neutral so the user's artwork carries 100% of the visual chroma.
 */
export function HomeGallerySpreadView({
  items,
  exhibitionMetaById,
  space,
  isActive,
  isLoading,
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
  onOpenDiptych,
  onOpenNeedsOrganizing,
  onDismissNeedsPanel,
  onOpenIp,
  onOptionsPress,
  onLoadMore,
  onReload,
}: HomeGallerySpreadViewProps) {
  const stableTopInset = useStableTopInset();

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
              accessibilityLabel="双联对页画册"
              accessibilityRole="button"
              hitSlop={8}
              onPress={onOpenDiptych}
              style={({ pressed }) => [styles.iconActionButton, pressed && styles.pressed]}
            >
              <Feather color={colors.gallery.inkPrimary} name="columns" size={17} />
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
              <Text numberOfLines={1} style={styles.needsStripText}>
                {needsOrganizingCount} 项素材待归档整理
              </Text>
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
    [exhibitionMetaById, onOpenIp, onOptionsPress, space],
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
            <HomeGallerySkeleton active={isActive} />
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
}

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
    ...typography.textStyles.galleryTitle,
    fontSize: 26,
    fontWeight: '600',
    letterSpacing: -0.6,
    lineHeight: 30,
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
    fontSize: 13,
    fontWeight: '500',
  },
  filterTabTextActive: {
    color: colors.gallery.inkPrimary,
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
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  needsStripText: {
    color: colors.gallery.inkSecondary,
    flex: 1,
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
    ...typography.textStyles.galleryTitle,
    fontSize: 19,
    lineHeight: 24,
  },
  featureDescription: {
    color: colors.gallery.inkSecondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  featureArchivalRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  archivalMono: {
    ...typography.textStyles.galleryMono,
    color: colors.gallery.inkMuted,
    flex: 1,
    fontSize: 11,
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
    color: colors.gallery.inkPrimary,
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 19,
  },
  archivalMonoCompact: {
    ...typography.textStyles.galleryMono,
    color: colors.gallery.inkMuted,
    fontSize: 10.5,
    lineHeight: 14,
  },
  fallbackCanvas: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  fallbackInitials: {
    color: colors.gallery.inkMuted,
    fontSize: 32,
    fontWeight: '500',
    letterSpacing: 1,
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
    opacity: 0.9,
  },
});
