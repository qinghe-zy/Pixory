import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  groupRepository,
  imageRepository,
  ipRepository,
  isDatabaseSpaceActive,
  runWithDatabaseSpace,
  tagRepository,
  type ImageListItem,
  type IpListItem,
  type PixorySpace,
  type TagUsageItem,
} from '../../database';
import { radius, spacing, typography } from '../../design/tokens';
import { subscribeTaxonomyChanged } from '../../taxonomy';
import { SecureImage } from '../SecureImage';

export type ZineEditorPickerMode = 'replace' | 'fill' | 'add';

export interface ZineEditorAssetPickerPanelProps {
  visible: boolean;
  space: PixorySpace;
  ipId?: number | null;
  initialGroupId?: number | null;
  initialTagId?: number | null;
  mode: ZineEditorPickerMode;
  slotLabel: string;
  activeImageIds: ReadonlyArray<number>;
  /** Optional map of `imageId -> 1-based page numbers` across the book for quiet duplicate badges. */
  bookPageUsageByImageId?: ReadonlyMap<number, ReadonlyArray<number>>;
  /** Optional 1-based page number currently being edited (excluded from "other page" badges). */
  editingPageNumber?: number;
  canAddMore: boolean;
  onPickImage: (image: ImageListItem) => void;
  onClose: () => void;
}

type PickerScopeMode = 'ip' | 'global';

interface PickerGroupChip {
  id: number;
  name: string;
}

const MAX_GROUP_CHIPS = 20;
const MAX_TAG_CHIPS = 16;
const PICKER_SQLITE_PAGE_SIZE = 60;
const PICKER_BATCH_SIZE = 120;

function chunkIds<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) {
    out.push(list.slice(i, i + size));
  }
  return out;
}

/**
 * Darkroom-native asset picker for Zine editing:
 * - Single-row `[本 IP | 全库]` scope switch + compact horizontal IP strip
 * - Compact horizontal group & tag filter pills
 * - Strict unused-first batching (120 images/batch): already-used book images never appear while
 *   unused images remain in scope; batch version switcher (`1/2`) lets users switch back to earlier
 *   batches, and the refresh button hides automatically once all batches are exhausted.
 */
