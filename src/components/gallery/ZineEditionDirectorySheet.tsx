import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  MAX_SAVED_ZINE_EDITIONS_PER_SCOPE,
  reconcileEditionAssetIds,
  type PixorySpace,
  type ZineEditionRecord,
} from '../../database';
import { radius, spacing, typography } from '../../design/tokens';
import type { ZineEditionMode, ZineVolumeSummary } from '../../utils/zineLayoutEngine';
import type { ZinePaperTheme } from './ZinePageRenderer';
import { AppDialog } from '../AppDialog';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { SecureImage } from '../SecureImage';

export interface ZineEditionDirectorySheetProps {
  visible: boolean;
  space: PixorySpace;
  theme: ZinePaperTheme;
  isGlobalScope: boolean;
  volumes: readonly ZineVolumeSummary[];
  /** Total eligible image count in SQLite (may exceed 5,000-image in-memory pool). */
  totalEligibleImageCount?: number;
  activeVolumeIndex: number;
  activeEditionMode: ZineEditionMode;
  savedEditions: readonly ZineEditionRecord[];
  activeSavedEditionId: number | null;
  liveAssetIdSet: ReadonlySet<number>;
  thumbUriByAssetId: ReadonlyMap<number, string>;
  onSelectVolume: (volumeIndex: number) => void;
  onSelectMixEdition: () => void;
  onSelectSavedEdition: (edition: ZineEditionRecord) => void;
  onOpenSaveCurrentModal: () => void;
  onRenameSavedEdition: (editionId: number, title: string, dedication: string | null) => Promise<void>;
  onDeleteSavedEdition: (editionId: number) => Promise<void>;
  onRehydrateEmptyEdition: (editionId: number) => Promise<void>;
  onClose: () => void;
}

function formatDateCompact(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : '';
}

/**
 * WP7 Paper-Styled Bottom Edition Directory Sheet ("典藏画册目录抽屉"):
 * - Replaces cramped popover to comfortably house up to 36 curated saved editions + auto volumes.
 * - Strictly separates Reading Mode (default, zero delete buttons) and Management Mode
 *   (toggled via top-right "管理" for rename / dedication edit / 2-step confirmed deletion).
 * - Gracefully handles empty editions whose original images were all deleted.
 */
