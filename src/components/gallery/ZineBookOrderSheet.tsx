import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageListItem, PixorySpace } from '../../database';
import { radius, spacing, typography } from '../../design/tokens';
import type { ZinePage } from '../../utils/zineLayoutEngine';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { SecureImage } from '../SecureImage';
import { ZineEditorAssetPickerPanel } from './ZineEditorAssetPickerPanel';

export interface ZineBookOrderSheetProps {
  visible: boolean;
  space: PixorySpace;
  ipId?: number | null;
  pages: readonly ZinePage[];
  currentPageIndex: number;
  canUndo: boolean;
  bookPageUsageByImageId: ReadonlyMap<number, ReadonlyArray<number>>;
  onMovePage: (fromIndex: number, toIndex: number) => void;
  onDeletePage: (pageIndex: number) => void;
  onSetCoverPage: (pageIndex: number) => void;
  onInsertPageAfter: (afterIndex: number, image: ImageListItem) => void;
  onJumpToPage: (pageIndex: number) => void;
  onUndo: () => void;
  onClose: () => void;
}

function getTemplateLabel(page: ZinePage): string {
  switch (page.template) {
    case 'colophon-cover':
    case 'cover-centered':
      return '封面';
    case 'colophon-end':
      return '封底';
    case 'chapter-opener':
      return '扉页';
    case 'contact-sheet':
      return '联系表';
    case 'detail-study':
      return '细部';
    case 'full-bleed-edge':
      return '全幅';
    default:
      return page.images.length >= 2 ? `${page.images.length}图页` : '展页';
  }
}

/**
 * Compact darkroom page-order sheet ("整册编排"):
 * - Drag-free move-left / move-right / set-cover / delete / insert-after controls
 * - Reuses `ZineEditorAssetPickerPanel` with unobtrusive `P.XX` duplicate badges
 * - Always keeps `colophon-end` anchored at the tail and protects the last content page.
 */
