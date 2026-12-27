import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  ipRepository,
  runWithDatabaseSpace,
  type ImageListItem,
  type PixorySpace,
} from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { importImagesToIp } from '../../services/imageImportService';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import {
  computeMoodboardProjection,
  extractMoodboardColorDna,
  MOODBOARD_ASPECT_SPECS,
  MOODBOARD_MAX_ZOOM,
  MOODBOARD_MIN_ZOOM,
  MOODBOARD_SUBSTRATE_SPECS,
  type MoodboardAspectPreset,
  type MoodboardSubstrateId,
  type ProjectedMoodboardCard,
  type TabletopCardPose,
} from '../../utils/tabletopMoodboardLayout';
import { AppDialog } from '../AppDialog';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { SecureImage } from '../SecureImage';

type CaptureRefFn = (
  ref: unknown,
  options?: {
    format?: 'png' | 'jpg';
    quality?: number;
    width?: number;
    height?: number;
    result?: 'tmpfile' | 'base64' | 'data-uri';
  },
) => Promise<string>;

let viewShotProbeDone = false;
let cachedCaptureRef: CaptureRefFn | null = null;

function loadNativeCaptureRef(): CaptureRefFn | null {
  if (viewShotProbeDone) return cachedCaptureRef;
  viewShotProbeDone = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      NativeModules?: Record<string, unknown>;
      TurboModuleRegistry?: { get?: (name: string) => unknown };
    };
    const hasNativeViewShot = Boolean(
      (typeof rn?.TurboModuleRegistry?.get === 'function'
        ? rn.TurboModuleRegistry.get('RNViewShot')
        : null) ?? rn?.NativeModules?.RNViewShot,
    );
    if (!hasNativeViewShot) {
      cachedCaptureRef = null;
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-view-shot');
    if (mod && typeof mod.captureRef === 'function') {
      cachedCaptureRef = mod.captureRef as CaptureRefFn;
      return cachedCaptureRef;
    }
  } catch {
    // Fallback cleanly
  }
  cachedCaptureRef = null;
  return null;
}

export interface TabletopMoodboardExportModalProps {
  visible: boolean;
  space: PixorySpace;
  ipId?: number | null;
  ipName?: string;
  images: readonly ImageListItem[];
  poses: readonly TabletopCardPose[];
  onClose: () => void;
  onMutated?: () => void;
  onToast?: (message: string) => void;
}

