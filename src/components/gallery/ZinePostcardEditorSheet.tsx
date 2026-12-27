import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageListItem, PixorySpace } from '../../database';
import { typography } from '../../design/tokens';
import type {
  PostcardExportSide,
  PostcardTextOverrides,
} from '../../utils/postcardLayoutEngine';
import type { ZineImageAsset } from '../../utils/zineLayoutEngine';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { SecureImage } from '../SecureImage';
import {
  ZineEditorAssetPickerPanel,
  type ZineEditorPickerMode,
} from './ZineEditorAssetPickerPanel';

export interface ZineEditorSlot {
  slotKey: string;
  /** Currently placed image (`null` means the original image was removed, leaving a refillable slot). */
  image: ZineImageAsset | null;
  /** Original image that occupied this slot when opening the editor (`null` for newly added slots). */
  originalImage: ZineImageAsset | null;
}

export interface ZinePostcardEditorSheetProps {
  visible: boolean;
  space: PixorySpace;
  ipId?: number | null;
  initialGroupId?: number | null;
  initialTagId?: number | null;
  exportSide: PostcardExportSide;
  slots: ReadonlyArray<ZineEditorSlot>;
  bookPageUsageByImageId?: ReadonlyMap<number, ReadonlyArray<number>>;
  editingPageNumber?: number;
  maxImages: number;
  styleLimitLabel: string;
  defaultTitle: string;
  defaultSubtitle: string;
  defaultPlateLabel: string;
  primaryNote?: string | null;
  textOverrides: PostcardTextOverrides;
  onChangeSlots: (nextSlots: ZineEditorSlot[]) => void;
  onAssetPicked?: (asset: ImageListItem) => void;
  onChangeTextOverrides: (next: PostcardTextOverrides) => void;
  onResetAll: () => void;
  onClose: () => void;
}

type PickerTarget =
  | { mode: 'replace' | 'fill'; slotKey: string; slotIndex: number }
  | { mode: 'add' }
  | null;

const INPUT_STYLE = typography.createSingleLineInputStyle(13);

/**
 * Compact darkroom editor sheet for Zine page & postcard editing:
 * - Slot-based artwork editing: replace any image (even on solo pages), remove & refill deleted positions,
 *   or add new images up to the active Zine style's max limit via the integrated darkroom asset picker.
 * - Front-face custom title, date/subtitle, and plate label (empty string cleanly hides the line).
 * - Optional one-tap fill from the artwork's curatorial note (`image_assets.note`).
 */
