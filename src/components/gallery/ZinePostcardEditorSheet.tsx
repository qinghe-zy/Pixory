import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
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

import type { PixorySpace } from '../../database';
import { typography } from '../../design/tokens';
import type {
  PostcardExportSide,
  PostcardTextOverrides,
} from '../../utils/postcardLayoutEngine';
import type { ZineImageAsset } from '../../utils/zineLayoutEngine';
import { InWindowModal } from '../InWindowModal';
import { SecureImage } from '../SecureImage';

export interface ZinePostcardEditorSheetProps {
  visible: boolean;
  space: PixorySpace;
  exportSide: PostcardExportSide;
  allImages: ReadonlyArray<ZineImageAsset>;
  excludedImageIds: ReadonlyArray<number>;
  defaultTitle: string;
  defaultSubtitle: string;
  defaultPlateLabel: string;
  primaryNote?: string | null;
  textOverrides: PostcardTextOverrides;
  onChangeExcludedImageIds: (nextIds: number[]) => void;
  onChangeTextOverrides: (next: PostcardTextOverrides) => void;
  onResetAll: () => void;
  onClose: () => void;
}

const INPUT_STYLE = typography.createSingleLineInputStyle(13);

/**
 * Compact darkroom editor sheet for postcard export:
 * - Multi-image removal (2-6 images -> instant re-layout to 2/1 images with >=1 kept + one-tap reset)
 * - Front-face custom title, date/subtitle, and plate label (empty string cleanly hides the line)
 * - Optional one-tap fill from the artwork's curatorial note (`image_assets.note`)
 */
