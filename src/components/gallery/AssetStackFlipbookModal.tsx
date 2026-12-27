import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  assetStackRepository,
  imageRepository,
  runWithDatabaseSpace,
  type AssetStackWithMembers,
  type ImageListItem,
  type PixorySpace,
} from '../../database';
import { colors, metrics, radius, spacing, typography } from '../../design/tokens';
import { emitAssetDeleted, getAssetMutationVersion } from '../../services/assetMutationEvents';
import { AppActionSheet } from '../AppActionSheet';
import { AppDialog } from '../AppDialog';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { useOnRouteResume, useRouteFocus } from '../RootOverlayPortal';
import { SecureImage } from '../SecureImage';
import { LightboxCompareModal } from '../viewer/LightboxCompareModal';

export interface AssetStackFlipbookModalProps {
  visible: boolean;
  stackId: number | null;
  space: PixorySpace;
  initialAssetId?: number | null;
  onClose: () => void;
  onChanged: () => void;
  onOpenViewer: (imageId: number, memberIds: number[]) => void;
  onToast?: (message: string) => void;
}

function formatVersionDelta(baseIso: string, currentIso: string): string {
  const baseMs = Date.parse(baseIso);
  const currMs = Date.parse(currentIso);
  if (!Number.isFinite(baseMs) || !Number.isFinite(currMs)) {
    return '';
  }
  const diffSec = Math.max(0, Math.round((currMs - baseMs) / 1000));
  if (diffSec < 60) return diffSec === 0 ? 'ORIGIN' : `+${diffSec}s`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `+${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  if (diffHr < 24) return remMin > 0 ? `+${diffHr}h ${remMin}m` : `+${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  return `+${diffDays}d`;
}

/**
 * Physical Flipbook Evolution Stage for Asset Stacks (#5):
 * - Uses `transition={0}` on `SecureImage` for zero-ghosting crisp frame-by-frame scrubbing.
 * - Continuous RNGH `Pan` scrub bar with Leica-style `Haptics.selectionAsync()` step ticks.
 * - Supports 3fps auto-play evolution loop, cover pick, reordering, single-version removal/delete,
 *   dissolving stack (non-destructive), and 1-tap `LightboxCompareModal` A/B launch.
 */
export const AssetStackFlipbookModal = memo(function AssetStackFlipbookModal({
  visible,
  stackId,
  space,
  initialAssetId = null,
  onClose,
  onChanged,
  onOpenViewer,
  onToast,
}: AssetStackFlipbookModalProps) {
  const insets = useSafeAreaInsets();
  const isRouteFocused = useRouteFocus();
  const { width: viewportWidth } = useWindowDimensions();
  const statusBarTop =
    Platform.OS === 'android' ? Math.max(StatusBar.currentHeight ?? 0, insets.top) : insets.top;

  const [stackData, setStackData] = useState<AssetStackWithMembers | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isManageSheetVisible, setIsManageSheetVisible] = useState(false);
  const [isDissolveDialogVisible, setIsDissolveDialogVisible] = useState(false);
  const [isDeleteSingleDialogVisible, setIsDeleteSingleDialogVisible] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [comparePair, setComparePair] = useState<{ a: ImageListItem; b: ImageListItem } | null>(
    null,
  );
  const [railWidth, setRailWidth] = useState(Math.max(160, viewportWidth - 88));

  const lastScrubIndexRef = useRef(0);
  const membersLengthShared = useSharedValue(0);
  const railWidthShared = useSharedValue(railWidth);

  const loadStack = useCallback(
    async (preserveAssetId?: number | null) => {
      if (!stackId) {
        setStackData(null);
        return;
      }
      setIsLoading(true);
      try {
        const loaded = await runWithDatabaseSpace(space, (db) =>
          assetStackRepository.findStackWithMembers(db, stackId),
        );
        if (!loaded || loaded.members.length === 0) {
          setStackData(null);
          onClose();
          return;
        }
        setStackData(loaded);
        setDraftTitle(loaded.stack.title ?? '');
        const preferredId = preserveAssetId ?? loaded.stack.coverAssetId;
        const idx =
          preferredId != null ? loaded.members.findIndex((m) => m.id === preferredId) : -1;
        const resolvedIdx = idx >= 0 ? idx : loaded.members.length - 1;
        setActiveIndex(resolvedIdx);
        lastScrubIndexRef.current = resolvedIdx;

        // Prefetch sibling thumbnails in normal space only (respect personal space disk cache isolation)
        if (space === 'normal') {
          const thumbUris = loaded.members
            .map((m) => m.thumbnailFileUri?.trim())
            .filter((uri): uri is string => Boolean(uri));
          if (thumbUris.length > 0) {
            void ExpoImage.prefetch(thumbUris, 'memory').catch(() => {});
          }
        }
      } catch (error) {
        onToast?.(error instanceof Error ? `读取叠栈失败：${error.message}` : '读取叠栈失败');
      } finally {
        setIsLoading(false);
      }
    },
    [onClose, onToast, space, stackId],
  );

  useEffect(() => {
    if (!visible || !stackId) {
      setIsPlaying(false);
      setIsRenaming(false);
      setComparePair(null);
      return;
    }
    void loadStack(initialAssetId);
  }, [initialAssetId, loadStack, stackId, visible]);

  const members = stackData?.members ?? [];
  const photoMembers = useMemo(
    () => members.filter((m) => m.mediaType !== 'video'),
    [members],
  );
  useEffect(() => {
    membersLengthShared.value = members.length;
  }, [members.length, membersLengthShared]);
  useEffect(() => {
    railWidthShared.value = Math.max(1, railWidth);
  }, [railWidth, railWidthShared]);
  const clampedIndex =
    members.length > 0 ? Math.max(0, Math.min(members.length - 1, activeIndex)) : 0;
  const activeMember = members[clampedIndex] ?? null;
  const coverAssetId = stackData?.stack.coverAssetId ?? null;
  const isCurrentCover = Boolean(activeMember && coverAssetId === activeMember.id);

  // Pause auto-play immediately when suspended behind pushed routes (e.g. ImageViewerScreen).
  useEffect(() => {
    if (!isRouteFocused && isPlaying) {
      setIsPlaying(false);
    }
  }, [isPlaying, isRouteFocused]);

  // Reconcile member survival & favorite states silently when returning from full-screen viewer.
  useOnRouteResume(
    visible && Boolean(stackId),
    () => {
      void loadStack(activeMember?.id ?? null);
    },
    () => getAssetMutationVersion(space),
  );

  // Auto-play flipbook evolution loop (~3fps)
  useEffect(() => {
    if (!isPlaying || !visible || !isRouteFocused || members.length < 2) {
      return undefined;
    }
    const timer = setInterval(() => {
      setActiveIndex((prev) => {
        const next = (prev + 1) % members.length;
        lastScrubIndexRef.current = next;
        return next;
      });
    }, 330);
    return () => clearInterval(timer);
  }, [isPlaying, isRouteFocused, members.length, visible]);

  const applyScrubIndexJS = useCallback((nextIdx: number) => {
    if (nextIdx === lastScrubIndexRef.current) {
      return;
    }
    lastScrubIndexRef.current = nextIdx;
    setIsPlaying(false);
    setActiveIndex(nextIdx);
    void Haptics.selectionAsync().catch(() => {});
  }, []);

  const scrubGesture = useMemo(() => {
    const resolveIdxFromX = (x: number) => {
      'worklet';
      const count = membersLengthShared.value;
      const w = Math.max(1, railWidthShared.value);
      if (count <= 1) return 0;
      const ratio = Math.max(0, Math.min(1, x / w));
      return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
    };

    return Gesture.Pan()
      .minDistance(0)
      .onBegin((e) => {
        'worklet';
        runOnJS(applyScrubIndexJS)(resolveIdxFromX(e.x));
      })
      .onUpdate((e) => {
        'worklet';
        runOnJS(applyScrubIndexJS)(resolveIdxFromX(e.x));
      });
  }, [applyScrubIndexJS, membersLengthShared, railWidthShared]);

  const handleSetCover = useCallback(async () => {
    if (!stackId || !activeMember || isCurrentCover) return;
    try {
      await runWithDatabaseSpace(space, (db) =>
        assetStackRepository.setCoverAsset(db, stackId, activeMember.id),
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onToast?.('已设为叠栈封面');
      onChanged();
      await loadStack(activeMember.id);
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '设置封面失败');
    }
  }, [activeMember, isCurrentCover, loadStack, onChanged, onToast, space, stackId]);

  const handleLaunchCompare = useCallback(() => {
    if (!activeMember || members.length < 2) return;
    const photoMembers = members.filter((m) => m.mediaType !== 'video');
    if (photoMembers.length < 2 || activeMember.mediaType === 'video') {
      onToast?.('灯箱决选至少需要 2 张静态图片版本');
      return;
    }
    const coverMember = photoMembers.find((m) => m.id === coverAssetId) ?? photoMembers[photoMembers.length - 1];
    let partner: ImageListItem | undefined;
    if (coverMember && coverMember.id !== activeMember.id) {
      partner = coverMember;
    } else {
      const idx = photoMembers.findIndex((m) => m.id === activeMember.id);
      partner = photoMembers[idx > 0 ? idx - 1 : idx + 1];
    }
    if (!partner) {
      onToast?.('灯箱决选至少需要 2 张静态图片版本');
      return;
    }
    setIsPlaying(false);
    setComparePair({ a: activeMember, b: partner });
  }, [activeMember, coverAssetId, members, onToast]);

  const handleShiftOrder = useCallback(
    async (delta: -1 | 1) => {
      if (!stackId || !activeMember) return;
      const nextIdx = clampedIndex + delta;
      if (nextIdx < 0 || nextIdx >= members.length) return;
      const reordered = [...members];
      const [moved] = reordered.splice(clampedIndex, 1);
      reordered.splice(nextIdx, 0, moved);
      try {
        await runWithDatabaseSpace(space, (db) =>
          assetStackRepository.reorderMembers(
            db,
            stackId,
            reordered.map((m) => m.id),
          ),
        );
        onChanged();
        await loadStack(activeMember.id);
      } catch (error) {
        onToast?.(error instanceof Error ? error.message : '调整顺序失败');
      }
    },
    [activeMember, clampedIndex, loadStack, members, onChanged, onToast, space, stackId],
  );

  const handleRemoveCurrentFromStack = useCallback(async () => {
    if (!activeMember) return;
    try {
      const { dissolved } = await runWithDatabaseSpace(space, (db) =>
        assetStackRepository.removeAssetFromStack(db, activeMember.id),
      );
      onChanged();
      if (dissolved) {
        onToast?.('已移出该版本，剩余不足 2 张叠栈已自动解散');
        onClose();
      } else {
        onToast?.('已将该版本移出叠栈');
        await loadStack(null);
      }
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '移出版本失败');
    }
  }, [activeMember, loadStack, onChanged, onClose, onToast, space]);

  const handleConfirmDissolve = useCallback(async () => {
    if (!stackId) return;
    setIsDissolveDialogVisible(false);
    try {
      await runWithDatabaseSpace(space, (db) => assetStackRepository.dissolveStack(db, stackId));
      onToast?.('已解散叠栈，所有原图完整保留');
      onChanged();
      onClose();
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '解散叠栈失败');
    }
  }, [onChanged, onClose, onToast, space, stackId]);

  const handleConfirmDeleteSingle = useCallback(async () => {
    if (!activeMember) return;
    setIsDeleteSingleDialogVisible(false);
    try {
      await runWithDatabaseSpace(space, (db) =>
        imageRepository.softDeleteMany(db, [activeMember.id]),
      );
      emitAssetDeleted(space, activeMember.id);
      onToast?.('已将该单张版本移入回收站');
      onChanged();
      await loadStack(null);
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '删除失败');
    }
  }, [activeMember, loadStack, onChanged, onToast, space]);

  const handleCommitRename = useCallback(async () => {
    if (!stackId) return;
    setIsRenaming(false);
    try {
      await runWithDatabaseSpace(space, (db) =>
        assetStackRepository.renameStack(db, stackId, draftTitle.trim() || null),
      );
      onChanged();
      await loadStack(activeMember?.id ?? null);
    } catch (error) {
      onToast?.(error instanceof Error ? error.message : '重命名失败');
    }
  }, [activeMember?.id, draftTitle, loadStack, onChanged, onToast, space, stackId]);

  const deltaLabel = useMemo(() => {
    if (!activeMember || members.length === 0) return '';
    return formatVersionDelta(members[0].createdAt, activeMember.createdAt);
  }, [activeMember, members]);

  const displayStackTitle =
    stackData?.stack.title?.trim() ||
    activeMember?.originalFilename?.replace(/\.[^.]+$/, '') ||
    '版本叠栈';

  const scrubProgress =
    members.length <= 1 ? 1 : Math.max(0, Math.min(1, clampedIndex / (members.length - 1)));

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={45}
      visible={visible}
    >
      <View style={styles.root}>
        {/* Top Archival Darkroom Bar */}
        <View style={[styles.topBar, { paddingTop: Math.max(statusBarTop + spacing[1], spacing[4]) }]}>
          <Pressable
            accessibilityLabel="关闭叠栈手翻书"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.topIconBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="close" size={20} />
          </Pressable>

          <View style={styles.topTitleBlock}>
            {isRenaming ? (
              <View style={styles.renameRow}>
                <TextInput
                  autoFocus
                  onChangeText={setDraftTitle}
                  onSubmitEditing={() => void handleCommitRename()}
                  placeholder="输入叠栈名称"
                  placeholderTextColor={colors.gallery.darkroomMuted}
                  returnKeyType="done"
                  style={styles.renameInput}
                  value={draftTitle}
                />
                <Pressable onPress={() => void handleCommitRename()} style={styles.renameSaveBtn}>
                  <Text style={styles.renameSaveText}>确定</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setIsRenaming(true)}>
                <Text numberOfLines={1} style={styles.topTitle}>
                  {displayStackTitle}
                </Text>
              </Pressable>
            )}
            <Text style={styles.topMeta}>
              VER {String(clampedIndex + 1).padStart(2, '0')} / {String(members.length).padStart(2, '0')}
              {deltaLabel ? ` · ${deltaLabel}` : ''}
              {isCurrentCover ? ' · COVER' : ''}
            </Text>
          </View>

          <Pressable
            accessibilityLabel="叠栈管理菜单"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => setIsManageSheetVisible(true)}
            style={({ pressed }) => [styles.topIconBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="ellipsis-horizontal" size={19} />
          </Pressable>
        </View>

        {/* Center Flipbook Artwork Stage (transition={0} for crisp zero-ghosting scrubbing) */}
        <View style={styles.stageWrap}>
          {isLoading && !activeMember ? (
            <ActivityIndicator color={colors.gallery.darkroomInk} size="small" />
          ) : activeMember ? (
            <Pressable
              accessibilityLabel="打开全屏大图阅览"
              accessibilityRole="imagebutton"
              onPress={() => {
                setIsPlaying(false);
                onOpenViewer(
                  activeMember.id,
                  members.map((m) => m.id),
                );
              }}
              style={styles.stagePressable}
            >
              <SecureImage
                contentFit="contain"
                decodeTargetSize={{ width: 1200, height: 1200 }}
                placeholder={
                  activeMember.thumbnailFileUri
                    ? { uri: activeMember.thumbnailFileUri }
                    : undefined
                }
                recyclingKey={`flipbook-${activeMember.id}`}
                space={space}
                style={styles.stageImage}
                transition={0}
                uri={activeMember.originalFileUri}
              />
            </Pressable>
          ) : null}
        </View>

        {/* Bottom Flipbook Filmstrip, Continuous Pan Scrubber & Actions */}
        <View
          style={[
            styles.bottomDock,
            { paddingBottom: Math.max(insets.bottom + spacing[2], spacing[4]) },
          ]}
        >
          {/* Filename micro readout */}
          {activeMember ? (
            <Text numberOfLines={1} style={styles.activeFilename}>
              {activeMember.originalFilename}
            </Text>
          ) : null}

          {/* Thumbnail Version Strip */}
          <ScrollView
            contentContainerStyle={styles.filmstripContent}
            horizontal
            showsHorizontalScrollIndicator={false}
          >
            {members.map((item, index) => {
              const selected = index === clampedIndex;
              const isCover = item.id === coverAssetId;
              const thumbUri = item.coverThumbnailFileUri?.trim() || item.thumbnailFileUri?.trim() || item.originalFileUri;
              return (
                <Pressable
                  accessibilityLabel={`版本 ${index + 1}${isCover ? '（封面）' : ''}`}
                  accessibilityRole="button"
                  key={item.id}
                  onPress={() => {
                    setIsPlaying(false);
                    setActiveIndex(index);
                    lastScrubIndexRef.current = index;
                    void Haptics.selectionAsync().catch(() => {});
                  }}
                  style={[styles.stripThumbWrap, selected && styles.stripThumbSelected]}
                >
                  <SecureImage
                    contentFit="cover"
                    decodeTargetSize={{ width: 120, height: 120 }}
                    recyclingKey={`stack-strip-${item.id}`}
                    space={space}
                    style={styles.stripThumbImg}
                    transition={0}
                    uri={thumbUri}
                  />
                  <View style={styles.stripIndexTag}>
                    <Text style={styles.stripIndexText}>
                      {String(index + 1).padStart(2, '0')}
                    </Text>
                  </View>
                  {isCover ? <View style={styles.stripCoverDot} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Continuous Tactile Flipbook Scrubber + Play Loop */}
          {members.length >= 2 ? (
            <View style={styles.scrubberRow}>
              <Pressable
                accessibilityLabel={isPlaying ? '暂停自动演变播放' : '自动播放版本演变'}
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  setIsPlaying((v) => !v);
                }}
                style={({ pressed }) => [styles.playBtn, pressed && styles.pressed]}
              >
                <Ionicons
                  color={colors.gallery.darkroomInk}
                  name={isPlaying ? 'pause' : 'play'}
                  size={14}
                />
              </Pressable>

              <GestureDetector gesture={scrubGesture}>
                <View
                  collapsable={false}
                  onLayout={(e) => {
                    const nextW = e.nativeEvent.layout.width;
                    if (nextW > 0) setRailWidth(nextW);
                  }}
                  style={styles.scrubHitArea}
                >
                  <View pointerEvents="none" style={styles.scrubTrack}>
                    <View
                      style={[
                        styles.scrubFill,
                        { width: `${Math.round(scrubProgress * 100)}%` },
                      ]}
                    />
                    {members.map((m, idx) => {
                      const pct =
                        members.length <= 1 ? 0 : (idx / (members.length - 1)) * 100;
                      return (
                        <View
                          key={`tick-${m.id}`}
                          style={[
                            styles.scrubTick,
                            idx === clampedIndex && styles.scrubTickActive,
                            { left: `${pct}%` },
                          ]}
                        />
                      );
                    })}
                  </View>
                </View>
              </GestureDetector>
            </View>
          ) : null}

          {/* 4 Precision Stack Action Buttons */}
          <View style={styles.actionRow}>
            <Pressable
              disabled={isCurrentCover || !activeMember}
              onPress={() => void handleSetCover()}
              style={({ pressed }) => [
                styles.actionBtn,
                isCurrentCover && styles.actionBtnDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={colors.gallery.darkroomInk}
                name={isCurrentCover ? 'checkmark-circle-outline' : 'bookmark-outline'}
                size={15}
              />
              <Text style={styles.actionBtnText}>{isCurrentCover ? '当前封面' : '设为封面'}</Text>
            </Pressable>

            <Pressable
              disabled={members.length < 2}
              onPress={handleLaunchCompare}
              style={({ pressed }) => [
                styles.actionBtn,
                members.length < 2 && styles.actionBtnDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="contrast-outline" size={15} />
              <Text style={styles.actionBtnText}>{members.length >= 3 ? '灯箱决选' : '灯箱对比'}</Text>
            </Pressable>

            <Pressable
              disabled={!activeMember}
              onPress={() => {
                if (!activeMember) return;
                setIsPlaying(false);
                onOpenViewer(
                  activeMember.id,
                  members.map((m) => m.id),
                );
              }}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="expand-outline" size={15} />
              <Text style={styles.actionBtnText}>全屏阅览</Text>
            </Pressable>
          </View>
        </View>

        <LightboxCompareModal
          candidates={photoMembers}
          imageA={comparePair?.a ?? null}
          imageB={comparePair?.b ?? null}
          onClose={() => setComparePair(null)}
          onMutated={() => {
            onChanged();
            void loadStack(activeMember?.id ?? null);
          }}
          onOpenViewer={(img) => {
            setIsPlaying(false);
            onOpenViewer(
              img.id,
              members.map((m) => m.id),
            );
          }}
          onSetStackCover={async (assetId) => {
            if (!stackId) return;
            try {
              await runWithDatabaseSpace(space, (db) =>
                assetStackRepository.setCoverAsset(db, stackId, assetId),
              );
              onToast?.('已设为叠栈封面');
              onChanged();
              await loadStack(assetId);
            } catch (error) {
              onToast?.(error instanceof Error ? error.message : '设置封面失败');
            }
          }}
          onToast={onToast}
          space={space}
          stackId={stackId}
          visible={Boolean(comparePair)}
        />

        <AppActionSheet
          items={[
            {
              key: 'rename',
              label: '重命名叠栈',
              icon: 'create-outline',
              onPress: () => setIsRenaming(true),
            },
            {
              key: 'move-prev',
              label: '将此版本前移一位',
              icon: 'arrow-back-outline',
              disabled: clampedIndex <= 0,
              onPress: () => void handleShiftOrder(-1),
            },
            {
              key: 'move-next',
              label: '将此版本后移一位',
              icon: 'arrow-forward-outline',
              disabled: clampedIndex >= members.length - 1,
              onPress: () => void handleShiftOrder(1),
            },
            {
              key: 'remove-member',
              label: '将此版本移出叠栈',
              icon: 'remove-circle-outline',
              meta: '保留在画廊中，不删除原图',
              onPress: () => void handleRemoveCurrentFromStack(),
            },
            {
              key: 'delete-single',
              label: '仅将此单张移入回收站',
              icon: 'trash-outline',
              danger: true,
              onPress: () => setIsDeleteSingleDialogVisible(true),
            },
            {
              key: 'dissolve',
              label: '解散整个版本叠栈',
              icon: 'layers-outline',
              meta: '所有版本恢复为独立卡片，不删除任何原图',
              danger: true,
              onPress: () => setIsDissolveDialogVisible(true),
            },
          ]}
          onClose={() => setIsManageSheetVisible(false)}
          space={space}
          title="叠栈管理"
          tone="dark"
          visible={isManageSheetVisible}
        />

        <AppDialog
          danger
          message="解散后所有版本都会恢复为画廊中的独立卡片，不会删除任何原图或缩略图。"
          onClose={() => setIsDissolveDialogVisible(false)}
          onPrimary={() => void handleConfirmDissolve()}
          primaryLabel="确认解散"
          space={space}
          title="解散版本叠栈"
          tone="dark"
          visible={isDissolveDialogVisible}
        />

        <AppDialog
          danger
          message="仅将当前这一张版本移入回收站，叠栈内其余版本保持不变。"
          onClose={() => setIsDeleteSingleDialogVisible(false)}
          onPrimary={() => void handleConfirmDeleteSingle()}
          primaryLabel="移入回收站"
          space={space}
          title="删除当前单张版本"
          tone="dark"
          visible={isDeleteSingleDialogVisible}
        />

        <PersonalStealthCurtain space={space} />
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
    borderBottomColor: colors.gallery.spineLineDark,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
    paddingHorizontal: spacing[3],
  },
  topIconBtn: {
    alignItems: 'center',
    height: metrics.minTouchSize,
    justifyContent: 'center',
    width: metrics.minTouchSize,
  },
  topTitleBlock: {
    alignItems: 'center',
    flex: 1,
    gap: 2,
    marginHorizontal: spacing[2],
  },
  topTitle: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.base,
    fontSize: 14,
    fontWeight: '600',
  },
  topMeta: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.8,
  },
  renameRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    width: '100%',
  },
  renameInput: {
    borderBottomColor: 'rgba(255,255,255,0.35)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    color: colors.gallery.darkroomInk,
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 2,
    textAlign: 'center',
  },
  renameSaveBtn: {
    paddingHorizontal: spacing[2],
    paddingVertical: 4,
  },
  renameSaveText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11,
  },
  stageWrap: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
  },
  stagePressable: {
    height: '100%',
    width: '100%',
  },
  stageImage: {
    height: '100%',
    width: '100%',
  },
  bottomDock: {
    backgroundColor: colors.gallery.darkroomSurface,
    borderTopColor: colors.gallery.spineLineDark,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  activeFilename: {
    color: colors.gallery.darkroomMuted,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    textAlign: 'center',
  },
  filmstripContent: {
    gap: spacing[1.5],
    paddingHorizontal: 2,
  },
  stripThumbWrap: {
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 3,
    borderWidth: 1,
    height: 52,
    overflow: 'hidden',
    position: 'relative',
    width: 52,
  },
  stripThumbSelected: {
    borderColor: colors.gallery.darkroomInk,
    borderWidth: 1.8,
  },
  stripThumbImg: {
    height: '100%',
    width: '100%',
  },
  stripIndexTag: {
    backgroundColor: 'rgba(10, 10, 12, 0.72)',
    bottom: 2,
    paddingHorizontal: 3,
    paddingVertical: 1,
    position: 'absolute',
    right: 2,
  },
  stripIndexText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 8.5,
    fontVariant: ['tabular-nums'],
  },
  stripCoverDot: {
    backgroundColor: colors.gallery.darkroomInk,
    borderRadius: 3,
    height: 5,
    left: 4,
    position: 'absolute',
    top: 4,
    width: 5,
  },
  scrubberRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[3],
  },
  playBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  scrubHitArea: {
    flex: 1,
    height: 32,
    justifyContent: 'center',
  },
  scrubTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    height: 2,
    position: 'relative',
    width: '100%',
  },
  scrubFill: {
    backgroundColor: colors.gallery.darkroomInk,
    height: '100%',
  },
  scrubTick: {
    backgroundColor: 'rgba(255, 255, 255, 0.45)',
    borderRadius: 3,
    height: 6,
    marginLeft: -3,
    marginTop: -2,
    position: 'absolute',
    top: 0,
    width: 6,
  },
  scrubTickActive: {
    backgroundColor: colors.gallery.darkroomInk,
    borderRadius: 5,
    height: 10,
    marginLeft: -5,
    marginTop: -4,
    width: 10,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  actionBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: spacing[2],
  },
  actionBtnDisabled: {
    opacity: 0.4,
  },
  actionBtnText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 11,
  },
  pressed: {
    opacity: 0.7,
  },
});