export const ZinePostcardEditorSheet = memo(function ZinePostcardEditorSheet({
  visible,
  space,
  ipId,
  initialGroupId = null,
  initialTagId = null,
  exportSide,
  slots,
  bookPageUsageByImageId,
  editingPageNumber,
  maxImages,
  styleLimitLabel,
  defaultTitle,
  defaultSubtitle,
  defaultPlateLabel,
  primaryNote,
  textOverrides,
  onChangeSlots,
  onAssetPicked,
  onChangeTextOverrides,
  onResetAll,
  onClose,
}: ZinePostcardEditorSheetProps) {
  const insets = useSafeAreaInsets();
  const defaultBackNote = primaryNote?.trim() ?? '';

  const draftsRef = useRef({
    title: '',
    subtitle: '',
    plate: '',
    backNote: '',
  });
  const [defaultFields, setDefaultFields] = useState({
    title: '',
    subtitle: '',
    plate: '',
    backNote: '',
  });
  const [fieldKeys, setFieldKeys] = useState({
    title: 0,
    subtitle: 0,
    plate: 0,
    backNote: 0,
  });
  const [hasFieldText, setHasFieldText] = useState({
    title: false,
    subtitle: false,
    plate: false,
    backNote: false,
  });
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>(null);
  const wasVisibleRef = useRef(false);
  const dirtyFieldsRef = useRef<{
    title: boolean;
    subtitle: boolean;
    plate: boolean;
    backNote: boolean;
  }>({ title: false, subtitle: false, plate: false, backNote: false });
  const pendingResetSyncRef = useRef(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushCommitDrafts = useCallback(() => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const dirty = dirtyFieldsRef.current;
    if (!dirty.title && !dirty.subtitle && !dirty.plate && !dirty.backNote) {
      return;
    }
    const { title, subtitle, plate, backNote } = draftsRef.current;
    const nextOverrides = {
      title: dirty.title ? (title === defaultTitle ? undefined : title) : textOverrides.title,
      subtitle: dirty.subtitle
        ? subtitle === defaultSubtitle
          ? undefined
          : subtitle
        : textOverrides.subtitle,
      plateLabel: dirty.plate
        ? plate === defaultPlateLabel
          ? undefined
          : plate
        : textOverrides.plateLabel,
      backNote: dirty.backNote
        ? backNote === defaultBackNote
          ? undefined
          : backNote
        : textOverrides.backNote,
    };
    dirtyFieldsRef.current = { title: false, subtitle: false, plate: false, backNote: false };
    onChangeTextOverrides(nextOverrides);
  }, [
    defaultBackNote,
    defaultPlateLabel,
    defaultSubtitle,
    defaultTitle,
    onChangeTextOverrides,
    textOverrides,
  ]);

  const scheduleCommitDrafts = useCallback(() => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = setTimeout(() => {
      syncTimerRef.current = null;
      flushCommitDrafts();
    }, 220);
  }, [flushCommitDrafts]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) {
        clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, []);

  // Sync defaults on closed -> open transition (or right after an explicit reset once parent default props update)
  useEffect(() => {
    const opening = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible) {
      setPickerTarget(null);
      dirtyFieldsRef.current = { title: false, subtitle: false, plate: false, backNote: false };
      pendingResetSyncRef.current = false;
      return;
    }
    if (!opening && !pendingResetSyncRef.current) return;
    pendingResetSyncRef.current = false;
    dirtyFieldsRef.current = { title: false, subtitle: false, plate: false, backNote: false };
    const init = {
      title: textOverrides.title !== undefined ? textOverrides.title : defaultTitle,
      subtitle: textOverrides.subtitle !== undefined ? textOverrides.subtitle : defaultSubtitle,
      plate: textOverrides.plateLabel !== undefined ? textOverrides.plateLabel : defaultPlateLabel,
      backNote: textOverrides.backNote !== undefined ? textOverrides.backNote : defaultBackNote,
    };
    draftsRef.current = init;
    setDefaultFields(init);
    setHasFieldText({
      title: init.title.length > 0,
      subtitle: init.subtitle.length > 0,
      plate: init.plate.length > 0,
      backNote: init.backNote.length > 0,
    });
    setFieldKeys((prev) => ({
      title: prev.title + 1,
      subtitle: prev.subtitle + 1,
      plate: prev.plate + 1,
      backNote: prev.backNote + 1,
    }));
    if (opening) {
      setPickerTarget(null);
    }
  }, [defaultBackNote, defaultPlateLabel, defaultSubtitle, defaultTitle, textOverrides, visible]);

  const handleCloseFlush = useCallback(() => {
    flushCommitDrafts();
    setPickerTarget(null);
    onClose();
  }, [flushCommitDrafts, onClose]);

  const applyProgrammaticField = useCallback(
    (field: 'title' | 'subtitle' | 'plate' | 'backNote', value: string) => {
      draftsRef.current = { ...draftsRef.current, [field]: value };
      dirtyFieldsRef.current[field] = true;
      setDefaultFields((prev) => ({ ...prev, [field]: value }));
      setHasFieldText((prev) =>
        prev[field] === (value.length > 0) ? prev : { ...prev, [field]: value.length > 0 },
      );
      setFieldKeys((prev) => ({ ...prev, [field]: prev[field] + 1 }));
      flushCommitDrafts();
    },
    [flushCommitDrafts],
  );

  const handleTypingField = useCallback(
    (field: 'title' | 'subtitle' | 'plate' | 'backNote', val: string) => {
      draftsRef.current[field] = val;
      dirtyFieldsRef.current[field] = true;
      const nonEmpty = val.length > 0;
      setHasFieldText((prev) => (prev[field] === nonEmpty ? prev : { ...prev, [field]: nonEmpty }));
      scheduleCommitDrafts();
    },
    [scheduleCommitDrafts],
  );

  const activeImages = useMemo(
    () => slots.map((s) => s.image).filter((img): img is ZineImageAsset => img != null),
    [slots],
  );
  const activeImageIds = useMemo(() => activeImages.map((img) => img.id), [activeImages]);
  const activeCount = activeImages.length;
  const canAddMore = activeCount < maxImages;

  const hasSlotMutations = useMemo(
    () =>
      slots.some(
        (s) =>
          s.originalImage == null ||
          s.image == null ||
          s.image.id !== s.originalImage.id,
      ),
    [slots],
  );

  const handleRemoveSlot = useCallback(
    (slotKey: string) => {
      if (activeCount <= 1) return;
      void Haptics.selectionAsync().catch(() => undefined);
      const next = slots
        .map((s) => {
          if (s.slotKey !== slotKey) return s;
          // Original slot turns into an in-place refillable empty slot; newly added slot removes cleanly
          if (s.originalImage != null) {
            return { ...s, image: null };
          }
          return null;
        })
        .filter((s): s is ZineEditorSlot => s != null);
      onChangeSlots(next);
      setPickerTarget((cur) =>
        cur && cur.mode !== 'add' && cur.slotKey === slotKey ? null : cur,
      );
    },
    [activeCount, onChangeSlots, slots],
  );

  const handleRestoreOriginalSlot = useCallback(
    (slotKey: string) => {
      const target = slots.find((s) => s.slotKey === slotKey);
      if (!target?.originalImage) return;
      if (target.image == null && activeCount >= maxImages) return;
      void Haptics.selectionAsync().catch(() => undefined);
      const orig = target.originalImage;
      const next = slots.map((s) => (s.slotKey === slotKey ? { ...s, image: orig } : s));
      onChangeSlots(next);
      setPickerTarget((cur) =>
        cur && cur.mode !== 'add' && cur.slotKey === slotKey ? null : cur,
      );
    },
    [activeCount, maxImages, onChangeSlots, slots],
  );

  const handleRestoreAllSlots = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    let restoredActive = 0;
    const restored = slots
      .filter((s) => s.originalImage != null)
      .map((s) => {
        if (restoredActive < maxImages) {
          restoredActive += 1;
          return { ...s, image: s.originalImage };
        }
        return { ...s, image: null };
      });
    if (restored.length > 0) {
      onChangeSlots(restored);
    }
    setPickerTarget(null);
  }, [maxImages, onChangeSlots, slots]);

  const handlePickAssetFromPanel = useCallback(
    (picked: ImageListItem) => {
      if (!pickerTarget) return;
      onAssetPicked?.(picked);

      if (pickerTarget.mode === 'add') {
        const existingIdx = slots.findIndex((s) => s.image?.id === picked.id);
        if (existingIdx >= 0) {
          // Toggle off if already selected and > 1 images remain
          if (activeCount > 1) {
            handleRemoveSlot(slots[existingIdx].slotKey);
          }
          return;
        }
        if (activeCount >= maxImages) return;
        const nextSlots: ZineEditorSlot[] = [
          ...slots,
          {
            slotKey: `added-${picked.id}-${Date.now()}`,
            image: picked,
            originalImage: null,
          },
        ];
        onChangeSlots(nextSlots);
        if (activeCount + 1 >= maxImages) {
          setPickerTarget(null);
        }
        return;
      }

      // Replace or Fill specific slot in-place
      const targetIdx = slots.findIndex((s) => s.slotKey === pickerTarget.slotKey);
      if (targetIdx < 0) {
        setPickerTarget(null);
        return;
      }
      const currentTargetImg = slots[targetIdx].image;
      const dupIdx = slots.findIndex(
        (s, idx) => idx !== targetIdx && s.image?.id === picked.id,
      );
      const nextSlots = slots.map((s, idx) => {
        if (idx === targetIdx) {
          return { ...s, image: picked };
        }
        // If user chose an image already in another slot, swap cleanly so zero duplicates arise
        if (dupIdx >= 0 && idx === dupIdx) {
          return { ...s, image: currentTargetImg };
        }
        return s;
      });
      onChangeSlots(nextSlots);
      setPickerTarget(null);
    },
    [
      activeCount,
      handleRemoveSlot,
      maxImages,
      onAssetPicked,
      onChangeSlots,
      pickerTarget,
      slots,
    ],
  );

  if (!visible) return null;

  const trimmedNote = defaultBackNote;
  const isDualSide = exportSide === 'dual';

  const pickerMode: ZineEditorPickerMode = pickerTarget?.mode ?? 'add';
  const pickerLabel =
    pickerTarget?.mode === 'replace'
      ? `更换第 ${pickerTarget.slotIndex + 1} 张画面`
      : pickerTarget?.mode === 'fill'
        ? `为空位 #${pickerTarget.slotIndex + 1} 补入新图`
        : `添加画面（${activeCount}/${maxImages}）`;

  return (
    <InWindowModal animationType="fade" onRequestClose={handleCloseFlush} transparent visible={visible}>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <Pressable onPress={handleCloseFlush} style={StyleSheet.absoluteFill} />

        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          <View style={styles.headerRow}>
            <Text style={styles.headerTitle}>编辑页面</Text>
            <Pressable
              accessibilityLabel="恢复默认页面"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                if (syncTimerRef.current) {
                  clearTimeout(syncTimerRef.current);
                  syncTimerRef.current = null;
                }
                dirtyFieldsRef.current = {
                  title: false,
                  subtitle: false,
                  plate: false,
                  backNote: false,
                };
                pendingResetSyncRef.current = true;
                onResetAll();
                setPickerTarget(null);
              }}
              style={({ pressed }) => [styles.resetBtn, pressed && styles.pressed]}
            >
              <Text style={styles.resetBtnText}>恢复默认</Text>
            </Pressable>
          </View>

          <ScrollView
            bounces={false}
            contentContainerStyle={styles.sheetScrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.sheetScroll}
          >
            {/* Slot-based artwork management: replace, delete+refill in place, or add up to style limit */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionLabelRow}>
                <Text style={styles.sectionLabel}>
                  画面作品（{activeCount}/{maxImages} · {styleLimitLabel}）
                </Text>
                {hasSlotMutations ? (
                  <Pressable hitSlop={6} onPress={handleRestoreAllSlots}>
                    <Text style={styles.restoreLink}>恢复原图</Text>
                  </Pressable>
                ) : null}
              </View>

              <ScrollView
                contentContainerStyle={styles.thumbRow}
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
              >
                {slots.map((slot, slotIdx) => {
                  const isSelectedForPick =
                    pickerTarget != null &&
                    pickerTarget.mode !== 'add' &&
                    pickerTarget.slotKey === slot.slotKey;

                  if (!slot.image) {
                    const canFill = activeCount < maxImages;
                    return (
                      <View key={slot.slotKey} style={styles.slotWrap}>
                        <Pressable
                          accessibilityLabel={`第 ${slotIdx + 1} 格已移除，轻点补入新图`}
                          disabled={!canFill}
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined);
                            setPickerTarget((cur) =>
                              cur && cur.mode !== 'add' && cur.slotKey === slot.slotKey
                                ? null
                                : { mode: 'fill', slotKey: slot.slotKey, slotIndex: slotIdx },
                            );
                          }}
                          style={({ pressed }) => [
                            styles.emptySlotCard,
                            isSelectedForPick && styles.slotCardTargeted,
                            !canFill && styles.slotCardDisabled,
                            pressed && canFill && styles.pressed,
                          ]}
                        >
                          <Ionicons
                            color={isSelectedForPick ? '#F4F4F2' : 'rgba(244,244,242,0.62)'}
                            name="add"
                            size={18}
                          />
                          <Text style={styles.emptySlotLabel}>补位</Text>
                        </Pressable>

                        {slot.originalImage && canFill ? (
                          <Pressable
                            accessibilityLabel="恢复该位置原图"
                            hitSlop={6}
                            onPress={() => handleRestoreOriginalSlot(slot.slotKey)}
                            style={[styles.thumbBadge, styles.thumbBadgeRestore]}
                          >
                            <Ionicons color="#F4F4F2" name="refresh" size={10} />
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  }

                  const uri = slot.image.thumbnailFileUri || slot.image.originalFileUri || '';
                  const canRemove = activeCount > 1;
                  return (
                    <View key={slot.slotKey} style={styles.slotWrap}>
                      <Pressable
                        accessibilityLabel={`轻点更换第 ${slotIdx + 1} 张图片`}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setPickerTarget((cur) =>
                            cur && cur.mode !== 'add' && cur.slotKey === slot.slotKey
                              ? null
                              : { mode: 'replace', slotKey: slot.slotKey, slotIndex: slotIdx },
                          );
                        }}
                        style={({ pressed }) => [
                          styles.thumbItem,
                          isSelectedForPick && styles.slotCardTargeted,
                          pressed && styles.pressed,
                        ]}
                      >
                        {uri ? (
                          <SecureImage
                            contentFit="cover"
                            space={space}
                            style={StyleSheet.absoluteFill}
                            transition={0}
                            uri={uri}
                          />
                        ) : null}
                        <View style={styles.slotBottomPill}>
                          <Text style={styles.slotBottomPillText}>
                            {isSelectedForPick ? '更换中' : '更换'}
                          </Text>
                        </View>
                      </Pressable>

                      {canRemove ? (
                        <Pressable
                          accessibilityLabel={`移除第 ${slotIdx + 1} 张图片`}
                          hitSlop={6}
                          onPress={() => handleRemoveSlot(slot.slotKey)}
                          style={[styles.thumbBadge, styles.thumbBadgeRemove]}
                        >
                          <Ionicons color="#F4F4F2" name="close" size={11} />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}

                {canAddMore ? (
                  <Pressable
                    accessibilityLabel="添加新图片到当前页"
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setPickerTarget((cur) => (cur?.mode === 'add' ? null : { mode: 'add' }));
                    }}
                    style={({ pressed }) => [
                      styles.addSlotCard,
                      pickerTarget?.mode === 'add' && styles.slotCardTargeted,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      color={pickerTarget?.mode === 'add' ? '#F4F4F2' : 'rgba(244,244,242,0.72)'}
                      name="add"
                      size={19}
                    />
                    <Text style={styles.addSlotLabel}>添加</Text>
                  </Pressable>
                ) : null}
              </ScrollView>

              {/* Inline darkroom virtualized asset picker */}
              <ZineEditorAssetPickerPanel
                activeImageIds={activeImageIds}
                bookPageUsageByImageId={bookPageUsageByImageId}
                canAddMore={canAddMore}
                editingPageNumber={editingPageNumber}
                initialGroupId={initialGroupId}
                initialTagId={initialTagId}
                ipId={ipId}
                mode={pickerMode}
                onClose={() => setPickerTarget(null)}
                onPickImage={handlePickAssetFromPanel}
                slotLabel={pickerLabel}
                space={space}
                visible={pickerTarget != null}
              />
            </View>

            {/* Front text fields (empty = hide cleanly) */}
            <View style={styles.sectionBlock}>
              <View style={styles.fieldRow}>
                <Text style={styles.fieldLabel}>主标题</Text>
                <View style={styles.inputShell}>
                  <TextInput
                    defaultValue={defaultFields.title}
                    key={`title-${fieldKeys.title}`}
                    onBlur={flushCommitDrafts}
                    onChangeText={(val) => handleTypingField('title', val)}
                    onSubmitEditing={flushCommitDrafts}
                    placeholder="留空则隐藏标题"
                    placeholderTextColor="rgba(244, 244, 242, 0.34)"
                    returnKeyType="done"
                    style={[INPUT_STYLE, styles.textInput]}
                  />
                  {hasFieldText.title ? (
                    <Pressable
                      hitSlop={8}
                      onPress={() => applyProgrammaticField('title', '')}
                    >
                      <Ionicons color="rgba(244,244,242,0.5)" name="close-circle" size={15} />
                    </Pressable>
                  ) : null}
                </View>
              </View>

              <View style={styles.fieldRow}>
                <Text style={styles.fieldLabel}>日期/副注</Text>
                <View style={styles.inputShell}>
                  <TextInput
                    defaultValue={defaultFields.subtitle}
                    key={`subtitle-${fieldKeys.subtitle}`}
                    onBlur={flushCommitDrafts}
                    onChangeText={(val) => handleTypingField('subtitle', val)}
                    onSubmitEditing={flushCommitDrafts}
                    placeholder="留空则隐藏副注"
                    placeholderTextColor="rgba(244, 244, 242, 0.34)"
                    returnKeyType="done"
                    style={[INPUT_STYLE, styles.textInput]}
                  />
                  {hasFieldText.subtitle ? (
                    <Pressable
                      hitSlop={8}
                      onPress={() => applyProgrammaticField('subtitle', '')}
                    >
                      <Ionicons color="rgba(244,244,242,0.5)" name="close-circle" size={15} />
                    </Pressable>
                  ) : null}
                </View>
              </View>

              {trimmedNote.length > 0 ? (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    applyProgrammaticField('subtitle', trimmedNote);
                  }}
                  style={({ pressed }) => [styles.noteQuickPill, pressed && styles.pressed]}
                >
                  <Ionicons color="rgba(244,244,242,0.72)" name="sparkles-outline" size={11} />
                  <Text numberOfLines={1} style={styles.noteQuickText}>
                    填入作品手记：{trimmedNote}
                  </Text>
                </Pressable>
              ) : null}

              <View style={styles.fieldRow}>
                <Text style={styles.fieldLabel}>编号眉标</Text>
                <View style={styles.inputShell}>
                  <TextInput
                    defaultValue={defaultFields.plate}
                    key={`plate-${fieldKeys.plate}`}
                    onBlur={flushCommitDrafts}
                    onChangeText={(val) => handleTypingField('plate', val)}
                    onSubmitEditing={flushCommitDrafts}
                    placeholder="留空则隐藏编号"
                    placeholderTextColor="rgba(244, 244, 242, 0.34)"
                    returnKeyType="done"
                    style={[INPUT_STYLE, styles.textInput]}
                  />
                  {hasFieldText.plate ? (
                    <Pressable
                      hitSlop={8}
                      onPress={() => applyProgrammaticField('plate', '')}
                    >
                      <Ionicons color="rgba(244,244,242,0.5)" name="close-circle" size={15} />
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </View>

            {/* Dual-side ONLY: editable back-face curatorial note / message textarea */}
            {isDualSide ? (
              <View style={styles.sectionBlock}>
                <View style={styles.sectionLabelRow}>
                  <Text style={styles.sectionLabel}>背面文字（双联明信片背面展示）</Text>
                  {hasFieldText.backNote ? (
                    <Pressable
                      hitSlop={8}
                      onPress={() => applyProgrammaticField('backNote', '')}
                    >
                      <Text style={styles.restoreLink}>清空</Text>
                    </Pressable>
                  ) : trimmedNote.length > 0 ? (
                    <Pressable
                      hitSlop={8}
                      onPress={() => applyProgrammaticField('backNote', trimmedNote)}
                    >
                      <Text style={styles.restoreLink}>填入原手记</Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={styles.backNoteShell}>
                  <TextInput
                    defaultValue={defaultFields.backNote}
                    key={`backNote-${fieldKeys.backNote}`}
                    maxLength={240}
                    multiline
                    numberOfLines={3}
                    onBlur={flushCommitDrafts}
                    onChangeText={(val) => handleTypingField('backNote', val)}
                    placeholder="输入明信片背面文字或寄语（留空则展示合集名）"
                    placeholderTextColor="rgba(244, 244, 242, 0.34)"
                    style={styles.backNoteInput}
                    textAlignVertical="top"
                  />
                </View>
              </View>
            ) : null}
          </ScrollView>

          <Pressable
            onPress={handleCloseFlush}
            style={({ pressed }) => [styles.doneBtn, pressed && styles.pressed]}
          >
            <Text style={styles.doneBtnText}>完成</Text>
          </Pressable>
        </View>
        <PersonalStealthCurtain space={space} />
      </KeyboardAvoidingView>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(5, 5, 6, 0.56)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#141417',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 12,
    maxHeight: '86%',
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  sheetScroll: {
    flexGrow: 0,
  },
  sheetScrollContent: {
    gap: 12,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  headerTitle: {
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
    fontSize: 14,
    includeFontPadding: false,
  },
  resetBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  resetBtnText: {
    color: 'rgba(244, 244, 242, 0.62)',
    fontFamily: typography.family.sans,
    fontSize: 12,
    includeFontPadding: false,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionLabelRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionLabel: {
    color: 'rgba(244, 244, 242, 0.58)',
    flexShrink: 1,
    fontFamily: typography.family.sans,
    fontSize: 11.5,
    includeFontPadding: false,
  },
  restoreLink: {
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
    fontSize: 11.5,
    includeFontPadding: false,
  },
  thumbRow: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  slotWrap: {
    position: 'relative',
  },
  thumbItem: {
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    height: 60,
    overflow: 'hidden',
    position: 'relative',
    width: 60,
  },
  emptySlotCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderColor: 'rgba(244, 244, 242, 0.28)',
    borderRadius: 8,
    borderStyle: 'dashed',
    borderWidth: 1,
    gap: 2,
    height: 60,
    justifyContent: 'center',
    width: 60,
  },
  emptySlotLabel: {
    color: 'rgba(244, 244, 242, 0.56)',
    fontFamily: typography.family.sans,
    fontSize: 10,
    includeFontPadding: false,
  },
  addSlotCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(244, 244, 242, 0.24)',
    borderRadius: 8,
    borderStyle: 'dashed',
    borderWidth: 1,
    gap: 2,
    height: 60,
    justifyContent: 'center',
    width: 60,
  },
  addSlotLabel: {
    color: 'rgba(244, 244, 242, 0.68)',
    fontFamily: typography.family.sans,
    fontSize: 10,
    includeFontPadding: false,
  },
  slotCardTargeted: {
    borderColor: '#F4F4F2',
    borderStyle: 'solid',
    borderWidth: 1.5,
  },
  slotCardDisabled: {
    opacity: 0.35,
  },
  slotBottomPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(12, 12, 15, 0.68)',
    bottom: 0,
    left: 0,
    paddingVertical: 2,
    position: 'absolute',
    right: 0,
  },
  slotBottomPillText: {
    color: 'rgba(244, 244, 242, 0.90)',
    fontFamily: typography.family.sans,
    fontSize: 9.5,
    includeFontPadding: false,
  },
  thumbBadge: {
    alignItems: 'center',
    borderRadius: 99,
    height: 18,
    justifyContent: 'center',
    position: 'absolute',
    right: -4,
    top: -4,
    width: 18,
  },
  thumbBadgeRemove: {
    backgroundColor: '#27272D',
    borderColor: 'rgba(255, 255, 255, 0.20)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  thumbBadgeRestore: {
    backgroundColor: '#2D6A5F',
    borderColor: 'rgba(255, 255, 255, 0.20)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  fieldRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  fieldLabel: {
    color: 'rgba(244, 244, 242, 0.72)',
    fontFamily: typography.family.sans,
    fontSize: 12,
    includeFontPadding: false,
    width: 58,
  },
  inputShell: {
    alignItems: 'center',
    backgroundColor: '#1E1E22',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    height: 36,
    paddingHorizontal: 10,
  },
  textInput: {
    color: '#F4F4F2',
    flex: 1,
    fontFamily: typography.family.sans,
  },
  backNoteShell: {
    backgroundColor: '#1E1E22',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 76,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  backNoteInput: {
    color: '#F4F4F2',
    fontFamily: typography.family.sans,
    fontSize: 13,
    includeFontPadding: false,
    lineHeight: 19,
    maxHeight: 116,
    minHeight: 58,
    padding: 0,
  },
  noteQuickPill: {
    alignItems: 'center',
    alignSelf: 'flex-end',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    maxWidth: '82%',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  noteQuickText: {
    color: 'rgba(244, 244, 242, 0.82)',
    flexShrink: 1,
    fontFamily: typography.family.sans,
    fontSize: 11,
    includeFontPadding: false,
  },
  doneBtn: {
    alignItems: 'center',
    backgroundColor: '#F4F4F2',
    borderRadius: 9,
    height: 40,
    justifyContent: 'center',
    marginTop: 2,
  },
  doneBtnText: {
    color: '#121214',
    fontFamily: typography.family.sansMedium,
    fontSize: 13.5,
    includeFontPadding: false,
  },
  pressed: {
    opacity: 0.74,
  },
});
