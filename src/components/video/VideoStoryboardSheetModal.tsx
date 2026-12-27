import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { Image } from 'expo-image';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageListItem, PixorySpace } from '../../database';
import { typography } from '../../design/tokens';
import {
  saveRenderedStoryboardToIp,
  type StoryboardFrameSample,
} from '../../services/videoFrameCaptureService';
import { formatDuration } from '../../utils/formatters';
import { getSafeCaptureRef } from '../../utils/viewShotRuntime';
import { InWindowModal } from '../InWindowModal';

export interface VideoStoryboardSheetModalProps {
  visible: boolean;
  videoAsset: Pick<
    ImageListItem,
    'id' | 'ipId' | 'groupId' | 'originalFilename' | 'width' | 'height' | 'durationMs'
  > | null;
  samples: readonly StoryboardFrameSample[];
  count: 9 | 12;
  space: PixorySpace;
  isExtracting?: boolean;
  onChangeCount: (next: 9 | 12) => void;
  onSaved: (message: string) => void;
  onToast: (message: string) => void;
  onClose: () => void;
}

/**
 * Movie Storyboard Contact Sheet modal (WP1):
 * Renders a restrained darkroom film contact sheet with timecodes and saves a 1920px PNG into the
 * video's owning IP via native `react-native-view-shot`.
 */