const MoodboardCanvas = memo(function MoodboardCanvas({
  canvasWidth,
  canvasHeight,
  substrateId,
  projectedCards,
  imageById,
  space,
  showSignature,
  title,
  swatches,
  useHighResOriginal,
  onImageSettled,
}: {
  canvasWidth: number;
  canvasHeight: number;
  substrateId: MoodboardSubstrateId;
  projectedCards: readonly ProjectedMoodboardCard[];
  imageById: ReadonlyMap<number, ImageListItem>;
  space: PixorySpace;
  showSignature: boolean;
  title: string;
  swatches: readonly string[];
  useHighResOriginal?: boolean;
  onImageSettled?: () => void;
}) {
  const substrate = MOODBOARD_SUBSTRATE_SPECS[substrateId];
  const scaleFactor = canvasWidth / 340;
  const dateStamp = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  return (
    <View
      collapsable={false}
      style={[
        styles.canvasFrame,
        {
          backgroundColor: substrate.bgHex,
          height: canvasHeight,
          width: canvasWidth,
        },
      ]}
    >
      {projectedCards.map((card) => {
        const img = imageById.get(card.imageId);
        if (!img) return null;
        const uri = useHighResOriginal
          ? img.originalFileUri || img.thumbnailFileUri || img.coverThumbnailFileUri || ''
          : img.thumbnailFileUri || img.coverThumbnailFileUri || img.originalFileUri || '';
        const padSide = Math.max(2, Math.round((card.variant === 'fine-border' ? 6 : 8) * card.scale));
        const padTop = padSide;
        const padBottom = Math.max(
          padSide,
          Math.round(
            (card.variant === 'polaroid' ? 24 : card.variant === 'warm-proof' ? 16 : 6) * card.scale,
          ),
        );
        const paperBg =
          card.variant === 'warm-proof'
            ? '#EFE8DB'
            : card.variant === 'polaroid'
              ? '#F7F6F2'
              : '#F4F4F0';
        const shadowOffset = Math.max(2, Math.round(3.5 * scaleFactor));

        return (
          <View
            key={`mb-card-${card.imageId}`}
            style={{
              height: card.height,
              left: card.left,
              position: 'absolute',
              top: card.top,
              transform: [{ rotate: `${card.rotationDeg}deg` }],
              width: card.width,
              zIndex: card.zIndex,
            }}
          >
            {/* Substrate-calibrated shadow (warm gray-brown on cotton/white papers, dark in darkroom) */}
            <View
              pointerEvents="none"
              style={{
                backgroundColor: substrate.cardShadowColor,
                borderRadius: Math.max(1.5, 2.5 * scaleFactor),
                height: card.height,
                left: shadowOffset * 0.65,
                position: 'absolute',
                top: shadowOffset,
                width: card.width,
              }}
            />
            <View
              style={{
                backgroundColor: paperBg,
                borderColor: substrate.cardBorderColor,
                borderRadius: Math.max(1.5, 2.5 * scaleFactor),
                borderWidth: Math.max(0.5, StyleSheet.hairlineWidth * scaleFactor),
                flex: 1,
                paddingBottom: padBottom,
                paddingLeft: padSide,
                paddingRight: padSide,
                paddingTop: padTop,
              }}
            >
              <View style={styles.cardArtWrap}>
                <SecureImage
                  allowDownscaling={!useHighResOriginal}
                  contentFit="cover"
                  onError={onImageSettled}
                  onLoad={onImageSettled}
                  space={space}
                  style={StyleSheet.absoluteFill}
                  transition={0}
                  uri={uri}
                />
              </View>
            </View>
          </View>
        );
      })}

      {/* Optional archival signature + 5-color DNA strip anchored cleanly inside bottom breathing margin */}
      {showSignature ? (
        <View
          pointerEvents="none"
          style={[
            styles.signatureBar,
            {
              bottom: Math.round(canvasHeight * 0.042),
              left: Math.round(canvasWidth * 0.09),
              right: Math.round(canvasWidth * 0.09),
            },
          ]}
        >
          <View style={styles.signatureLeft}>
            <Text
              numberOfLines={1}
              style={[
                styles.signatureTitle,
                {
                  color: substrate.inkPrimary,
                  fontSize: Math.max(9.5, Math.round(11 * scaleFactor)),
                },
              ]}
            >
              {title}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                styles.signatureDate,
                {
                  color: substrate.inkMuted,
                  fontSize: Math.max(7.5, Math.round(8.5 * scaleFactor)),
                },
              ]}
            >
              {`MOODBOARD · ${projectedCards.length} PLATES · ${dateStamp}`}
            </Text>
          </View>
          <View style={styles.dnaRow}>
            {swatches.map((hex, i) => (
              <View
                key={`dna-${hex}-${i}`}
                style={{
                  backgroundColor: hex,
                  borderColor: substrate.hairline,
                  borderRadius: Math.max(1, Math.round(1.5 * scaleFactor)),
                  borderWidth: StyleSheet.hairlineWidth,
                  height: Math.max(5, Math.round(6.5 * scaleFactor)),
                  width: Math.max(11, Math.round(14 * scaleFactor)),
                }}
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
});

/**
 * WP6 Tabletop Moodboard Snapshot Modal ("定格情绪板"):
 * - Projects current tabletop spread with 10%–14% breathing margins.
 * - Supports live pinch-zoom & single-finger pan crop fine-tuning inside the preview frame.
 * - Renders warm gray-brown shadows on cotton/white substrates (never dirty black).
 * - Exports via native view-shot with strict try/finally cleanup to Album / Current IP / IP Cover.
 */
export const TabletopMoodboardExportModal = memo(function TabletopMoodboardExportModal({
  visible,
  space,
  ipId,
  ipName,
  images,
  poses,
  onClose,
  onMutated,
  onToast,
}: TabletopMoodboardExportModalProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();

  const [substrateId, setSubstrateId] = useState<MoodboardSubstrateId>('cotton');
  const [aspectId, setAspectId] = useState<MoodboardAspectPreset>('3:4');
  const [showSignature, setShowSignature] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [busyAction, setBusyAction] = useState<'album' | 'ip' | 'cover' | null>(null);
  const [isCapturingOffscreen, setIsCapturingOffscreen] = useState(false);
  const [personalAlbumConfirmVisible, setPersonalAlbumConfirmVisible] = useState(false);

  const captureHostRef = useRef<View | null>(null);
  const offscreenExpectedRef = useRef(0);
  const offscreenSettledRef = useRef(0);
  const offscreenResolveRef = useRef<(() => void) | null>(null);

  const handleOffscreenImageSettled = useCallback(() => {
    offscreenSettledRef.current += 1;
    if (
      offscreenResolveRef.current &&
      offscreenSettledRef.current >= Math.max(1, offscreenExpectedRef.current)
    ) {
      const done = offscreenResolveRef.current;
      offscreenResolveRef.current = null;
      done();
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setBusyAction(null);
      setIsCapturingOffscreen(false);
      setPersonalAlbumConfirmVisible(false);
    }
  }, [visible]);

  const imageById = useMemo(() => {
    const map = new Map<number, ImageListItem>();
    for (const img of images) {
      map.set(img.id, img);
    }
    return map;
  }, [images]);

  const swatches = useMemo(() => extractMoodboardColorDna(images, 5), [images]);
  const aspectSpec = MOODBOARD_ASPECT_SPECS[aspectId];

  // Fit preview cleanly above controls
  const previewDims = useMemo(() => {
    const maxW = Math.min(340, winWidth - 40);
    const maxH = Math.max(220, Math.min(380, winHeight - insets.top - insets.bottom - 340));
    let w = maxW;
    let h = w / aspectSpec.ratio;
    if (h > maxH) {
      h = maxH;
      w = h * aspectSpec.ratio;
    }
    return { width: Math.round(w), height: Math.round(h) };
  }, [aspectSpec.ratio, insets.bottom, insets.top, winHeight, winWidth]);

  const previewProjection = useMemo(
    () =>
      computeMoodboardProjection(poses, {
        canvasWidth: previewDims.width,
        canvasHeight: previewDims.height,
        showSignature,
        zoom,
        panX: pan.x,
        panY: pan.y,
      }),
    [pan.x, pan.y, poses, previewDims.height, previewDims.width, showSignature, zoom],
  );

  const exportProjection = useMemo(() => {
    const scaleX = aspectSpec.width / Math.max(1, previewDims.width);
    const scaleY = aspectSpec.height / Math.max(1, previewDims.height);
    return computeMoodboardProjection(poses, {
      canvasWidth: aspectSpec.width,
      canvasHeight: aspectSpec.height,
      showSignature,
      zoom,
      panX: pan.x * scaleX,
      panY: pan.y * scaleY,
    });
  }, [aspectSpec.height, aspectSpec.width, pan.x, pan.y, poses, previewDims.height, previewDims.width, showSignature, zoom]);

  // Interactive pinch-zoom + single-finger pan fine-tuning inside the preview frame
  const startZoomSV = useSharedValue(1);
  const startPanXSV = useSharedValue(0);
  const startPanYSV = useSharedValue(0);

  const applyZoom = useCallback((nextZoom: number) => {
    setZoom(Math.max(MOODBOARD_MIN_ZOOM, Math.min(MOODBOARD_MAX_ZOOM, Number(nextZoom.toFixed(3)))));
  }, []);

  const applyPan = useCallback((nextX: number, nextY: number) => {
    setPan({ x: Math.round(nextX), y: Math.round(nextY) });
  }, []);

  const fineTuneGesture = useMemo(() => {
    const pinch = Gesture.Pinch()
      .onStart(() => {
        startZoomSV.value = zoom;
      })
      .onUpdate((e) => {
        runOnJS(applyZoom)(startZoomSV.value * e.scale);
      });

    const panGesture = Gesture.Pan()
      .maxPointers(1)
      .minDistance(4)
      .onStart(() => {
        startPanXSV.value = pan.x;
        startPanYSV.value = pan.y;
      })
      .onUpdate((e) => {
        runOnJS(applyPan)(startPanXSV.value + e.translationX, startPanYSV.value + e.translationY);
      });

    return Gesture.Simultaneous(pinch, panGesture);
  }, [applyPan, applyZoom, pan.x, pan.y, startPanXSV, startPanYSV, startZoomSV, zoom]);

  const isAdjusted = Math.abs(zoom - 1) > 0.01 || Math.abs(pan.x) > 1 || Math.abs(pan.y) > 1;
  const moodboardTitle = ipName?.trim() ? ipName.trim() : 'PIXORY ARCHIVE';

  const captureSnapshotToTmpFile = useCallback(async (): Promise<string> => {
    const captureRef = loadNativeCaptureRef();
    if (!captureRef) {
      throw new Error('当前版本客户端暂不支持原生截图，请更新至最新安装包后再试。');
    }
    const expectedCount = exportProjection.cards.filter((c) => imageById.has(c.imageId)).length;
    offscreenExpectedRef.current = expectedCount;
    offscreenSettledRef.current = 0;

    const settledPromise =
      expectedCount > 0
        ? new Promise<void>((resolve) => {
            offscreenResolveRef.current = resolve;
            setTimeout(() => {
              if (offscreenResolveRef.current === resolve) {
                offscreenResolveRef.current = null;
                resolve();
              }
            }, 2200);
          })
        : Promise.resolve();

    setIsCapturingOffscreen(true);
    try {
      await settledPromise;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            setTimeout(resolve, 60);
          }),
        ),
      );
      if (!captureHostRef.current) {
        throw new Error('离屏情绪板画布未就绪，请重试。');
      }
      return await captureRef(captureHostRef.current, {
        format: 'png',
        quality: 1,
        width: aspectSpec.width,
        height: aspectSpec.height,
        result: 'tmpfile',
      });
    } finally {
      offscreenResolveRef.current = null;
      setIsCapturingOffscreen(false);
    }
  }, [aspectSpec.height, aspectSpec.width, exportProjection.cards, imageById]);

  const executeSaveToAlbum = useCallback(async () => {
    setBusyAction('album');
    let tmpUri: string | null = null;
    try {
      tmpUri = await captureSnapshotToTmpFile();
      await saveImageToSystemAlbum(tmpUri, null, 'Pixory');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onToast?.('情绪板已保存到系统相册');
      onClose();
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : '保存情绪板失败');
    } finally {
      if (tmpUri) {
        void FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => undefined);
      }
      setBusyAction(null);
    }
  }, [captureSnapshotToTmpFile, onClose, onToast]);

  const executeSaveToIp = useCallback(
    async (alsoSetCover: boolean) => {
      if (ipId == null) return;
      setBusyAction(alsoSetCover ? 'cover' : 'ip');
      let tmpUri: string | null = null;
      try {
        tmpUri = await captureSnapshotToTmpFile();
        const stamp = Date.now();
        const importResult = await importImagesToIp({
          space,
          ipId,
          note: `情绪板定格 · ${moodboardTitle}`,
          duplicateDecision: 'importAll',
          pickedAssets: [
            {
              uri: tmpUri,
              width: aspectSpec.width,
              height: aspectSpec.height,
              fileName: `moodboard_${ipId}_${stamp}.png`,
              mimeType: 'image/png',
              temporaryInput: true,
            },
          ],
        });
        const imported = importResult.importedImages[0];
        if (!imported) {
          throw new Error('写入情绪板素材失败');
        }
        if (alsoSetCover) {
          await runWithDatabaseSpace(space, (db) => ipRepository.setCoverImage(db, ipId, imported.image.id));
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        onMutated?.();
        onToast?.(alsoSetCover ? '已定格并设为当前 IP 封面' : '情绪板已存入当前 IP');
        onClose();
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : '定格保存失败');
      } finally {
        if (tmpUri) {
          void FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => undefined);
        }
        setBusyAction(null);
      }
    },
    [aspectSpec.height, aspectSpec.width, captureSnapshotToTmpFile, ipId, moodboardTitle, onClose, onMutated, onToast, space],
  );

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={busyAction ? undefined : onClose}
      overlayOrder={52}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.root}>
        {/* Header */}
        <View style={[styles.header, { paddingTop: Math.max(insets.top + 8, 18) }]}>
          <Pressable
            accessibilityLabel="关闭情绪板定格"
            accessibilityRole="button"
            disabled={busyAction != null}
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="close" size={18} />
          </Pressable>
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>定格情绪板</Text>
            <Text style={styles.headerSub}>双指缩放 · 单指微调构图</Text>
          </View>
          {isAdjusted ? (
            <Pressable
              accessibilityLabel="重置取景"
              accessibilityRole="button"
              onPress={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              style={({ pressed }) => [styles.resetBtn, pressed && styles.pressed]}
            >
              <Text style={styles.resetBtnText}>重置</Text>
            </Pressable>
          ) : (
            <View style={styles.headerSpacer} />
          )}
        </View>

        <ScrollView
          bounces={false}
          contentContainerStyle={[
            styles.body,
            { paddingBottom: Math.max(insets.bottom + 18, 26) },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* Interactive Moodboard Preview Stage */}
          <View style={styles.stageCenter}>
            <GestureDetector gesture={fineTuneGesture}>
              <View style={styles.previewShell}>
                <MoodboardCanvas
                  canvasHeight={previewDims.height}
                  canvasWidth={previewDims.width}
                  imageById={imageById}
                  projectedCards={previewProjection.cards}
                  showSignature={showSignature}
                  space={space}
                  substrateId={substrateId}
                  swatches={swatches}
                  title={moodboardTitle}
                />
              </View>
            </GestureDetector>
          </View>

          {/* Controls — Silent monochrome chrome */}
          <View style={styles.controlsCard}>
            {/* Substrate */}
            <View style={styles.controlRow}>
              <Text style={styles.controlLabel}>底板纸材</Text>
              <View style={styles.chipRow}>
                {(['cotton', 'gallery-white', 'darkroom'] as MoodboardSubstrateId[]).map((id) => {
                  const spec = MOODBOARD_SUBSTRATE_SPECS[id];
                  const active = substrateId === id;
                  return (
                    <Pressable
                      key={id}
                      onPress={() => setSubstrateId(id)}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <View style={[styles.swatchDot, { backgroundColor: spec.bgHex }]} />
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{spec.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Aspect Ratio */}
            <View style={styles.controlRow}>
              <Text style={styles.controlLabel}>画幅比例</Text>
              <View style={styles.chipRow}>
                {(['3:4', '1:1', '16:9'] as MoodboardAspectPreset[]).map((id) => {
                  const spec = MOODBOARD_ASPECT_SPECS[id];
                  const active = aspectId === id;
                  return (
                    <Pressable
                      key={id}
                      onPress={() => {
                        setAspectId(id);
                        setPan({ x: 0, y: 0 });
                      }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{spec.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Signature Toggle */}
            <Pressable
              onPress={() => setShowSignature((v) => !v)}
              style={styles.toggleRow}
            >
              <Text style={styles.controlLabel}>印记与 5 色 DNA 条</Text>
              <View style={[styles.togglePill, showSignature && styles.togglePillOn]}>
                <Text style={[styles.togglePillText, showSignature && styles.togglePillTextOn]}>
                  {showSignature ? '开启' : '关闭'}
                </Text>
              </View>
            </Pressable>
          </View>

          {/* Export Destinations */}
          <View style={styles.actionsWrap}>
            <Pressable
              disabled={busyAction != null}
              onPress={() => {
                if (space === 'personal') {
                  setPersonalAlbumConfirmVisible(true);
                } else {
                  void executeSaveToAlbum();
                }
              }}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              {busyAction === 'album' ? (
                <ActivityIndicator color="#121316" size="small" />
              ) : (
                <Ionicons color="#121316" name="download-outline" size={16} />
              )}
              <Text style={styles.primaryBtnText}>
                {space === 'personal' ? '导出到系统相册（隐私确认）' : '保存高清图到相册'}
              </Text>
            </Pressable>

            {ipId != null ? (
              <View style={styles.secondaryActionsRow}>
                <Pressable
                  disabled={busyAction != null}
                  onPress={() => void executeSaveToIp(false)}
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                >
                  {busyAction === 'ip' ? (
                    <ActivityIndicator color={colors.gallery.darkroomInk} size="small" />
                  ) : (
                    <Ionicons color={colors.gallery.darkroomInk} name="folder-outline" size={15} />
                  )}
                  <Text style={styles.secondaryBtnText}>存入当前 IP</Text>
                </Pressable>

                <Pressable
                  disabled={busyAction != null}
                  onPress={() => void executeSaveToIp(true)}
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                >
                  {busyAction === 'cover' ? (
                    <ActivityIndicator color={colors.gallery.darkroomInk} size="small" />
                  ) : (
                    <Ionicons color={colors.gallery.darkroomInk} name="image-outline" size={15} />
                  )}
                  <Text style={styles.secondaryBtnText}>设为 IP 封面</Text>
                </Pressable>
              </View>
            ) : null}

            {ipId != null ? (
              <Text style={styles.coverReadabilityHint}>
                提示：设为封面时将另存为独立衍生图，不修改原图；复杂拼贴在缩略图或隐私模糊下细节会自然收敛。
              </Text>
            ) : null}
          </View>
        </ScrollView>

        {/* Offscreen high-res render host mounted STRICTLY on-demand during active export (prevents idle 4K OOM) */}
        {isCapturingOffscreen ? (
          <View pointerEvents="none" style={styles.offscreenCaptureHost}>
            <View collapsable={false} ref={captureHostRef}>
              <MoodboardCanvas
                canvasHeight={aspectSpec.height}
                canvasWidth={aspectSpec.width}
                imageById={imageById}
                onImageSettled={handleOffscreenImageSettled}
                projectedCards={exportProjection.cards}
                showSignature={showSignature}
                space={space}
                substrateId={substrateId}
                swatches={swatches}
                title={moodboardTitle}
                useHighResOriginal
              />
            </View>
          </View>
        ) : null}

        <AppDialog
          danger
          message="当前处于隐私空间。导出到系统相册后，该情绪板拼贴图将离开 Pixory 隐私沙盒并可被系统图库访问。是否继续？"
          onClose={() => setPersonalAlbumConfirmVisible(false)}
          onPrimary={() => {
            setPersonalAlbumConfirmVisible(false);
            void executeSaveToAlbum();
          }}
          primaryLabel="确认导出到相册"
          secondaryLabel="取消"
          space={space}
          title="隐私空间导出确认"
          tone="dark"
          visible={personalAlbumConfirmVisible}
        />

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#101114',
    flex: 1,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 10,
    paddingHorizontal: spacing[4],
  },
  closeBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  headerCenter: {
    alignItems: 'center',
    gap: 2,
  },
  headerTitle: {
    ...typography.createControlLabelStyle(14.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  headerSub: {
    ...typography.createControlLabelStyle(10.5),
    color: 'rgba(244, 244, 242, 0.46)',
  },
  resetBtn: {
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  resetBtnText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 244, 242, 0.82)',
  },
  headerSpacer: {
    width: 32,
  },
  body: {
    gap: 14,
    paddingHorizontal: spacing[4],
    paddingTop: 6,
  },
  stageCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  previewShell: {
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  canvasFrame: {
    overflow: 'hidden',
    position: 'relative',
  },
  cardArtWrap: {
    backgroundColor: '#1B1C20',
    flex: 1,
    overflow: 'hidden',
  },
  signatureBar: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    justifyContent: 'space-between',
    position: 'absolute',
  },
  signatureLeft: {
    flex: 1,
    gap: 2,
    paddingRight: 10,
  },
  signatureTitle: {
    fontFamily: typography.family.sansMedium,
    letterSpacing: 0.4,
  },
  signatureDate: {
    fontFamily: typography.family.mono,
    letterSpacing: 0.7,
  },
  dnaRow: {
    flexDirection: 'row',
    gap: 3,
  },
  controlsCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 12,
    padding: 13,
  },
  controlRow: {
    gap: 7,
  },
  controlLabel: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(244, 244, 242, 0.56)',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  chip: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  chipActive: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
    borderColor: 'rgba(242, 240, 236, 0.94)',
  },
  swatchDot: {
    borderColor: 'rgba(128, 128, 128, 0.36)',
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    height: 10,
    width: 10,
  },
  chipText: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(244, 244, 242, 0.72)',
  },
  chipTextActive: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  toggleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 2,
  },
  togglePill: {
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  togglePillOn: {
    backgroundColor: 'rgba(242, 240, 236, 0.94)',
    borderColor: 'rgba(242, 240, 236, 0.94)',
  },
  togglePillText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(244, 244, 242, 0.62)',
  },
  togglePillTextOn: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  actionsWrap: {
    gap: 9,
  },
  primaryBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(244, 242, 238, 0.96)',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 8,
    height: 44,
    justifyContent: 'center',
  },
  primaryBtnText: {
    ...typography.createControlLabelStyle(13.5),
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  secondaryActionsRow: {
    flexDirection: 'row',
    gap: 9,
  },
  secondaryBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    height: 42,
    justifyContent: 'center',
  },
  secondaryBtnText: {
    ...typography.createControlLabelStyle(12.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  coverReadabilityHint: {
    ...typography.createControlLabelStyle(10.5),
    color: 'rgba(244, 244, 242, 0.42)',
    lineHeight: 15,
    textAlign: 'center',
  },
  offscreenCaptureHost: {
    left: -9999,
    opacity: 0.01,
    position: 'absolute',
    top: -9999,
  },
  pressed: {
    opacity: 0.7,
  },
});
