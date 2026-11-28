import { Ionicons } from '@expo/vector-icons';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageListItem, PixorySpace } from '../database';
import { colors, metrics, radius, rhythm, shadows, spacing, typography } from '../design/tokens';
import { InWindowModal as Modal } from './InWindowModal';
import { useMediaCursorCollection } from '../hooks/useMediaCursorCollection';
import {
  getMoodboardTemplateDefinition,
  migrateMoodboardSlots,
  MOODBOARD_TEMPLATES,
  resolveDefaultMoodboardTemplate,
  resolveEffectiveSlotUris,
  type CollectionMoodboardConfig,
  type MoodboardLayoutNode,
  type MoodboardTemplateDefinition,
  type MoodboardTemplateId,
} from '../utils/moodboardTemplates';
import { MoodboardCollageCanvas, MoodboardHeroOverlay } from './CollectionMoodboardHeader';
import { PersonalStealthCurtain } from './PersonalStealthCurtain';
import { SecureImage } from './SecureImage';

export interface MoodboardEditorModalProps {
  visible: boolean;
  space: PixorySpace;
  targetType: 'group' | 'tag';
  targetId: number;
  refreshToken?: number;
  title: string;
  imageCount: number;
  videoCount: number;
  initialConfig: CollectionMoodboardConfig | null;
  initialScopedUriMap: ReadonlyMap<number, string>;
  fallbackUris: readonly string[];
  onClose: () => void;
  onSave: (config: CollectionMoodboardConfig, uriMap: ReadonlyMap<number, string>) => Promise<void>;
  onReset: () => Promise<void>;
}

const COUNT_FILTERS: ReadonlyArray<{ key: 0 | 1 | 2 | 3 | 4; label: string }> = [
  { key: 0, label: '全部' },
  { key: 1, label: '1 张' },
  { key: 2, label: '2 张' },
  { key: 3, label: '3 张' },
  { key: 4, label: '4 张' },
];

function resolveCandidatePreviewUri(item: ImageListItem): string | null {
  const cover = item.coverThumbnailFileUri?.trim();
  if (cover) {
    return cover;
  }
  const thumb = item.thumbnailFileUri?.trim();
  if (thumb) {
    return thumb;
  }
  if (item.mediaType === 'video') {
    return null;
  }
  const orig = item.originalFileUri?.trim();
  return orig || null;
}

function areSlotsEqual(a: readonly (number | null)[], b: readonly (number | null)[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if ((a[i] ?? null) !== (b[i] ?? null)) {
      return false;
    }
  }
  return true;
}

function renderWireframeNode(node: MoodboardLayoutNode, selected: boolean, key: string): ReactNode {
  if (node.type === 'slot') {
    return (
      <View
        key={key}
        style={[
          selected ? styles.wireBlockActive : styles.wireBlock,
          node.flex != null ? { flex: node.flex } : undefined,
        ]}
      />
    );
  }
  const baseStyle = node.type === 'row' ? styles.wireRow : styles.wireCol;
  return (
    <View key={key} style={[baseStyle, styles.wireFlex, node.flex != null ? { flex: node.flex } : undefined]}>
      {node.children.map((child, idx) => renderWireframeNode(child, selected, `${key}-${idx}`))}
    </View>
  );
}

const TemplateWireframeIcon = memo(function TemplateWireframeIcon({
  templateId,
  selected,
}: {
  templateId: MoodboardTemplateId;
  selected: boolean;
}) {
  const def = getMoodboardTemplateDefinition(templateId);

  return (
    <View style={styles.wireCanvas}>
      {renderWireframeNode(def.layout, selected, def.id)}
    </View>
  );
});