export const VideoStoryboardSheetModal = memo(function VideoStoryboardSheetModal({
  visible,
  videoAsset,
  samples,
  count,
  space,
  isExtracting = false,
  onChangeCount,
  onSaved,
  onToast,
  onClose,
}: VideoStoryboardSheetModalProps) {
  const insets = useSafeAreaInsets();
  const sheetRef = useRef<View>(null);
  const measuredSheetSizeRef = useRef<{ width: number; height: number }>({ width: 344, height: 420 });
  const loadedSampleKeysRef = useRef<Set<string>>(new Set());
  const [isSaving, setIsSaving] = useState(false);

  const cols = 3;
  const rows = count === 12 ? 4 : 3;
  const posterWidth = 344;
  const exportWidth = 1440;
  const isLandscapeVideo =
    (videoAsset?.width ?? 16) >= (videoAsset?.height ?? 9);
  const cellAspect = isLandscapeVideo ? 16 / 9 : 4 / 5;

  useEffect(() => {
    loadedSampleKeysRef.current.clear();
  }, [count, samples, visible]);

  const waitForSamplesReady = useCallback(async () => {
    const expected = Math.min(rows * cols, samples.length);
    if (expected === 0) return;
    const deadline = Date.now() + 1200;
    while (loadedSampleKeysRef.current.size < expected && Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, [cols, rows, samples.length]);

  const handleSave = useCallback(async () => {
    if (!videoAsset || samples.length === 0 || isSaving || isExtracting) return;
    const captureRef = getSafeCaptureRef();
    if (!captureRef || !sheetRef.current) {
      onToast('当前安装包不支持原生成图截图，请升级至最新版 APK');
      return;
    }
    setIsSaving(true);
    let tmpUri: string | null = null;
    try {
      await waitForSamplesReady();
      const measured = measuredSheetSizeRef.current;
      const ratio = measured.width > 0 && measured.height > 0 ? measured.height / measured.width : 1.25;
      const exactHeight = Math.max(480, Math.round(exportWidth * ratio));
      tmpUri = await captureRef(sheetRef.current, {
        format: 'png',
        quality: 1,
        width: exportWidth,
        height: exactHeight,
        result: 'tmpfile',
      });
      await saveRenderedStoryboardToIp({
        sourceUri: tmpUri,
        videoAsset,
        space,
        count,
        width: exportWidth,
        height: exactHeight,
      });
      onSaved(`已生成 ${count} 格电影分镜接触表并存入当前 IP`);
      onClose();
    } catch {
      onToast('分镜接触表保存失败，请重试');
    } finally {
      if (tmpUri) {
        await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => undefined);
      }
      setIsSaving(false);
    }
  }, [count, isExtracting, isSaving, onClose, onSaved, onToast, samples.length, space, videoAsset, waitForSamplesReady]);

  useEffect(() => {
    if (!visible) {
      setIsSaving(false);
    }
  }, [visible]);

  if (!visible || !videoAsset) {
    return null;
  }

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={isSaving ? () => undefined : onClose}
      overlayOrder={46}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View
        style={[
          styles.backdrop,
          {
            paddingTop: Math.max(insets.top + 16, 28),
            paddingBottom: Math.max(insets.bottom + 16, 24),
          },
        ]}
      >
        <View style={styles.topRow}>
          <Text style={styles.headerTitle}>电影分镜接触表</Text>
          <View style={styles.toggleRow}>
            {([9, 12] as const).map((option) => {
              const active = option === count;
              return (
                <Pressable
                  accessibilityRole="button"
                  disabled={isSaving || isExtracting}
                  key={option}
                  onPress={() => onChangeCount(option)}
                  style={[
                    styles.countPill,
                    active && styles.countPillActive,
                    (isSaving || isExtracting) && styles.pressed,
                  ]}
                >
                  <Text style={[styles.countPillText, active && styles.countPillTextActive]}>
                    {option}格
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            accessibilityLabel="关闭分镜表"
            accessibilityRole="button"
            disabled={isSaving}
            hitSlop={10}
            onPress={onClose}
            style={[styles.closeBtn, isSaving && styles.pressed]}
          >
            <Ionicons color="#F4F4F2" name="close" size={20} />
          </Pressable>
        </View>

        <View style={styles.stageCenter}>
          <View
            collapsable={false}
            onLayout={(e) => {
              const { width, height } = e.nativeEvent.layout;
              if (width > 0 && height > 0) {
                measuredSheetSizeRef.current = { width, height };
              }
            }}
            ref={sheetRef}
            style={[styles.sheetCard, { width: posterWidth }]}
          >
            <View style={styles.sheetHeader}>
              <Text numberOfLines={1} style={styles.sheetTitle}>
                {videoAsset.originalFilename.replace(/\.[^.]+$/, '')}
              </Text>
              <Text style={styles.sheetMeta}>
                {`${videoAsset.width}×${videoAsset.height} · ${formatDuration(videoAsset.durationMs)} · ${count}F`}
              </Text>
            </View>

            <View style={styles.grid}>
              {Array.from({ length: rows }).map((_, rIdx) => (
                <View key={`row-${rIdx}`} style={styles.gridRow}>
                  {Array.from({ length: cols }).map((__, cIdx) => {
                    const idx = rIdx * cols + cIdx;
                    const sample = samples[idx];
                    return (
                      <View key={`cell-${idx}`} style={[styles.cell, { aspectRatio: cellAspect }]}>
                        {sample ? (
                          <>
                            <Image
                              contentFit="cover"
                              onError={() => {
                                loadedSampleKeysRef.current.add(sample.uri);
                              }}
                              onLoad={() => {
                                loadedSampleKeysRef.current.add(sample.uri);
                              }}
                              source={{ uri: sample.uri }}
                              style={StyleSheet.absoluteFill}
                              transition={0}
                            />
                            <View style={styles.tcBadge}>
                              <Text style={styles.tcText}>{sample.timecodeLabel}</Text>
                            </View>
                          </>
                        ) : (
                          <View style={styles.emptyCell} />
                        )}
                      </View>
                    );
                  })}
                </View>
              ))}
            </View>

            <View style={styles.sheetFooter}>
              <Text style={styles.footerMono}>PIXORY STORYBOARD SHEET</Text>
              <Text style={styles.footerMono}>{`#${String(videoAsset.id).padStart(4, '0')}`}</Text>
            </View>
          </View>
        </View>

        <Pressable
          accessibilityLabel="保存分镜表到当前 IP"
          accessibilityRole="button"
          disabled={isSaving || isExtracting || samples.length === 0}
          onPress={() => {
            void handleSave();
          }}
          style={({ pressed }) => [
            styles.saveBtn,
            (pressed || isExtracting) && styles.pressed,
          ]}
        >
          {isSaving || isExtracting ? (
            <ActivityIndicator color="#101012" size="small" />
          ) : (
            <Ionicons color="#101012" name="download-outline" size={16} />
          )}
          <Text style={styles.saveBtnText}>
            {isExtracting
              ? '正在提取分镜帧…'
              : isSaving
                ? '正在合成保存…'
                : '保存高清分镜表至当前 IP'}
          </Text>
        </Pressable>
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    alignItems: 'center',
    backgroundColor: 'rgba(6, 6, 8, 0.96)',
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  topRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  headerTitle: {
    color: '#F4F4F2',
    flex: 1,
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '600',
  },
  toggleRow: {
    flexDirection: 'row',
    gap: 6,
  },
  countPill: {
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  countPillActive: {
    backgroundColor: '#F4F4F2',
    borderColor: '#F4F4F2',
  },
  countPillText: {
    color: '#F4F4F2',
    fontFamily: typography.family.mono,
    fontSize: 11,
  },
  countPillTextActive: {
    color: '#101012',
    fontWeight: '600',
  },
  closeBtn: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  stageCenter: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  sheetCard: {
    backgroundColor: '#0F1013',
    borderColor: 'rgba(255,255,255,0.14)',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 10,
    padding: 14,
  },
  sheetHeader: {
    borderBottomColor: 'rgba(255,255,255,0.12)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 2,
    paddingBottom: 8,
  },
  sheetTitle: {
    color: '#F4F4F2',
    fontFamily: typography.family.base,
    fontSize: 12.5,
    fontWeight: '600',
  },
  sheetMeta: {
    color: 'rgba(244,244,242,0.58)',
    fontFamily: typography.family.mono,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
  },
  grid: {
    gap: 5,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 5,
  },
  cell: {
    backgroundColor: '#191B20',
    borderRadius: 1,
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  emptyCell: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#15161A',
  },
  tcBadge: {
    backgroundColor: 'rgba(0,0,0,0.68)',
    borderRadius: 2,
    bottom: 2,
    paddingHorizontal: 3,
    paddingVertical: 1,
    position: 'absolute',
    right: 2,
  },
  tcText: {
    color: '#F5B841',
    fontFamily: typography.family.mono,
    fontSize: 7.5,
    fontVariant: ['tabular-nums'],
  },
  sheetFooter: {
    borderTopColor: 'rgba(255,255,255,0.1)',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 6,
  },
  footerMono: {
    color: 'rgba(244,244,242,0.42)',
    fontFamily: typography.family.mono,
    fontSize: 8,
    letterSpacing: 0.7,
  },
  saveBtn: {
    alignItems: 'center',
    backgroundColor: '#F4F4F2',
    borderRadius: 8,
    flexDirection: 'row',
    gap: 6,
    height: 44,
    justifyContent: 'center',
    paddingHorizontal: 22,
    width: '100%',
  },
  saveBtnText: {
    color: '#101012',
    fontFamily: typography.family.base,
    fontSize: 13.5,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.75,
  },
});