export const ZineBookOrderSheet = memo(function ZineBookOrderSheet({
  visible,
  space,
  ipId,
  pages,
  currentPageIndex,
  canUndo,
  bookPageUsageByImageId,
  onMovePage,
  onDeletePage,
  onSetCoverPage,
  onInsertPageAfter,
  onJumpToPage,
  onUndo,
  onClose,
}: ZineBookOrderSheetProps) {
  const insets = useSafeAreaInsets();
  const [selectedIndex, setSelectedIndex] = useState(currentPageIndex);
  const [isInsertPickerOpen, setIsInsertPickerOpen] = useState(false);

  useEffect(() => {
    if (visible) {
      setSelectedIndex(Math.max(0, Math.min(pages.length - 1, currentPageIndex)));
      setIsInsertPickerOpen(false);
    }
  }, [currentPageIndex, pages.length, visible]);

  const safeIndex = Math.max(0, Math.min(Math.max(0, pages.length - 1), selectedIndex));
  const selectedPage = pages[safeIndex] ?? null;
  const lastContentIndex = useMemo(() => {
    for (let i = pages.length - 1; i >= 0; i -= 1) {
      if (pages[i].template !== 'colophon-end') return i;
    }
    return -1;
  }, [pages]);
  const imagePageCount = useMemo(
    () =>
      pages.filter(
        (pg) =>
          pg.template !== 'colophon-end' &&
          pg.template !== 'chapter-opener' &&
          pg.images.length > 0,
      ).length,
    [pages],
  );

  if (!visible) return null;

  const hasPinnedCover =
    pages.length > 0 &&
    (pages[0].template === 'colophon-cover' || pages[0].template === 'cover-centered');
  const isColophonEnd = selectedPage?.template === 'colophon-end';
  const isCover =
    selectedPage?.template === 'colophon-cover' || selectedPage?.template === 'cover-centered';
  const isChapterOpener = selectedPage?.template === 'chapter-opener';
  const canMoveLeft = !isColophonEnd && !(hasPinnedCover && safeIndex === 0) && safeIndex > (hasPinnedCover ? 1 : 0);
  const canMoveRight = !isColophonEnd && !(hasPinnedCover && safeIndex === 0) && safeIndex < lastContentIndex;
  const canDelete = !isColophonEnd && (isChapterOpener || imagePageCount > 1);
  const canSetCover =
    !isColophonEnd &&
    !isCover &&
    !isChapterOpener &&
    Boolean(selectedPage?.images[0]) &&
    pages.some((pg) => pg.template === 'colophon-cover' || pg.template === 'cover-centered');

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={55}
      transparent
      visible={visible}
    >
      <View style={styles.backdrop}>
        <Pressable onPress={onClose} style={StyleSheet.absoluteFill} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <Text style={styles.title}>整册编排</Text>
              <Text style={styles.subtitle}>{`${pages.length} 页`}</Text>
            </View>
            <View style={styles.headerRight}>
              {canUndo ? (
                <Pressable
                  accessibilityLabel="撤销上一步画册编辑"
                  hitSlop={8}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    onUndo();
                  }}
                  style={({ pressed }) => [styles.undoBtn, pressed && styles.pressed]}
                >
                  <Ionicons color="#F4F4F2" name="arrow-undo-outline" size={14} />
                  <Text style={styles.undoText}>撤销</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityLabel="完成编排"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [styles.donePill, pressed && styles.pressed]}
              >
                <Text style={styles.doneText}>完成</Text>
              </Pressable>
            </View>
          </View>

          <FlatList
            ItemSeparatorComponent={() => <View style={styles.cardSep} />}
            contentContainerStyle={styles.stripContent}
            data={pages as ZinePage[]}
            getItemLayout={(_d, index) => ({ index, length: 82, offset: 82 * index })}
            horizontal
            initialNumToRender={7}
            keyExtractor={(item) => item.pageId}
            renderItem={({ item, index }) => {
              const selected = index === safeIndex;
              const thumb =
                item.images[0]?.thumbnailFileUri ||
                item.images[0]?.coverThumbnailFileUri ||
                item.images[0]?.originalFileUri ||
                '';
              return (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setSelectedIndex(index);
                    setIsInsertPickerOpen(false);
                    onJumpToPage(index);
                  }}
                  style={[styles.pageCard, selected && styles.pageCardActive]}
                >
                  <View style={styles.thumbBox}>
                    {thumb ? (
                      <SecureImage
                        allowDownscaling
                        contentFit="cover"
                        space={space}
                        style={StyleSheet.absoluteFill}
                        transition={0}
                        uri={thumb}
                      />
                    ) : (
                      <Ionicons
                        color="rgba(244,244,242,0.45)"
                        name={item.template === 'colophon-end' ? 'flag-outline' : 'book-outline'}
                        size={16}
                      />
                    )}
                    {item.craftBorderId ? (
                      <View style={styles.borderDot} />
                    ) : null}
                  </View>
                  <Text style={styles.pageNum}>{`P.${String(index + 1).padStart(2, '0')}`}</Text>
                  <Text numberOfLines={1} style={styles.pageKind}>
                    {getTemplateLabel(item)}
                  </Text>
                </Pressable>
              );
            }}
            showsHorizontalScrollIndicator={false}
          />

          {/* Compact single-row page actions */}
          <View style={styles.actionRow}>
            <Pressable
              disabled={!canMoveLeft}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                onMovePage(safeIndex, safeIndex - 1);
                setSelectedIndex(safeIndex - 1);
              }}
              style={({ pressed }) => [
                styles.actBtn,
                !canMoveLeft && styles.disabled,
                pressed && canMoveLeft && styles.pressed,
              ]}
            >
              <Ionicons color="#F4F4F2" name="chevron-back" size={16} />
              <Text style={styles.actText}>前移</Text>
            </Pressable>

            <Pressable
              disabled={!canMoveRight}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                onMovePage(safeIndex, safeIndex + 1);
                setSelectedIndex(safeIndex + 1);
              }}
              style={({ pressed }) => [
                styles.actBtn,
                !canMoveRight && styles.disabled,
                pressed && canMoveRight && styles.pressed,
              ]}
            >
              <Ionicons color="#F4F4F2" name="chevron-forward" size={16} />
              <Text style={styles.actText}>后移</Text>
            </Pressable>

            <Pressable
              disabled={!canSetCover}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                onSetCoverPage(safeIndex);
              }}
              style={({ pressed }) => [
                styles.actBtn,
                !canSetCover && styles.disabled,
                pressed && canSetCover && styles.pressed,
              ]}
            >
              <Ionicons color="#F4F4F2" name="star-outline" size={15} />
              <Text style={styles.actText}>设封面</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setIsInsertPickerOpen((cur) => !cur);
              }}
              style={({ pressed }) => [
                styles.actBtn,
                isInsertPickerOpen && styles.actBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={isInsertPickerOpen ? '#141417' : '#F4F4F2'}
                name="add-outline"
                size={16}
              />
              <Text style={[styles.actText, isInsertPickerOpen && styles.actTextActive]}>加页</Text>
            </Pressable>

            <Pressable
              disabled={!canDelete}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                const nextSel = Math.max(0, Math.min(pages.length - 2, safeIndex));
                onDeletePage(safeIndex);
                setSelectedIndex(nextSel);
                setIsInsertPickerOpen(false);
              }}
              style={({ pressed }) => [
                styles.actBtn,
                styles.actBtnDanger,
                !canDelete && styles.disabled,
                pressed && canDelete && styles.pressed,
              ]}
            >
              <Ionicons color="#E07364" name="trash-outline" size={15} />
              <Text style={[styles.actText, styles.actTextDanger]}>删页</Text>
            </Pressable>
          </View>

          <ZineEditorAssetPickerPanel
            activeImageIds={[]}
            bookPageUsageByImageId={bookPageUsageByImageId}
            canAddMore
            ipId={ipId}
            mode="add"
            onClose={() => setIsInsertPickerOpen(false)}
            onPickImage={(picked) => {
              onInsertPageAfter(isColophonEnd ? lastContentIndex : safeIndex, picked);
              setIsInsertPickerOpen(false);
              setSelectedIndex(isColophonEnd ? lastContentIndex + 1 : safeIndex + 1);
            }}
            slotLabel={`在 P.${String((isColophonEnd ? lastContentIndex : safeIndex) + 1).padStart(2, '0')} 后插入新展页`}
            space={space}
            visible={isInsertPickerOpen}
          />
        </View>
        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(5, 6, 8, 0.56)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#141518',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 12,
    maxHeight: '82%',
    paddingHorizontal: spacing[4],
    paddingTop: 14,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  headerLeft: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: 8,
  },
  title: {
    color: '#F4F4F2',
    fontFamily: typography.family.sansMedium,
    fontSize: 14.5,
  },
  subtitle: {
    color: 'rgba(244, 244, 242, 0.48)',
    fontFamily: typography.family.mono,
    fontSize: 11,
  },
  headerRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  undoBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  undoText: {
    color: '#F4F4F2',
    fontSize: 11.5,
  },
  donePill: {
    backgroundColor: '#F2F0EB',
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  doneText: {
    color: '#141518',
    fontFamily: typography.family.sansMedium,
    fontSize: 11.5,
  },
  stripContent: {
    paddingVertical: 2,
  },
  cardSep: {
    width: 8,
  },
  pageCard: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: 8,
    borderWidth: 1,
    gap: 3,
    padding: 4,
    width: 74,
  },
  pageCardActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: '#F4F4F2',
  },
  thumbBox: {
    alignItems: 'center',
    backgroundColor: '#202127',
    borderRadius: 5,
    height: 84,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
    width: 64,
  },
  borderDot: {
    backgroundColor: '#F2F0EB',
    borderRadius: 99,
    bottom: 4,
    height: 5,
    position: 'absolute',
    right: 4,
    width: 5,
  },
  pageNum: {
    color: '#F4F4F2',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
  },
  pageKind: {
    color: 'rgba(244, 244, 242, 0.56)',
    fontSize: 10,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 6,
  },
  actBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: 2,
    justifyContent: 'center',
    minHeight: 46,
    paddingVertical: 6,
  },
  actBtnActive: {
    backgroundColor: '#F2F0EB',
    borderColor: '#F2F0EB',
  },
  actBtnDanger: {
    borderColor: 'rgba(224, 115, 100, 0.28)',
  },
  actText: {
    color: '#F4F4F2',
    fontSize: 10.5,
  },
  actTextActive: {
    color: '#141518',
    fontFamily: typography.family.sansMedium,
  },
  actTextDanger: {
    color: '#E07364',
  },
  disabled: {
    opacity: 0.34,
  },
  pressed: {
    opacity: 0.72,
  },
});