export const ZineEditionDirectorySheet = memo(function ZineEditionDirectorySheet({
  visible,
  space,
  theme,
  isGlobalScope,
  volumes,
  totalEligibleImageCount,
  activeVolumeIndex,
  activeEditionMode,
  savedEditions,
  activeSavedEditionId,
  liveAssetIdSet,
  thumbUriByAssetId,
  onSelectVolume,
  onSelectMixEdition,
  onSelectSavedEdition,
  onOpenSaveCurrentModal,
  onRenameSavedEdition,
  onDeleteSavedEdition,
  onRehydrateEmptyEdition,
  onClose,
}: ZineEditionDirectorySheetProps) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const scrollViewRef = useRef<ScrollView | null>(null);
  const scrollToEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { height: keyboardHeightSV } = useReanimatedKeyboardAnimation();
  const baseBottomPad = Math.max(insets.bottom + 14, 22);
  const collapsedMaxSheetHeight = Math.max(380, Math.round(screenHeight * 0.78));
  const expandedKbMaxSheetHeight = Math.max(collapsedMaxSheetHeight, screenHeight - insets.top - 24);
  const keyboardAvoidStyle = useAnimatedStyle(() => {
    const kbH = Math.abs(keyboardHeightSV.value);
    return {
      maxHeight: kbH > 20 ? expandedKbMaxSheetHeight : collapsedMaxSheetHeight,
      paddingBottom: Math.max(baseBottomPad, kbH + 12),
    };
  }, [baseBottomPad, collapsedMaxSheetHeight, expandedKbMaxSheetHeight]);

  const scheduleScrollToEnd = (delayMs: number) => {
    if (scrollToEndTimerRef.current) {
      clearTimeout(scrollToEndTimerRef.current);
    }
    scrollToEndTimerRef.current = setTimeout(() => {
      scrollToEndTimerRef.current = null;
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, delayMs);
  };

  useEffect(
    () => () => {
      if (scrollToEndTimerRef.current) {
        clearTimeout(scrollToEndTimerRef.current);
        scrollToEndTimerRef.current = null;
      }
    },
    [],
  );

  const [isManageMode, setIsManageMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingEdition, setEditingEdition] = useState<ZineEditionRecord | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDedication, setEditDedication] = useState('');
  const [confirmDeleteEdition, setConfirmDeleteEdition] = useState<ZineEditionRecord | null>(null);

  useEffect(() => {
    if (!visible) {
      setIsManageMode(false);
      setSearchQuery('');
      setEditingEdition(null);
      setConfirmDeleteEdition(null);
    }
  }, [visible]);

  const filteredSavedEditions = (() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return savedEditions;
    return savedEditions.filter(
      (ed) =>
        ed.title.toLowerCase().includes(q) ||
        (ed.dedication ? ed.dedication.toLowerCase().includes(q) : false),
    );
  })();

  const surfaceBg = theme.isDark ? '#18191D' : theme.bg;
  const cardBg = theme.isDark ? 'rgba(255,255,255,0.045)' : 'rgba(28,24,20,0.035)';
  const cardActiveBg = theme.isDark ? 'rgba(255,255,255,0.11)' : 'rgba(28,24,20,0.085)';

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={49}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.root}>
        <PersonalStealthCurtain space={space} />
        <Pressable
          accessibilityLabel="关闭画册目录"
          onPress={onClose}
          style={styles.backdrop}
        />

        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: surfaceBg,
              borderColor: theme.hairline,
            },
            keyboardAvoidStyle,
          ]}
        >
          <View style={styles.handleWrap}>
            <View style={[styles.handleBar, { backgroundColor: theme.hairline }]} />
          </View>

          {/* Header */}
          <View style={[styles.headerRow, { borderBottomColor: theme.hairline }]}>
            <View style={styles.headerLeft}>
              <Text style={[styles.headerTitle, { color: theme.inkPrimary }]}>
                {isGlobalScope ? '全库画册目录' : '画册版本目录'}
              </Text>
              <Text style={[styles.headerMeta, { color: theme.inkMuted }]}>
                {`SAVED ${savedEditions.length}/${MAX_SAVED_ZINE_EDITIONS_PER_SCOPE}`}
              </Text>
            </View>
            <View style={styles.headerActions}>
              {savedEditions.length > 0 ? (
                <Pressable
                  accessibilityLabel={isManageMode ? '退出管理态' : '管理已存版本'}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setIsManageMode((v) => !v);
                    setEditingEdition(null);
                  }}
                  style={[
                    styles.manageToggleBtn,
                    {
                      borderColor: theme.hairline,
                      backgroundColor: isManageMode ? theme.inkPrimary : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.manageToggleText,
                      { color: isManageMode ? surfaceBg : theme.inkPrimary },
                    ]}
                  >
                    {isManageMode ? '完成' : '管理'}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityLabel="关闭画册目录"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              >
                <Ionicons color={theme.inkSecondary} name="close" size={18} />
              </Pressable>
            </View>
          </View>

          <ScrollView
            bounces={false}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            ref={scrollViewRef}
            showsVerticalScrollIndicator={false}
          >
            {/* Primary Reading CTA: Save current layout as a permanent edition */}
            {!isManageMode ? (
              <Pressable
                accessibilityLabel="将当前版面存为典藏版本"
                accessibilityRole="button"
                disabled={savedEditions.length >= MAX_SAVED_ZINE_EDITIONS_PER_SCOPE}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  onClose();
                  onOpenSaveCurrentModal();
                }}
                style={({ pressed }) => [
                  styles.saveCtaBtn,
                  {
                    borderColor: theme.hairline,
                    backgroundColor: cardBg,
                  },
                  savedEditions.length >= MAX_SAVED_ZINE_EDITIONS_PER_SCOPE && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons color={theme.inkPrimary} name="bookmark-outline" size={15} />
                <Text style={[styles.saveCtaText, { color: theme.inkPrimary }]}>
                  {savedEditions.length >= MAX_SAVED_ZINE_EDITIONS_PER_SCOPE
                    ? `已达 ${MAX_SAVED_ZINE_EDITIONS_PER_SCOPE} 版上限（请进入管理态清理）`
                    : '将当前版面存为新典藏版'}
                </Text>
              </Pressable>
            ) : (
              <Text style={[styles.manageNotice, { color: theme.inkMuted }]}>
                管理态：可重命名、修改扉页题词或删除已珍藏版本；阅读态默认隐藏删除入口以防误触。
              </Text>
            )}

            {/* Section 1: Saved Curated Editions (up to 36) */}
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: theme.inkSecondary }]}>已珍藏版本</Text>
              <Text style={[styles.sectionMono, { color: theme.inkMuted }]}>
                {`${String(savedEditions.length).padStart(2, '0')} EDITIONS`}
              </Text>
            </View>

            {savedEditions.length === 0 ? (
              <View style={[styles.emptySavedBox, { borderColor: theme.hairline }]}>
                <Text style={[styles.emptySavedText, { color: theme.inkMuted }]}>
                  {`尚未珍藏独立版本。点击上方按钮即可定格当前排版、纸材与装裱工艺，最多可保存 ${MAX_SAVED_ZINE_EDITIONS_PER_SCOPE} 版。`}
                </Text>
              </View>
            ) : (
              <View style={styles.listStack}>
                {savedEditions.length > 8 ? (
                  <TextInput
                    onChangeText={setSearchQuery}
                    placeholder="搜索版本名称或扉页题词…"
                    placeholderTextColor={theme.inkMuted}
                    style={[
                      styles.input,
                      {
                        backgroundColor: cardBg,
                        borderColor: theme.hairline,
                        color: theme.inkPrimary,
                        marginBottom: 4,
                      },
                    ]}
                    value={searchQuery}
                  />
                ) : null}
                {filteredSavedEditions.length === 0 ? (
                  <Text style={[styles.emptySavedText, { color: theme.inkMuted, paddingVertical: 8 }]}>
                    未找到匹配的珍藏版本
                  </Text>
                ) : null}
                {filteredSavedEditions.map((edition) => {
                  const reconciled = reconcileEditionAssetIds(edition.assetIds, liveAssetIdSet);
                  const isActive = activeSavedEditionId === edition.id;
                  const coverUri =
                    (edition.coverAssetId != null ? thumbUriByAssetId.get(edition.coverAssetId) : undefined) ??
                    (reconciled.liveIds[0] != null ? thumbUriByAssetId.get(reconciled.liveIds[0]) : undefined) ??
                    null;

                  return (
                    <View
                      key={edition.id}
                      style={[
                        styles.editionRow,
                        {
                          backgroundColor: isActive ? cardActiveBg : cardBg,
                          borderColor: isActive ? theme.inkSecondary : theme.hairline,
                        },
                      ]}
                    >
                      <Pressable
                        disabled={isManageMode || reconciled.isEmpty}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          onSelectSavedEdition(edition);
                          onClose();
                        }}
                        style={styles.editionRowMain}
                      >
                        <View style={[styles.editionThumb, { borderColor: theme.hairline }]}>
                          {coverUri ? (
                            <SecureImage
                              allowDownscaling
                              contentFit="cover"
                              space={space}
                              style={StyleSheet.absoluteFill}
                              transition={0}
                              uri={coverUri}
                            />
                          ) : (
                            <Ionicons color={theme.inkMuted} name="book-outline" size={16} />
                          )}
                        </View>
                        <View style={styles.editionCopy}>
                          <View style={styles.editionTitleLine}>
                            <Text
                              numberOfLines={1}
                              style={[styles.editionTitle, { color: theme.inkPrimary }]}
                            >
                              {edition.title}
                            </Text>
                            {isActive ? (
                              <Text style={[styles.activeTag, { color: theme.inkSecondary }]}>阅读中</Text>
                            ) : null}
                          </View>
                          {edition.dedication ? (
                            <Text
                              numberOfLines={1}
                              style={[styles.editionDedication, { color: theme.inkSecondary }]}
                            >
                              {edition.dedication}
                            </Text>
                          ) : null}
                          <Text style={[styles.editionMeta, { color: theme.inkMuted }]}>
                            {reconciled.isEmpty
                              ? '原图已全部移出'
                              : `${reconciled.liveIds.length} 幅 · ${formatDateCompact(edition.updatedAt)}`}
                          </Text>
                        </View>
                      </Pressable>

                      {/* Empty edition graceful recovery even in reading mode */}
                      {reconciled.isEmpty && !isManageMode ? (
                        <View style={styles.emptyActionsRow}>
                          <Pressable
                            onPress={() => void onRehydrateEmptyEdition(edition.id)}
                            style={[styles.inlineGhostBtn, { borderColor: theme.hairline }]}
                          >
                            <Text style={[styles.inlineGhostBtnText, { color: theme.inkPrimary }]}>
                              重编当前图
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => setConfirmDeleteEdition(edition)}
                            style={[styles.inlineGhostBtn, { borderColor: theme.hairline }]}
                          >
                            <Text style={[styles.inlineGhostBtnText, { color: '#C95B4B' }]}>删除</Text>
                          </Pressable>
                        </View>
                      ) : null}

                      {/* Management Mode controls ONLY (strict separation from Reading Mode) */}
                      {isManageMode ? (
                        <View style={styles.manageRowActions}>
                          <Pressable
                            accessibilityLabel={`编辑 ${edition.title}`}
                            hitSlop={6}
                            onPress={() => {
                              setEditingEdition(edition);
                              setEditTitle(edition.title);
                              setEditDedication(edition.dedication ?? '');
                              scheduleScrollToEnd(80);
                            }}
                            style={[styles.iconAction, { borderColor: theme.hairline }]}
                          >
                            <Ionicons color={theme.inkPrimary} name="pencil-outline" size={14} />
                          </Pressable>
                          <Pressable
                            accessibilityLabel={`删除 ${edition.title}`}
                            hitSlop={6}
                            onPress={() => setConfirmDeleteEdition(edition)}
                            style={[styles.iconAction, { borderColor: 'rgba(201,91,75,0.36)' }]}
                          >
                            <Ionicons color="#C95B4B" name="trash-outline" size={14} />
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}

            {/* Inline rename / dedication editor inside Management Mode */}
            {isManageMode && editingEdition ? (
              <View style={[styles.inlineEditCard, { borderColor: theme.hairline, backgroundColor: cardBg }]}>
                <Text style={[styles.inlineEditHeading, { color: theme.inkPrimary }]}>编辑版本信息</Text>
                <TextInput
                  maxLength={60}
                  onChangeText={setEditTitle}
                  onFocus={() => scheduleScrollToEnd(120)}
                  placeholder="输入版本名称"
                  placeholderTextColor={theme.inkMuted}
                  style={[styles.input, { color: theme.inkPrimary, borderColor: theme.hairline }]}
                  value={editTitle}
                />
                <TextInput
                  maxLength={120}
                  onChangeText={setEditDedication}
                  onFocus={() => scheduleScrollToEnd(120)}
                  placeholder="可选：扉页题词或策展短记"
                  placeholderTextColor={theme.inkMuted}
                  style={[styles.input, { color: theme.inkPrimary, borderColor: theme.hairline }]}
                  value={editDedication}
                />
                <View style={styles.inlineEditBtns}>
                  <Pressable
                    onPress={() => setEditingEdition(null)}
                    style={[styles.inlineGhostBtn, { borderColor: theme.hairline }]}
                  >
                    <Text style={[styles.inlineGhostBtnText, { color: theme.inkSecondary }]}>取消</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      const target = editingEdition;
                      setEditingEdition(null);
                      void onRenameSavedEdition(target.id, editTitle, editDedication.trim() || null);
                    }}
                    style={[styles.inlinePrimaryBtn, { backgroundColor: theme.inkPrimary }]}
                  >
                    <Text style={[styles.inlinePrimaryBtnText, { color: surfaceBg }]}>保存修改</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {/* Section 2: Auto Volumes & Random Mix (hidden while managing saved editions) */}
            {!isManageMode ? (
              <>
                <View style={[styles.sectionHeader, styles.sectionHeaderSpaced]}>
                  <Text style={[styles.sectionTitle, { color: theme.inkSecondary }]}>自动分册与混编</Text>
                  <Text style={[styles.sectionMono, { color: theme.inkMuted }]}>
                    {totalEligibleImageCount && totalEligibleImageCount > 5000
                      ? `${totalEligibleImageCount} 张 · 按卷懒加载`
                      : `${volumes.length} VOLS`}
                  </Text>
                </View>

                <View style={styles.autoVolumesGrid}>
                  {volumes.map((vol) => {
                    const active =
                      activeSavedEditionId == null &&
                      activeEditionMode === 'volume' &&
                      activeVolumeIndex === vol.volumeIndex;
                    return (
                      <Pressable
                        key={`vol-${vol.volumeIndex}`}
                        onPress={() => {
                          onSelectVolume(vol.volumeIndex);
                          onClose();
                        }}
                        style={({ pressed }) => [
                          styles.volChip,
                          {
                            backgroundColor: active ? cardActiveBg : cardBg,
                            borderColor: active ? theme.inkSecondary : theme.hairline,
                          },
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={[styles.volChipCode, { color: theme.inkPrimary }]}>
                          {`VOL.${String(vol.volumeIndex + 1).padStart(2, '0')}`}
                        </Text>
                        <Text style={[styles.volChipMeta, { color: theme.inkMuted }]}>
                          {`${vol.imageCount} 幅`}
                        </Text>
                      </Pressable>
                    );
                  })}

                  <Pressable
                    onPress={() => {
                      onSelectMixEdition();
                      onClose();
                    }}
                    style={({ pressed }) => [
                      styles.volChip,
                      {
                        backgroundColor:
                          activeSavedEditionId == null && activeEditionMode === 'mix'
                            ? cardActiveBg
                            : cardBg,
                        borderColor:
                          activeSavedEditionId == null && activeEditionMode === 'mix'
                            ? theme.inkSecondary
                            : theme.hairline,
                      },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.volChipCode, { color: theme.inkPrimary }]}>随机混编 MIX</Text>
                    <Text style={[styles.volChipMeta, { color: theme.inkMuted }]}>跨卷重排</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </ScrollView>
        </Animated.View>

        <AppDialog
          danger
          message={`确认删除已珍藏画册「${confirmDeleteEdition?.title ?? ''}」吗？此操作仅移除该画册编排记录，不会删除任何原始素材图片。`}
          onClose={() => setConfirmDeleteEdition(null)}
          onPrimary={() => {
            const target = confirmDeleteEdition;
            setConfirmDeleteEdition(null);
            if (target) {
              void onDeleteSavedEdition(target.id);
            }
          }}
          primaryLabel="确认删除版本"
          secondaryLabel="取消"
          space={space}
          title="删除画册版本"
          tone={theme.isDark ? 'dark' : 'light'}
          visible={confirmDeleteEdition != null}
        />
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
    borderRadius: 2,
    height: 3.5,
    width: 34,
  },
  headerRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 11,
    paddingHorizontal: spacing[4],
    paddingTop: 4,
  },
  headerLeft: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: 8,
  },
  headerTitle: {
    ...typography.createControlLabelStyle(15),
    fontFamily: typography.family.sansMedium,
  },
  headerMeta: {
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  manageToggleBtn: {
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 4,
  },
  manageToggleText: {
    ...typography.createControlLabelStyle(11.5),
    fontFamily: typography.family.sansMedium,
  },
  closeBtn: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  scrollContent: {
    gap: 10,
    paddingHorizontal: spacing[4],
    paddingTop: 12,
  },
  saveCtaBtn: {
    alignItems: 'center',
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 7,
    height: 40,
    justifyContent: 'center',
  },
  saveCtaText: {
    ...typography.createControlLabelStyle(12.5),
    fontFamily: typography.family.sansMedium,
  },
  manageNotice: {
    ...typography.createControlLabelStyle(11),
    lineHeight: 16,
  },
  sectionHeader: {
    alignItems: 'baseline',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  sectionHeaderSpaced: {
    marginTop: 8,
  },
  sectionTitle: {
    ...typography.createControlLabelStyle(12),
    fontFamily: typography.family.sansMedium,
  },
  sectionMono: {
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.8,
  },
  emptySavedBox: {
    borderRadius: 11,
    borderStyle: 'dashed',
    borderWidth: 1,
    padding: 13,
  },
  emptySavedText: {
    ...typography.createControlLabelStyle(11.5),
    lineHeight: 17,
  },
  listStack: {
    gap: 8,
  },
  editionRow: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    padding: 9,
  },
  editionRowMain: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 10,
  },
  editionThumb: {
    alignItems: 'center',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    height: 46,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 36,
  },
  editionCopy: {
    flex: 1,
    gap: 2,
  },
  editionTitleLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  editionTitle: {
    ...typography.createControlLabelStyle(13),
    flexShrink: 1,
    fontFamily: typography.family.sansMedium,
  },
  activeTag: {
    fontFamily: typography.family.mono,
    fontSize: 9.5,
  },
  editionDedication: {
    ...typography.createControlLabelStyle(11),
  },
  editionMeta: {
    fontFamily: typography.family.mono,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  manageRowActions: {
    flexDirection: 'row',
    gap: 6,
  },
  iconAction: {
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  emptyActionsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  inlineEditCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
    padding: 12,
  },
  inlineEditHeading: {
    ...typography.createControlLabelStyle(12.5),
    fontFamily: typography.family.sansMedium,
  },
  input: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  inlineEditBtns: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'flex-end',
  },
  inlineGhostBtn: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  inlineGhostBtnText: {
    ...typography.createControlLabelStyle(11.5),
  },
  inlinePrimaryBtn: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  inlinePrimaryBtnText: {
    ...typography.createControlLabelStyle(11.5),
    fontFamily: typography.family.sansMedium,
  },
  autoVolumesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  volChip: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    minWidth: 96,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  volChipCode: {
    fontFamily: typography.family.mono,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  volChipMeta: {
    ...typography.createControlLabelStyle(10),
    marginTop: 2,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.7,
  },
});