export const ZinePostcardEditorSheet = memo(function ZinePostcardEditorSheet({
  visible,
  space,
  exportSide,
  allImages,
  excludedImageIds,
  defaultTitle,
  defaultSubtitle,
  defaultPlateLabel,
  primaryNote,
  textOverrides,
  onChangeExcludedImageIds,
  onChangeTextOverrides,
  onResetAll,
  onClose,
}: ZinePostcardEditorSheetProps) {
  const insets = useSafeAreaInsets();
  const defaultBackNote = primaryNote?.trim() ?? '';

  // Uncontrolled TextInput defaults + live refs prevent Android Fabric ReactEditText.setText()
  // cursor-to-0 reversal when RootOverlayPortal re-commits parent state during typing.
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
  const wasVisibleRef = useRef(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushCommitDrafts = useCallback(() => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const { title, subtitle, plate, backNote } = draftsRef.current;
    onChangeTextOverrides({
      title: title === defaultTitle ? undefined : title,
      subtitle: subtitle === defaultSubtitle ? undefined : subtitle,
      plateLabel: plate === defaultPlateLabel ? undefined : plate,
      backNote: backNote === defaultBackNote ? undefined : backNote,
    });
  }, [
    defaultBackNote,
    defaultPlateLabel,
    defaultSubtitle,
    defaultTitle,
    onChangeTextOverrides,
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

  // Sync defaults ONLY on closed -> open transition so live typing (and Android CJK IME composition) never resets mid-input
  useEffect(() => {
    const opening = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!opening) return;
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
  }, [defaultBackNote, defaultPlateLabel, defaultSubtitle, defaultTitle, textOverrides, visible]);

  const handleCloseFlush = useCallback(() => {
    flushCommitDrafts();
    onClose();
  }, [flushCommitDrafts, onClose]);

  const applyProgrammaticField = useCallback(
    (field: 'title' | 'subtitle' | 'plate' | 'backNote', value: string) => {
      draftsRef.current = { ...draftsRef.current, [field]: value };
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
      const nonEmpty = val.length > 0;
      setHasFieldText((prev) => (prev[field] === nonEmpty ? prev : { ...prev, [field]: nonEmpty }));
      scheduleCommitDrafts();
    },
    [scheduleCommitDrafts],
  );

  if (!visible) return null;

  const excludedSet = new Set(excludedImageIds);
  const keptCount = allImages.filter((img) => !excludedSet.has(img.id)).length;
  const trimmedNote = defaultBackNote;
  const isDualSide = exportSide === 'dual';

  return (
    <InWindowModal animationType="fade" onRequestClose={handleCloseFlush} transparent visible={visible}>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <Pressable onPress={handleCloseFlush} style={StyleSheet.absoluteFill} />

        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          <View style={styles.headerRow}>
            <Text style={styles.headerTitle}>编辑明信片</Text>
            <Pressable
              accessibilityLabel="恢复默认明信片"
              hitSlop={8}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                if (syncTimerRef.current) {
                  clearTimeout(syncTimerRef.current);
                  syncTimerRef.current = null;
                }
                onResetAll();
                const resetValues = {
                  title: defaultTitle,
                  subtitle: defaultSubtitle,
                  plate: defaultPlateLabel,
                  backNote: defaultBackNote,
                };
                draftsRef.current = resetValues;
                setDefaultFields(resetValues);
                setHasFieldText({
                  title: resetValues.title.length > 0,
                  subtitle: resetValues.subtitle.length > 0,
                  plate: resetValues.plate.length > 0,
                  backNote: resetValues.backNote.length > 0,
                });
                setFieldKeys((prev) => ({
                  title: prev.title + 1,
                  subtitle: prev.subtitle + 1,
                  plate: prev.plate + 1,
                  backNote: prev.backNote + 1,
                }));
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
            {/* Multi-image composition removal with instant re-layout (always keeps >= 1 image) */}
            {allImages.length >= 2 ? (
            <View style={styles.sectionBlock}>
              <View style={styles.sectionLabelRow}>
                <Text style={styles.sectionLabel}>
                  画面作品（保留 {keptCount}/{allImages.length} 张，删减后自动重排）
                </Text>
                {excludedImageIds.length > 0 ? (
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      onChangeExcludedImageIds([]);
                    }}
                  >
                    <Text style={styles.restoreLink}>恢复全部</Text>
                  </Pressable>
                ) : null}
              </View>
              <ScrollView
                contentContainerStyle={styles.thumbRow}
                horizontal
                showsHorizontalScrollIndicator={false}
              >
                {allImages.map((img) => {
                  const isExcluded = excludedSet.has(img.id);
                  const canRemove = !isExcluded && keptCount > 1;
                  const uri = img.thumbnailFileUri || img.originalFileUri || '';
                  return (
                    <Pressable
                      accessibilityLabel={
                        isExcluded ? '恢复该图片到明信片' : '从明信片中移除该图片'
                      }
                      key={img.id}
                      onPress={() => {
                        if (isExcluded) {
                          void Haptics.selectionAsync().catch(() => undefined);
                          onChangeExcludedImageIds(
                            excludedImageIds.filter((id) => id !== img.id),
                          );
                        } else if (canRemove) {
                          void Haptics.selectionAsync().catch(() => undefined);
                          onChangeExcludedImageIds([...excludedImageIds, img.id]);
                        }
                      }}
                      style={[styles.thumbItem, isExcluded && styles.thumbItemExcluded]}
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
                      <View
                        style={[
                          styles.thumbBadge,
                          isExcluded
                            ? styles.thumbBadgeRestore
                            : canRemove
                              ? styles.thumbBadgeRemove
                              : styles.thumbBadgeLocked,
                        ]}
                      >
                        <Ionicons
                          color="#F4F4F2"
                          name={isExcluded ? 'add' : 'close'}
                          size={11}
                        />
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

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
    maxHeight: '82%',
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
  },
  sectionLabel: {
    color: 'rgba(244, 244, 242, 0.58)',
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
    gap: 10,
    paddingVertical: 2,
  },
  thumbItem: {
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    height: 54,
    overflow: 'hidden',
    position: 'relative',
    width: 54,
  },
  thumbItemExcluded: {
    opacity: 0.34,
  },
  thumbBadge: {
    alignItems: 'center',
    borderRadius: 99,
    height: 18,
    justifyContent: 'center',
    position: 'absolute',
    right: 3,
    top: 3,
    width: 18,
  },
  thumbBadgeRemove: {
    backgroundColor: 'rgba(18, 18, 20, 0.82)',
  },
  thumbBadgeRestore: {
    backgroundColor: 'rgba(42, 157, 143, 0.92)',
  },
  thumbBadgeLocked: {
    backgroundColor: 'rgba(18, 18, 20, 0.3)',
    opacity: 0.45,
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