export const ZineEditorAssetPickerPanel = memo(function ZineEditorAssetPickerPanel({
  visible,
  space,
  ipId,
  initialGroupId = null,
  initialTagId = null,
  mode,
  slotLabel,
  activeImageIds,
  bookPageUsageByImageId,
  editingPageNumber,
  canAddMore,
  onPickImage,
  onClose,
}: ZineEditorAssetPickerPanelProps) {
  const defaultScope: PickerScopeMode = ipId != null ? 'ip' : 'global';
  const contextKey = `${space}:${ipId ?? 'global'}:${initialGroupId ?? ''}:${initialTagId ?? ''}`;

  const [syncedContextKey, setSyncedContextKey] = useState(contextKey);
  const [scopeMode, setScopeMode] = useState<PickerScopeMode>(defaultScope);
  const [selectedGlobalIpId, setSelectedGlobalIpId] = useState<number | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(initialGroupId);
  const [selectedTagId, setSelectedTagId] = useState<number | null>(initialTagId);
  const [ips, setIps] = useState<IpListItem[]>([]);
  const [groups, setGroups] = useState<PickerGroupChip[]>([]);
  const [tags, setTags] = useState<TagUsageItem[]>([]);
  const [batches, setBatches] = useState<ImageListItem[][]>([]);
  const [activeBatchIndex, setActiveBatchIndex] = useState(0);
  const [hasMoreFromDb, setHasMoreFromDb] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const queryGenRef = useRef(0);
  const gridScrollRef = useRef<ScrollView | null>(null);
  const plannedIdBatchesRef = useRef<number[][]>([]);
  const usedIdSnapshotRef = useRef<Set<number>>(new Set());

  const isContextSynced = syncedContextKey === contextKey;
  const effectiveScope: PickerScopeMode = isContextSynced
    ? ipId != null
      ? scopeMode
      : 'global'
    : defaultScope;
  const effectiveTargetIpId =
    effectiveScope === 'ip' ? (ipId ?? null) : isContextSynced ? selectedGlobalIpId : null;
  const effectiveGroupId = isContextSynced ? selectedGroupId : initialGroupId;
  const effectiveTagId = isContextSynced ? selectedTagId : initialTagId;

  // Snapshot book-used IDs when picker opens or scope changes (keeps current batch stable while picking)
  const bookUsedIdSet = useMemo(() => {
    const set = new Set<number>(activeImageIds);
    if (bookPageUsageByImageId) {
      for (const [imgId, pages] of bookPageUsageByImageId.entries()) {
        if (pages.length > 0) set.add(imgId);
      }
    }
    return set;
  }, [activeImageIds, bookPageUsageByImageId]);
  usedIdSnapshotRef.current = bookUsedIdSet;

  const images = batches[activeBatchIndex] ?? [];

  useEffect(() => {
    queryGenRef.current += 1;
    plannedIdBatchesRef.current = [];
    setSyncedContextKey(contextKey);
    setScopeMode(ipId != null ? 'ip' : 'global');
    setSelectedGlobalIpId(null);
    setSelectedGroupId(initialGroupId);
    setSelectedTagId(initialTagId);
    setIps([]);
    setGroups([]);
    setTags([]);
    setBatches([]);
    setActiveBatchIndex(0);
    setHasMoreFromDb(false);
    setIsLoadingMore(false);
    setLoadError(null);
    if (!visible) {
      setLoading(false);
    }
  }, [contextKey, initialGroupId, initialTagId, ipId, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    return subscribeTaxonomyChanged(space, () => {
      setRefreshNonce((n) => n + 1);
    });
  }, [space, visible]);

  // Load IP list when browsing global scope
  useEffect(() => {
    if (!visible || !isContextSynced || effectiveScope !== 'global') {
      return;
    }
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      setIps([]);
      return;
    }

    let cancelled = false;
    void runWithDatabaseSpace(space, (db) => ipRepository.findLibraryItems(db))
      .then((list) => {
        if (!cancelled) {
          setIps(list);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIps([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveScope, isContextSynced, refreshNonce, space, visible]);

  // Load groups & tags for active IP (or global top tags)
  useEffect(() => {
    if (!visible || !isContextSynced) return;
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      setGroups([]);
      setTags([]);
      return;
    }

    let cancelled = false;
    setGroups([]);
    setTags([]);
    void runWithDatabaseSpace(space, async (db) => {
      if (effectiveTargetIpId != null) {
        const [ipGroups, ipTags] = await Promise.all([
          groupRepository.findByIpId(db, effectiveTargetIpId),
          tagRepository.findUsageOverviewByIpId(db, effectiveTargetIpId),
        ]);
        return {
          groups: ipGroups.slice(0, MAX_GROUP_CHIPS).map((g) => ({ id: g.id, name: g.name })),
          tags: ipTags
            .filter((t) => t.imageCount > 0)
            .sort((a, b) => b.imageCount - a.imageCount)
            .slice(0, MAX_TAG_CHIPS),
        };
      }
      const allTags = await tagRepository.findUsageOverview(db);
      return {
        groups: [],
        tags: allTags
          .filter((t) => t.imageCount > 0)
          .sort((a, b) => b.imageCount - a.imageCount)
          .slice(0, MAX_TAG_CHIPS),
      };
    })
      .then((res) => {
        if (!cancelled) {
          setGroups(res.groups);
          setTags(res.tags);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGroups([]);
          setTags([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveTargetIpId, isContextSynced, refreshNonce, space, visible]);

  const hydrateIdBatch = useCallback(
    async (ids: number[]): Promise<ImageListItem[]> => {
      if (ids.length === 0) return [];
      const fetched: ImageListItem[] = [];
      for (let offset = 0; offset < ids.length; offset += PICKER_SQLITE_PAGE_SIZE) {
        const slice = ids.slice(offset, offset + PICKER_SQLITE_PAGE_SIZE);
        const rows = await runWithDatabaseSpace(space, (db) =>
          imageRepository.findByIds(db, slice, { mediaType: 'image' }),
        );
        fetched.push(...rows);
      }
      const byId = new Map(fetched.map((it) => [it.id, it]));
      const ordered: ImageListItem[] = [];
      for (const id of ids) {
        const item = byId.get(id);
        if (item) ordered.push(item);
      }
      return ordered;
    },
    [space],
  );

  // Load full lightweight ID pool, strictly partition unused batches before used batches, and hydrate batch #1
  useEffect(() => {
    if (!visible || !isContextSynced) return;
    if (
      space === 'personal' &&
      typeof isDatabaseSpaceActive === 'function' &&
      !isDatabaseSpaceActive('personal')
    ) {
      plannedIdBatchesRef.current = [];
      setBatches([]);
      setActiveBatchIndex(0);
      setLoadError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const gen = queryGenRef.current + 1;
    queryGenRef.current = gen;
    plannedIdBatchesRef.current = [];
    setLoading(true);
    setIsLoadingMore(false);
    setHasMoreFromDb(false);
    setLoadError(null);

    void (async () => {
      const allIds = await runWithDatabaseSpace(space, (db) =>
        imageRepository.findFilteredMediaIds(db, {
          ipId: effectiveTargetIpId != null ? effectiveTargetIpId : undefined,
          groupIds: effectiveGroupId != null ? [effectiveGroupId] : undefined,
          tagIds: effectiveTagId != null ? [effectiveTagId] : undefined,
          mediaType: 'image',
          orderBy: 'createdAtDesc',
        }),
      );
      if (cancelled || queryGenRef.current !== gen) return;

      const usedSet = usedIdSnapshotRef.current;
      const unusedIds: number[] = [];
      const usedIds: number[] = [];
      for (const id of allIds) {
        if (usedSet.has(id)) {
          usedIds.push(id);
        } else {
          unusedIds.push(id);
        }
      }

      // Strictly separate unused batches from used batches:
      // While unused images remain, zero already-used images appear in that batch!
      const plannedBatches = [
        ...chunkIds(unusedIds, PICKER_BATCH_SIZE),
        ...chunkIds(usedIds, PICKER_BATCH_SIZE),
      ];
      plannedIdBatchesRef.current = plannedBatches;

      if (plannedBatches.length === 0) {
        setBatches([]);
        setActiveBatchIndex(0);
        setHasMoreFromDb(false);
        setLoading(false);
        return;
      }

      const firstBatchItems = await hydrateIdBatch(plannedBatches[0]);
      if (cancelled || queryGenRef.current !== gen) return;

      setBatches([firstBatchItems]);
      setActiveBatchIndex(0);
      setHasMoreFromDb(plannedBatches.length > 1);
      setLoading(false);
    })().catch((err) => {
      if (!cancelled && queryGenRef.current === gen) {
        plannedIdBatchesRef.current = [];
        setBatches([]);
        setActiveBatchIndex(0);
        setHasMoreFromDb(false);
        setLoadError(err instanceof Error ? err.message : '读取素材失败');
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    effectiveGroupId,
    effectiveTagId,
    effectiveTargetIpId,
    hydrateIdBatch,
    isContextSynced,
    refreshNonce,
    space,
    visible,
  ]);

  const activeOrderById = useMemo(() => {
    const map = new Map<number, number>();
    activeImageIds.forEach((id, idx) => {
      if (!map.has(id)) {
        map.set(id, idx + 1);
      }
    });
    return map;
  }, [activeImageIds]);

  const handleScopeChange = useCallback((nextScope: PickerScopeMode) => {
    void Haptics.selectionAsync().catch(() => undefined);
    setScopeMode(nextScope);
    setSelectedGlobalIpId(null);
    setSelectedGroupId(null);
    setSelectedTagId(null);
  }, []);

  const handlePullNextBatch = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (loading || isLoadingMore) return;
    const nextBatchIdx = batches.length;
    const nextIds = plannedIdBatchesRef.current[nextBatchIdx];
    if (!nextIds || nextIds.length === 0) {
      setHasMoreFromDb(false);
      return;
    }
    const gen = queryGenRef.current;
    setIsLoadingMore(true);
    void hydrateIdBatch(nextIds)
      .then((items) => {
        if (queryGenRef.current !== gen) return;
        setBatches((prev) => {
          const next = [...prev, items];
          setActiveBatchIndex(next.length - 1);
          setHasMoreFromDb(next.length < plannedIdBatchesRef.current.length);
          return next;
        });
        gridScrollRef.current?.scrollTo({ y: 0, animated: false });
      })
      .catch(() => undefined)
      .finally(() => {
        if (queryGenRef.current === gen) {
          setIsLoadingMore(false);
        }
      });
  }, [batches.length, hydrateIdBatch, isLoadingMore, loading]);

  const handleStepBatchVersion = useCallback(
    (delta: -1 | 1) => {
      if (batches.length <= 1) return;
      void Haptics.selectionAsync().catch(() => undefined);
      setActiveBatchIndex((cur) => {
        const next = cur + delta;
        if (next < 0) return batches.length - 1;
        if (next >= batches.length) return 0;
        return next;
      });
      gridScrollRef.current?.scrollTo({ y: 0, animated: false });
    },
    [batches.length],
  );

  const renderItem = useCallback(
    ({ item }: { item: ImageListItem }) => {
      const displayUri =
        item.thumbnailFileUri || item.coverThumbnailFileUri || item.originalFileUri || '';
      const activeOrdinal = activeOrderById.get(item.id) ?? null;
      const isActive = activeOrdinal != null;
      const isBlockedByCap = mode === 'add' && !isActive && !canAddMore;
      const otherPages =
        !isActive && bookPageUsageByImageId
          ? (bookPageUsageByImageId.get(item.id) ?? []).filter((pNum) => pNum !== editingPageNumber)
          : [];
      const usedElsewhereLabel =
        otherPages.length === 1
          ? `P.${String(otherPages[0]).padStart(2, '0')}`
          : otherPages.length > 1
            ? `已用·${otherPages.length}`
            : null;

      return (
        <Pressable
          accessibilityLabel={`${item.originalFilename || '图片素材'}${isActive ? `，已选用第 ${activeOrdinal} 张` : usedElsewhereLabel ? `，本册 ${usedElsewhereLabel} 已使用` : ''}`}
          accessibilityRole="button"
          accessibilityState={{ disabled: isBlockedByCap, selected: isActive }}
          disabled={isBlockedByCap}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            onPickImage(item);
          }}
          style={({ pressed }) => [
            styles.gridCell,
            isActive && styles.gridCellActive,
            isBlockedByCap && styles.gridCellDimmed,
            pressed && !isBlockedByCap && styles.pressed,
          ]}
        >
          {displayUri ? (
            <SecureImage
              contentFit="cover"
              recyclingKey={`zine-picker-${space}-${item.id}`}
              space={space}
              style={StyleSheet.absoluteFill}
              transition={0}
              uri={displayUri}
            />
          ) : null}
          {isActive ? (
            <View style={styles.activeScrim}>
              <View style={styles.ordinalBadge}>
                <Text style={styles.ordinalText}>
                  {String(activeOrdinal).padStart(2, '0')}
                </Text>
              </View>
            </View>
          ) : usedElsewhereLabel ? (
            <View pointerEvents="none" style={styles.usedElsewhereBadge}>
              <Text style={styles.usedElsewhereText}>{usedElsewhereLabel}</Text>
            </View>
          ) : null}
        </Pressable>
      );
    },
    [activeOrderById, bookPageUsageByImageId, canAddMore, editingPageNumber, mode, onPickImage, space],
  );

  if (!visible) return null;

  const hasSubFilters = groups.length > 0 || tags.length > 0;
  const hasActiveSubFilter = effectiveGroupId != null || effectiveTagId != null;

  return (
    <View style={styles.panel}>
      {/* Compact single-row header */}
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <View style={styles.modeDot} />
          <Text numberOfLines={1} style={styles.headerTitle}>
            {slotLabel}
          </Text>
          {loading && images.length > 0 ? (
            <ActivityIndicator color="rgba(244,244,242,0.68)" size="small" />
          ) : null}
        </View>

        <View style={styles.headerRight}>
          {batches.length > 1 ? (
            <View style={styles.batchVersionGroup}>
              <Pressable
                accessibilityLabel="上一批图片"
                hitSlop={6}
                onPress={() => handleStepBatchVersion(-1)}
                style={({ pressed }) => [styles.batchStepBtn, pressed && styles.pressed]}
              >
                <Ionicons color="rgba(244,244,242,0.72)" name="chevron-back" size={12} />
              </Pressable>
              <Text style={styles.batchVersionText}>
                {`${activeBatchIndex + 1}/${batches.length}`}
              </Text>
              <Pressable
                accessibilityLabel="下一批图片"
                hitSlop={6}
                onPress={() => handleStepBatchVersion(1)}
                style={({ pressed }) => [styles.batchStepBtn, pressed && styles.pressed]}
              >
                <Ionicons color="rgba(244,244,242,0.72)" name="chevron-forward" size={12} />
              </Pressable>
            </View>
          ) : null}

          {hasMoreFromDb ? (
            <Pressable
              accessibilityLabel="换一批新图片"
              disabled={isLoadingMore || loading}
              hitSlop={6}
              onPress={handlePullNextBatch}
              style={({ pressed }) => [styles.refreshBatchBtn, pressed && styles.pressed]}
            >
              {isLoadingMore ? (
                <ActivityIndicator color="#F4F4F2" size="small" />
              ) : (
                <Ionicons color="#F4F4F2" name="refresh-outline" size={13} />
              )}
            </Pressable>
          ) : null}

          {ipId != null ? (
            <View style={styles.scopeSegmented}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: effectiveScope === 'ip' }}
                onPress={() => handleScopeChange('ip')}
                style={[
                  styles.scopePill,
                  effectiveScope === 'ip' && styles.scopePillActive,
                ]}
              >
                <Text
                  style={[
                    styles.scopeText,
                    effectiveScope === 'ip' && styles.scopeTextActive,
                  ]}
                >
                  本 IP
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: effectiveScope === 'global' }}
                onPress={() => handleScopeChange('global')}
                style={[
                  styles.scopePill,
                  effectiveScope === 'global' && styles.scopePillActive,
                ]}
              >
                <Text
                  style={[
                    styles.scopeText,
                    effectiveScope === 'global' && styles.scopeTextActive,
                  ]}
                >
                  全库
                </Text>
              </Pressable>
            </View>
          ) : null}

          <Pressable
            accessibilityLabel="收起选图列表"
            hitSlop={8}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <Ionicons color="rgba(244,244,242,0.65)" name="chevron-up" size={16} />
          </Pressable>
        </View>
      </View>

      {/* Horizontal IP selector strip when in global scope */}
      {effectiveScope === 'global' && ips.length > 0 ? (
        <ScrollView
          contentContainerStyle={styles.chipRow}
          horizontal
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
        >
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setSelectedGlobalIpId(null);
              setSelectedGroupId(null);
              setSelectedTagId(null);
            }}
            style={[
              styles.filterChip,
              selectedGlobalIpId == null && styles.filterChipActive,
            ]}
          >
            <Text
              style={[
                styles.filterChipText,
                selectedGlobalIpId == null && styles.filterChipTextActive,
              ]}
            >
              全部 IP
            </Text>
          </Pressable>
          {ips.map((ip) => {
            const active = selectedGlobalIpId === ip.id;
            return (
              <Pressable
                key={`ip-${ip.id}`}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setSelectedGlobalIpId((cur) => (cur === ip.id ? null : ip.id));
                  setSelectedGroupId(null);
                  setSelectedTagId(null);
                }}
                style={[styles.filterChip, active && styles.filterChipActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.filterChipText, active && styles.filterChipTextActive]}
                >
                  {ip.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Compact group & tag quick filter chips */}
      {hasSubFilters ? (
        <ScrollView
          contentContainerStyle={styles.chipRow}
          horizontal
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
        >
          <Pressable
            onPress={() => {
              setSelectedGroupId(null);
              setSelectedTagId(null);
            }}
            style={[styles.subChip, !hasActiveSubFilter && styles.subChipActive]}
          >
            <Text style={[styles.subChipText, !hasActiveSubFilter && styles.subChipTextActive]}>
              全部
            </Text>
          </Pressable>
          {groups.map((g) => {
            const active = effectiveGroupId === g.id;
            return (
              <Pressable
                key={`grp-${g.id}`}
                onPress={() => setSelectedGroupId((cur) => (cur === g.id ? null : g.id))}
                style={[styles.subChip, active && styles.subChipActive]}
              >
                <Ionicons
                  color={active ? '#141417' : 'rgba(244,244,242,0.52)'}
                  name="folder-outline"
                  size={10}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.subChipText, active && styles.subChipTextActive]}
                >
                  {g.name}
                </Text>
              </Pressable>
            );
          })}
          {tags.map((t) => {
            const active = effectiveTagId === t.id;
            return (
              <Pressable
                key={`tag-${t.id}`}
                onPress={() => setSelectedTagId((cur) => (cur === t.id ? null : t.id))}
                style={[styles.subChip, active && styles.subChipActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.subChipText, active && styles.subChipTextActive]}
                >
                  #{t.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Virtualized 4-column darkroom thumbnail grid */}
      {loading && images.length === 0 ? (
        <View style={styles.stateBox}>
          <ActivityIndicator color="rgba(244,244,242,0.7)" size="small" />
          <Text style={styles.stateText}>正在加载图片素材…</Text>
        </View>
      ) : loadError && images.length === 0 ? (
        <View style={styles.stateBox}>
          <Text style={styles.stateText}>{loadError}</Text>
          <Pressable
            onPress={() => setRefreshNonce((n) => n + 1)}
            style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.retryText}>重试</Text>
          </Pressable>
        </View>
      ) : images.length === 0 ? (
        <View style={styles.stateBox}>
          <Text style={styles.stateText}>
            {hasActiveSubFilter ? '当前筛选下暂无图片' : '暂无可选图片素材'}
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.gridContent}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          ref={gridScrollRef}
          showsVerticalScrollIndicator={false}
          style={styles.gridList}
        >
          <View style={styles.gridWrap}>
            {images.map((item) => (
              <View key={item.id} style={styles.gridCellSlot}>
                {renderItem({ item })}
              </View>
            ))}
          </View>
          {hasMoreFromDb ? (
            <Pressable
              accessibilityLabel="拉取下一批图片素材"
              disabled={isLoadingMore || loading}
              onPress={handlePullNextBatch}
              style={({ pressed }) => [styles.loadMoreBtn, pressed && styles.pressed]}
            >
              <Text style={styles.loadMoreText}>
                {isLoadingMore ? '正在拉取下一批…' : '拉取下一批新图'}
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  panel: {
    backgroundColor: '#1A1A1F',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
    padding: 10,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minWidth: 0,
  },
  modeDot: {
    backgroundColor: '#F4F4F2',
    borderRadius: 99,
    height: 5,
    width: 5,
  },
  headerTitle: {
    color: '#F4F4F2',
    flexShrink: 1,
    fontFamily: typography.family.sansMedium,
    fontSize: 12,
    includeFontPadding: false,
  },
  headerRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  batchVersionGroup: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 2,
    height: 22,
    paddingHorizontal: 3,
  },
  batchStepBtn: {
    alignItems: 'center',
    height: 20,
    justifyContent: 'center',
    width: 18,
  },
  batchVersionText: {
    color: 'rgba(244, 244, 242, 0.84)',
    fontFamily: typography.family.numeric,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    paddingHorizontal: 2,
  },
  refreshBatchBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  scopeSegmented: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    padding: 2,
  },
  scopePill: {
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scopePillActive: {
    backgroundColor: '#F4F4F2',
  },
  scopeText: {
    color: 'rgba(244, 244, 242, 0.64)',
    fontFamily: typography.family.sans,
    fontSize: 10.5,
    includeFontPadding: false,
  },
  scopeTextActive: {
    color: '#141417',
    fontFamily: typography.family.sansMedium,
  },
  closeBtn: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  chipRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 1,
  },
  filterChip: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 132,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  filterChipActive: {
    backgroundColor: '#F4F4F2',
    borderColor: '#F4F4F2',
  },
  filterChipText: {
    color: 'rgba(244, 244, 242, 0.72)',
    fontFamily: typography.family.sans,
    fontSize: 11,
    includeFontPadding: false,
  },
  filterChipTextActive: {
    color: '#141417',
    fontFamily: typography.family.sansMedium,
  },
  subChip: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    maxWidth: 120,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  subChipActive: {
    backgroundColor: 'rgba(244, 244, 242, 0.90)',
    borderColor: 'rgba(244, 244, 242, 0.90)',
  },
  subChipText: {
    color: 'rgba(244, 244, 242, 0.62)',
    fontFamily: typography.family.sans,
    fontSize: 10.5,
    includeFontPadding: false,
  },
  subChipTextActive: {
    color: '#141417',
    fontFamily: typography.family.sansMedium,
  },
  gridList: {
    maxHeight: 308,
  },
  gridContent: {
    gap: 8,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  gridCellSlot: {
    width: '23.4%',
  },
  gridCell: {
    aspectRatio: 1,
    backgroundColor: '#232329',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  loadMoreBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 7,
  },
  loadMoreText: {
    color: 'rgba(244, 244, 242, 0.72)',
    fontFamily: typography.family.sans,
    fontSize: 11,
    includeFontPadding: false,
  },
  gridCellActive: {
    borderColor: '#F4F4F2',
    borderWidth: 1.5,
  },
  gridCellDimmed: {
    opacity: 0.34,
  },
  activeScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(12, 12, 15, 0.28)',
    padding: 4,
  },
  ordinalBadge: {
    alignItems: 'center',
    alignSelf: 'flex-end',
    backgroundColor: '#F4F4F2',
    borderRadius: 4,
    minWidth: 18,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  ordinalText: {
    color: '#141417',
    fontFamily: typography.family.numeric,
    fontSize: 9.5,
    fontWeight: '700',
    includeFontPadding: false,
  },
  usedElsewhereBadge: {
    backgroundColor: 'rgba(14, 15, 18, 0.62)',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
    paddingVertical: 1.5,
    position: 'absolute',
    right: 3,
    top: 3,
  },
  usedElsewhereText: {
    color: 'rgba(244, 244, 242, 0.90)',
    fontFamily: typography.family.numeric,
    fontSize: 8.5,
    includeFontPadding: false,
    letterSpacing: 0.2,
  },
  stateBox: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: spacing[5],
  },
  stateText: {
    color: 'rgba(244, 244, 242, 0.56)',
    fontFamily: typography.family.sans,
    fontSize: 12,
    includeFontPadding: false,
  },
  retryBtn: {
    borderColor: 'rgba(244, 244, 242, 0.28)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  retryText: {
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
    includeFontPadding: false,
  },
  pressed: {
    opacity: 0.72,
  },
});