const CandidateAssetCell = memo(function CandidateAssetCell({
  item,
  size,
  space,
  slotBadge,
  isInActiveSlot,
  onPress,
}: {
  item: ImageListItem;
  size: number;
  space: PixorySpace;
  slotBadge: string | null;
  isInActiveSlot: boolean;
  onPress: (asset: ImageListItem) => void;
}) {
  const uri = resolveCandidatePreviewUri(item);
  return (
    <Pressable
      accessibilityLabel={`选择素材 ${item.originalFilename}${slotBadge ? `，当前位于${slotBadge}` : ''}`}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(slotBadge) }}
      onPress={() => onPress(item)}
      style={({ pressed }) => [
        styles.candidateTile,
        { height: size, width: size },
        Boolean(slotBadge) && styles.candidateTileAssigned,
        isInActiveSlot && styles.candidateTileCurrent,
        pressed && styles.pressed,
      ]}
    >
      {uri ? (
        <SecureImage contentFit="cover" recyclingKey={`moodboard-pick-${item.id}`} space={space} style={styles.coverFill} uri={uri} />
      ) : (
        <View style={styles.candidateMissingThumb}>
          <Ionicons
            color={colors.text.secondary}
            name={item.mediaType === 'video' ? 'videocam-outline' : 'image-outline'}
            size={metrics.iconSizeMd}
          />
        </View>
      )}
      {item.mediaType === 'video' ? (
        <View pointerEvents="none" style={styles.videoBadge}>
          <Ionicons color={colors.text.inverse} name="play" size={10} />
        </View>
      ) : null}
      {slotBadge ? (
        <View pointerEvents="none" style={[styles.slotAssignPill, isInActiveSlot && styles.slotAssignPillCurrent]}>
          <Text style={styles.slotAssignPillText}>{slotBadge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
});

export const MoodboardEditorModal = memo(function MoodboardEditorModal({
  visible,
  space,
  targetType,
  targetId,
  refreshToken = 0,
  title,
  imageCount,
  videoCount,
  initialConfig,
  initialScopedUriMap,
  fallbackUris,
  onClose,
  onSave,
  onReset,
}: MoodboardEditorModalProps) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const [selectedCountFilter, setSelectedCountFilter] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [templateId, setTemplateId] = useState<MoodboardTemplateId>('triptych-left');
  const [slotAssetIds, setSlotAssetIds] = useState<Array<number | null>>([null, null, null]);
  const [activeSlotIndex, setActiveSlotIndex] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [modalErrorMessage, setModalErrorMessage] = useState<string | null>(null);
  const [loadMoreErrorMessage, setLoadMoreErrorMessage] = useState<string | null>(null);
  const rememberedSlotsRef = useRef<Array<number | null>>([]);
  const [liveUriMap, setLiveUriMap] = useState<Map<number, string>>(() => new Map());
  const wasVisibleRef = useRef(false);
  const sessionScopeRef = useRef('');
  const initialDraftSnapshotRef = useRef<{ templateId: MoodboardTemplateId; slotAssetIds: Array<number | null> }>({
    templateId: 'triptych-left',
    slotAssetIds: [null, null, null],
  });

  const mediaRequest = useMemo(
    () => ({
      ...(targetType === 'group' ? { groupId: targetId } : { tagId: targetId }),
      mediaType: 'all' as const,
      orderBy: 'createdAtDesc' as const,
    }),
    [targetId, targetType],
  );

  const handleCandidateLoadMoreError = useCallback((error: unknown) => {
    setLoadMoreErrorMessage(error instanceof Error ? error.message : '加载更多失败');
  }, []);

  const candidates = useMediaCursorCollection({
    enabled: visible && targetId > 0,
    formatError: (error) => (error instanceof Error ? `读取可选素材失败：${error.message}` : '读取可选素材失败'),
    onLoadMoreError: handleCandidateLoadMoreError,
    pageSize: 48,
    request: mediaRequest,
    requestKey: JSON.stringify(['MoodboardEditorModal', space, targetType, targetId, visible, refreshToken]),
    space,
  });

  useEffect(() => {
    const scopeKey = `${space}:${targetType}:${targetId}`;
    const justOpened = visible && !wasVisibleRef.current;
    const scopeChangedWhileVisible = visible && sessionScopeRef.current !== scopeKey;
    wasVisibleRef.current = visible;
    if (!justOpened && !scopeChangedWhileVisible) {
      return;
    }
    sessionScopeRef.current = scopeKey;

    const baseTemplate = initialConfig?.templateId ?? resolveDefaultMoodboardTemplate(fallbackUris.length);
    const def = getMoodboardTemplateDefinition(baseTemplate);
    // Prune deleted/out-of-scope asset IDs absent from initialScopedUriMap so zombie slots stay fillable
    const initialSlots = Array.from({ length: def.slotCount }, (_, i) => {
      const candidateId = initialConfig?.slotAssetIds[i] ?? null;
      return candidateId != null && initialScopedUriMap.has(candidateId) ? candidateId : null;
    });
    initialDraftSnapshotRef.current = { templateId: baseTemplate, slotAssetIds: [...initialSlots] };
    setTemplateId(baseTemplate);
    setSlotAssetIds(initialSlots);
    setSelectedCountFilter(0);
    setActiveSlotIndex(0);
    setIsSaving(false);
    setModalErrorMessage(null);
    setLoadMoreErrorMessage(null);
    rememberedSlotsRef.current = [...initialSlots];
    setLiveUriMap(new Map(initialScopedUriMap));
  }, [fallbackUris.length, initialConfig, initialScopedUriMap, space, targetId, targetType, visible]);

  useEffect(() => {
    if (!visible || candidates.items.length === 0) {
      return;
    }
    setLiveUriMap((prev) => {
      let mutated = false;
      const next = new Map(prev);
      for (const item of candidates.items) {
        const uri = resolveCandidatePreviewUri(item);
        if (uri && next.get(item.id) !== uri) {
          next.set(item.id, uri);
          mutated = true;
        }
      }
      return mutated ? next : prev;
    });
  }, [candidates.items, visible]);

  const currentDef = getMoodboardTemplateDefinition(templateId);

  const filteredTemplates = useMemo<readonly MoodboardTemplateDefinition[]>(
    () =>
      selectedCountFilter === 0
        ? MOODBOARD_TEMPLATES
        : MOODBOARD_TEMPLATES.filter((t) => t.slotCount === selectedCountFilter),
    [selectedCountFilter],
  );

  const previewResolved = useMemo(
    () =>
      resolveEffectiveSlotUris(
        { templateId, slotAssetIds },
        liveUriMap,
        [], // Editor leaves unassigned slots visibly empty until picked or auto-filled
      ),
    [liveUriMap, slotAssetIds, templateId],
  );

  const isDirty = useMemo(
    () =>
      templateId !== initialDraftSnapshotRef.current.templateId ||
      !areSlotsEqual(slotAssetIds, initialDraftSnapshotRef.current.slotAssetIds),
    [slotAssetIds, templateId],
  );

  const handleAttemptClose = useCallback(() => {
    if (isSaving) {
      return;
    }
    if (!isDirty) {
      onClose();
      return;
    }
    Alert.alert('放弃未保存的拼图修改？', '退出后当前所选模板与位置将不会保存。', [
      { text: '继续编辑', style: 'cancel' },
      { text: '放弃修改', style: 'destructive', onPress: onClose },
    ]);
  }, [isDirty, isSaving, onClose]);

  const handleSelectTemplate = useCallback(
    (nextTemplateId: MoodboardTemplateId) => {
      setModalErrorMessage(null);
      if (nextTemplateId === templateId) {
        return;
      }
      rememberedSlotsRef.current = slotAssetIds.map((v, idx) => v ?? rememberedSlotsRef.current[idx] ?? null);
      const migrated = migrateMoodboardSlots(slotAssetIds, nextTemplateId, rememberedSlotsRef.current);
      setTemplateId(nextTemplateId);
      setSlotAssetIds(migrated);
      setActiveSlotIndex((prev) => Math.min(prev, migrated.length - 1));
    },
    [slotAssetIds, templateId],
  );

  const handleClearSlot = useCallback((slotIndex: number) => {
    setModalErrorMessage(null);
    setSlotAssetIds((prev) => {
      const next = [...prev];
      next[slotIndex] = null;
      return next;
    });
    setActiveSlotIndex(slotIndex);
  }, []);

  const hasUsableCandidate = useMemo(
    () => candidates.items.some((item) => resolveCandidatePreviewUri(item) != null),
    [candidates.items],
  );

  const handleAutoFill = useCallback(() => {
    setModalErrorMessage(null);
    if (candidates.isLoading || !hasUsableCandidate) {
      return;
    }
    const nextSlots = [...slotAssetIds];
    const usedIds = new Set(nextSlots.filter((id): id is number => id != null));
    let candidateCursor = 0;

    for (let i = 0; i < currentDef.slotCount; i += 1) {
      if (nextSlots[i] != null) {
        continue;
      }
      while (
        candidateCursor < candidates.items.length &&
        (usedIds.has(candidates.items[candidateCursor].id) ||
          resolveCandidatePreviewUri(candidates.items[candidateCursor]) == null)
      ) {
        candidateCursor += 1;
      }
      if (candidateCursor < candidates.items.length) {
        const asset = candidates.items[candidateCursor];
        nextSlots[i] = asset.id;
        usedIds.add(asset.id);
        candidateCursor += 1;
      }
    }

    setSlotAssetIds(nextSlots);
    rememberedSlotsRef.current = [...nextSlots];
  }, [candidates.isLoading, candidates.items, currentDef.slotCount, hasUsableCandidate, slotAssetIds]);

  const handleCandidatePress = useCallback(
    (asset: ImageListItem) => {
      setModalErrorMessage(null);
      const assetUri = resolveCandidatePreviewUri(asset);
      if (!assetUri) {
        setModalErrorMessage('该视频暂无可用封面缩略图，请选择其他图片或已有封面的视频。');
        return;
      }
      setLiveUriMap((prev) => {
        if (prev.get(asset.id) === assetUri) {
          return prev;
        }
        const next = new Map(prev);
        next.set(asset.id, assetUri);
        return next;
      });

      const existingIdx = slotAssetIds.indexOf(asset.id);
      if (existingIdx === activeSlotIndex) {
        handleClearSlot(activeSlotIndex);
        return;
      }

      const nextSlots = [...slotAssetIds];
      if (existingIdx !== -1) {
        const displaced = nextSlots[activeSlotIndex] ?? null;
        nextSlots[activeSlotIndex] = asset.id;
        nextSlots[existingIdx] = displaced;
      } else {
        nextSlots[activeSlotIndex] = asset.id;
      }

      setSlotAssetIds(nextSlots);
      rememberedSlotsRef.current = [...nextSlots];

      // Auto-advance cursor to next unassigned slot so filling multiple slots feels instant
      for (let step = 1; step <= nextSlots.length; step += 1) {
        const probe = (activeSlotIndex + step) % nextSlots.length;
        if (nextSlots[probe] == null) {
          setActiveSlotIndex(probe);
          return;
        }
      }
    },
    [activeSlotIndex, handleClearSlot, slotAssetIds],
  );

  const hasAnySelectedAsset = slotAssetIds.some((id) => id != null);

  const handleSave = useCallback(() => {
    if (isSaving || !hasAnySelectedAsset) {
      return;
    }
    setIsSaving(true);
    setModalErrorMessage(null);
    void onSave({ templateId, slotAssetIds }, liveUriMap)
      .then(() => {
        onClose();
      })
      .catch((error) => {
        setModalErrorMessage(error instanceof Error ? `保存拼图失败：${error.message}` : '保存拼图失败，请重试。');
        setIsSaving(false);
      });
  }, [hasAnySelectedAsset, isSaving, liveUriMap, onClose, onSave, slotAssetIds, templateId]);

  const handleReset = useCallback(() => {
    if (isSaving) {
      return;
    }
    setIsSaving(true);
    setModalErrorMessage(null);
    void onReset()
      .then(() => {
        onClose();
      })
      .catch((error) => {
        setModalErrorMessage(error instanceof Error ? `恢复默认失败：${error.message}` : '恢复默认失败，请重试。');
        setIsSaving(false);
      });
  }, [isSaving, onClose, onReset]);

  const tileSize = useMemo(() => {
    const horizontalPadding = spacing[4] * 2;
    const gaps = spacing[1] * 3;
    return Math.max(56, Math.floor((windowWidth - horizontalPadding - gaps) / 4));
  }, [windowWidth]);

  const slotIndexByAssetId = useMemo(() => {
    const map = new Map<number, number>();
    slotAssetIds.forEach((id, idx) => {
      if (id != null) {
        map.set(id, idx);
      }
    });
    return map;
  }, [slotAssetIds]);

  const keyExtractor = useCallback((item: ImageListItem) => String(item.id), []);

  const getCandidateItemLayout = useCallback(
    (_data: ArrayLike<ImageListItem> | null | undefined, index: number) => {
      const rowStride = tileSize + spacing[1];
      const rowIndex = Math.floor(index / 4);
      return { length: tileSize, offset: rowStride * rowIndex, index };
    },
    [tileSize],
  );

  const renderCandidate = useCallback(
    ({ item }: { item: ImageListItem }) => {
      const assignedIdx = slotIndexByAssetId.get(item.id);
      const slotMeta = assignedIdx != null ? currentDef.slots[assignedIdx] : undefined;
      return (
        <CandidateAssetCell
          isInActiveSlot={assignedIdx === activeSlotIndex}
          item={item}
          onPress={handleCandidatePress}
          size={tileSize}
          slotBadge={slotMeta?.shortLabel ?? null}
          space={space}
        />
      );
    },
    [activeSlotIndex, currentDef.slots, handleCandidatePress, slotIndexByAssetId, space, tileSize],
  );

  const listEmptyElement = useMemo(() => {
    if (candidates.isLoading) {
      return (
        <View style={styles.candidateEmpty}>
          <ActivityIndicator color={colors.primary.default} size="small" />
          <Text style={styles.candidateHint}>正在读取素材…</Text>
        </View>
      );
    }
    if (candidates.errorMessage) {
      return (
        <View style={styles.candidateEmpty}>
          <Ionicons color={colors.semantic.danger} name="alert-circle-outline" size={28} />
          <Text style={styles.candidateErrorText}>{candidates.errorMessage}</Text>
          <Pressable
            accessibilityLabel="重新加载可选素材"
            accessibilityRole="button"
            hitSlop={8}
            onPress={candidates.reload}
            style={({ pressed }) => [styles.retryPillBtn, pressed && styles.pressed]}
          >
            <Text style={styles.retryPillBtnText}>重新加载</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={styles.candidateEmpty}>
        <Ionicons color={colors.text.secondary} name="images-outline" size={28} />
        <Text style={styles.candidateHint}>当前集合暂无可选素材</Text>
      </View>
    );
  }, [candidates.errorMessage, candidates.isLoading, candidates.reload]);

  const handleRetryLoadMore = useCallback(() => {
    setLoadMoreErrorMessage(null);
    candidates.loadMore();
  }, [candidates.loadMore]);

  const listFooterElement = useMemo(() => {
    if (candidates.isLoadingMore) {
      return <ActivityIndicator color={colors.primary.default} style={styles.loadingMore} />;
    }
    if (loadMoreErrorMessage) {
      return (
        <Pressable
          accessibilityLabel="重试加载更多素材"
          accessibilityRole="button"
          hitSlop={8}
          onPress={handleRetryLoadMore}
          style={({ pressed }) => [styles.loadMoreErrorBar, pressed && styles.pressed]}
        >
          <Text style={styles.candidateErrorText}>{loadMoreErrorMessage}，点击重试</Text>
        </Pressable>
      );
    }
    return null;
  }, [candidates.isLoadingMore, handleRetryLoadMore, loadMoreErrorMessage]);

  return (
    <Modal animationType="slide" navigationBarTranslucent onRequestClose={handleAttemptClose} statusBarTranslucent visible={visible}>
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.topBar}>
          <Pressable
            accessibilityLabel="取消"
            accessibilityRole="button"
            disabled={isSaving}
            hitSlop={10}
            onPress={handleAttemptClose}
            style={({ pressed }) => [styles.topBarTextBtn, isSaving && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.topBarCancelText}>取消</Text>
          </Pressable>
          <Text numberOfLines={1} style={styles.topBarTitle}>自定义顶部卡片</Text>
          <View style={styles.topBarRightActions}>
            <Pressable
              accessibilityLabel="恢复默认拼图"
              accessibilityRole="button"
              disabled={isSaving}
              hitSlop={10}
              onPress={handleReset}
              style={({ pressed }) => [styles.topBarResetBtn, isSaving && styles.disabled, pressed && styles.pressed]}
            >
              <Text style={styles.topBarResetText}>默认</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="保存拼图"
              accessibilityRole="button"
              disabled={isSaving || !hasAnySelectedAsset}
              hitSlop={8}
              onPress={handleSave}
              style={({ pressed }) => [
                styles.saveBtn,
                (!hasAnySelectedAsset || isSaving) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.saveBtnText}>{isSaving ? '保存中' : '保存'}</Text>
            </Pressable>
          </View>
        </View>

        {modalErrorMessage ? (
          <View accessibilityRole="alert" style={styles.errorBanner}>
            <Ionicons color={colors.semantic.danger} name="alert-circle" size={16} />
            <Text style={styles.errorBannerText}>{modalErrorMessage}</Text>
            <Pressable
              accessibilityLabel="关闭提示"
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => setModalErrorMessage(null)}
            >
              <Ionicons color={colors.text.secondary} name="close" size={16} />
            </Pressable>
          </View>
        ) : null}

        <View style={styles.stickyPreviewSection}>
          <View style={styles.previewCardFrame}>
            <MoodboardCollageCanvas
              activeSlotIndex={activeSlotIndex}
              interactive
              onClearSlot={handleClearSlot}
              onSelectSlot={setActiveSlotIndex}
              slotUris={previewResolved.slotUris}
              space={space}
              templateId={templateId}
            />
            <MoodboardHeroOverlay
              compact
              imageCount={imageCount}
              title={title}
              videoCount={videoCount}
            />
          </View>

          <View style={styles.slotStripRow}>
            <ScrollView
              contentContainerStyle={styles.slotPillScroll}
              horizontal
              showsHorizontalScrollIndicator={false}
            >
              {currentDef.slots.map((slot) => {
                const isActive = activeSlotIndex === slot.index;
                const isFilled = slotAssetIds[slot.index] != null;
                return (
                  <Pressable
                    key={slot.index}
                    accessibilityLabel={`编辑位置：${slot.label}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isActive }}
                    hitSlop={8}
                    onPress={() => setActiveSlotIndex(slot.index)}
                    style={[
                      styles.slotChip,
                      isActive && styles.slotChipActive,
                    ]}
                  >
                    <View
                      style={[
                        styles.slotDot,
                        isFilled && (isActive ? styles.slotDotFilledActive : styles.slotDotFilled),
                      ]}
                    />
                    <Text style={[styles.slotChipText, isActive && styles.slotChipTextActive]}>
                      {slot.index + 1} · {slot.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable
              accessibilityLabel="自动填充空余位置"
              accessibilityRole="button"
              disabled={candidates.isLoading || !hasUsableCandidate}
              hitSlop={8}
              onPress={handleAutoFill}
              style={({ pressed }) => [
                styles.autoFillBtn,
                (candidates.isLoading || !hasUsableCandidate) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={colors.primary.default} name="grid-outline" size={13} />
              <Text style={styles.autoFillText}>自动填充</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.templateSection}>
          <View style={styles.templateHeaderRow}>
            <Text style={styles.sectionLabel}>拼图模板（{currentDef.slotCount} 张）</Text>
            <ScrollView contentContainerStyle={styles.countFilterScroll} horizontal showsHorizontalScrollIndicator={false}>
              {COUNT_FILTERS.map((filter) => {
                const selected = selectedCountFilter === filter.key;
                return (
                  <Pressable
                    key={filter.key}
                    accessibilityLabel={`筛选 ${filter.label} 模板`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    hitSlop={10}
                    onPress={() => setSelectedCountFilter(filter.key)}
                    style={[styles.countChip, selected && styles.countChipActive]}
                  >
                    <Text style={[styles.countChipText, selected && styles.countChipTextActive]}>{filter.label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <ScrollView contentContainerStyle={styles.templateList} horizontal showsHorizontalScrollIndicator={false}>
            {filteredTemplates.map((tpl) => {
              const selected = tpl.id === templateId;
              return (
                <Pressable
                  key={tpl.id}
                  accessibilityLabel={`模板：${tpl.name}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => handleSelectTemplate(tpl.id)}
                  style={[styles.templateCard, selected && styles.templateCardActive]}
                >
                  <TemplateWireframeIcon selected={selected} templateId={tpl.id} />
                  <Text numberOfLines={1} style={[styles.templateCardName, selected && styles.templateCardNameActive]}>
                    {tpl.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={styles.candidateHeaderRow}>
          <Text numberOfLines={1} style={[styles.sectionLabel, styles.candidateSlotTitle]}>
            点击素材填入「{currentDef.slots[activeSlotIndex]?.label ?? '主图'}」
          </Text>
          <Text numberOfLines={1} style={styles.candidateHint}>支持图片与封面，点选同图可互换</Text>
        </View>

        <FlatList
          columnWrapperStyle={styles.candidateRow}
          contentContainerStyle={styles.candidateGrid}
          data={candidates.items}
          getItemLayout={getCandidateItemLayout}
          keyExtractor={keyExtractor}
          ListEmptyComponent={listEmptyElement}
          ListFooterComponent={listFooterElement}
          numColumns={4}
          onEndReached={candidates.loadMore}
          onEndReachedThreshold={0.4}
          removeClippedSubviews={Platform.OS === 'android'}
          renderItem={renderCandidate}
          showsVerticalScrollIndicator={false}
        />

        <PersonalStealthCurtain space={space} />
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background.surface,
    flex: 1,
  },
  topBar: {
    alignItems: 'center',
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    height: metrics.minTouchSize + spacing[1],
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
  },
  topBarTextBtn: {
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[1],
  },
  topBarCancelText: {
    ...typography.textStyles.body,
    color: colors.text.secondary,
  },
  topBarTitle: {
    ...typography.textStyles.bodyStrong,
    color: colors.text.heading,
    flex: 1,
    marginHorizontal: spacing[2],
    textAlign: 'center',
  },
  topBarRightActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  topBarResetBtn: {
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: spacing[2],
  },
  topBarResetText: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  saveBtn: {
    alignItems: 'center',
    backgroundColor: colors.primary.default,
    borderRadius: radius.pill,
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
  },
  saveBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '700',
  },
  errorBanner: {
    alignItems: 'center',
    backgroundColor: colors.semantic.dangerBackground,
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  errorBannerText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    flex: 1,
  },
  stickyPreviewSection: {
    backgroundColor: colors.background.soft,
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    paddingBottom: spacing[2],
    paddingTop: spacing[3],
  },
  previewCardFrame: {
    ...shadows.sm,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    height: 152,
    marginHorizontal: spacing[4],
    overflow: 'hidden',
    position: 'relative',
  },
  slotStripRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    paddingLeft: spacing[4],
    paddingRight: spacing[4],
  },
  slotPillScroll: {
    gap: spacing[1.5],
    paddingRight: spacing[2],
  },
  slotChip: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[1.5],
    height: 30,
    paddingHorizontal: spacing[2],
  },
  slotChipActive: {
    backgroundColor: colors.primary.default,
    borderColor: colors.primary.default,
  },
  slotDot: {
    backgroundColor: colors.border.strong,
    borderRadius: radius.pill,
    height: 6,
    width: 6,
  },
  slotDotFilled: {
    backgroundColor: colors.primary.default,
  },
  slotDotFilledActive: {
    backgroundColor: colors.text.inverse,
  },
  slotChipText: {
    ...typography.textStyles.micro,
    color: colors.text.primary,
    fontWeight: '600',
  },
  slotChipTextActive: {
    color: colors.text.inverse,
  },
  autoFillBtn: {
    alignItems: 'center',
    backgroundColor: colors.background.surface,
    borderColor: colors.border.subtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexShrink: 0,
    gap: spacing[1],
    height: 30,
    paddingHorizontal: spacing[2],
  },
  autoFillText: {
    ...typography.textStyles.micro,
    color: colors.primary.default,
    fontWeight: '600',
  },
  templateSection: {
    borderBottomColor: colors.border.divider,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    paddingVertical: spacing[2],
  },
  templateHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
  },
  sectionLabel: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '700',
  },
  countFilterScroll: {
    gap: spacing[1],
  },
  countChip: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  countChipActive: {
    backgroundColor: colors.primary.default,
  },
  countChipText: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  countChipTextActive: {
    color: colors.text.inverse,
  },
  templateList: {
    gap: spacing[2],
    paddingHorizontal: spacing[4],
  },
  templateCard: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1.5],
    width: 72,
  },
  templateCardActive: {
    backgroundColor: colors.background.surface,
    borderColor: colors.primary.default,
    borderWidth: 1.5,
  },
  templateCardName: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    fontWeight: '600',
  },
  templateCardNameActive: {
    color: colors.primary.default,
  },
  wireCanvas: {
    backgroundColor: colors.background.surface,
    borderRadius: radius.sm / 2,
    height: 28,
    overflow: 'hidden',
    padding: 2, // Intentional tight mini-wireframe padding
    width: 52,
  },
  wireRow: {
    flexDirection: 'row',
    gap: 2, // Intentional tight mini-wireframe gutter
  },
  wireCol: {
    gap: 2, // Intentional tight mini-wireframe gutter
  },
  wireFlex: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },
  wireBlock: {
    backgroundColor: colors.border.strong,
    borderRadius: 2, // Intentional mini-wireframe block radius
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },
  wireBlockActive: {
    backgroundColor: colors.primary.default,
    borderRadius: 2,
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  },
  candidateHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    justifyContent: 'space-between',
    paddingBottom: spacing[1.5],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  candidateSlotTitle: {
    flexShrink: 1,
  },
  candidateHint: {
    ...typography.textStyles.micro,
    color: colors.text.secondary,
    flexShrink: 1,
  },
  candidateErrorText: {
    ...typography.textStyles.caption,
    color: colors.semantic.danger,
    textAlign: 'center',
  },
  retryPillBtn: {
    backgroundColor: colors.primary.default,
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    paddingHorizontal: spacing[4],
  },
  retryPillBtnText: {
    ...typography.textStyles.caption,
    color: colors.text.inverse,
    fontWeight: '600',
  },
  loadMoreErrorBar: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: metrics.minTouchSize,
    paddingVertical: spacing[2],
  },
  candidateGrid: {
    gap: spacing[1],
    paddingBottom: spacing[6],
    paddingHorizontal: spacing[4],
  },
  candidateRow: {
    gap: spacing[1],
  },
  candidateTile: {
    backgroundColor: colors.background.soft,
    borderRadius: radius.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  candidateTileAssigned: {
    borderColor: colors.primary.default,
    borderWidth: 1.5,
  },
  candidateTileCurrent: {
    borderColor: colors.primary.active,
    borderWidth: 2,
  },
  candidateMissingThumb: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    flex: 1,
    justifyContent: 'center',
  },
  coverFill: {
    height: '100%',
    width: '100%',
  },
  videoBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 17, 21, 0.68)', // Dark scrim over media thumbnail
    borderRadius: radius.pill,
    bottom: spacing[1],
    height: 18,
    justifyContent: 'center',
    left: spacing[1],
    position: 'absolute',
    width: 18,
  },
  slotAssignPill: {
    backgroundColor: 'rgba(15, 17, 21, 0.78)', // High-contrast pill over media thumbnail
    borderRadius: radius.pill,
    paddingHorizontal: 5,
    paddingVertical: 1,
    position: 'absolute',
    right: spacing[1],
    top: spacing[1],
  },
  slotAssignPillCurrent: {
    backgroundColor: colors.primary.default,
  },
  slotAssignPillText: {
    color: colors.text.inverse,
    fontSize: 9,
    fontWeight: '700',
    lineHeight: 11,
  },
  candidateEmpty: {
    alignItems: 'center',
    gap: rhythm.inlineGap,
    justifyContent: 'center',
    paddingVertical: spacing[8],
  },
  loadingMore: {
    marginVertical: spacing[4],
  },
  pressed: {
    opacity: 0.76,
  },
  disabled: {
    opacity: 0.45,
  },
});
