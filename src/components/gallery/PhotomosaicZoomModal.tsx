import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Rect } from 'react-native-svg';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import {
  imageRepository,
  runWithDatabaseSpace,
  type ChromaticHarpSourceItem,
  type PixorySpace,
} from '../../database';
import { typography } from '../../design/tokens';
import { computeFileSha256 } from '../../native/pixoryMediaModule';
import { emitAssetRestored } from '../../services/assetMutationEvents';
import { resetColorBackfillExhausted } from '../../services/colorExtractionService';
import {
  copyOriginalToAppStorage,
  deleteLocalFile,
  generateInternalFilename,
  getFileInfo,
} from '../../services/fileStorageService';
import { decodeBase64ToBytes, decodePngPixels } from '../../services/jsDominantColorFallback';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import { generateThumbnail } from '../../services/thumbnailService';
import type { GlobalExhibitionPoolFilter } from '../../utils/exhibitionHubRegistry';
import {
  hexToOklabFast,
  resolveMosaicGridDimensions,
  sampleTargetMosaicGrid,
  selectVisibleMosaicSlots,
  solvePhotomosaicTiles,
  type MosaicViewportSlot,
  type PhotomosaicCandidate,
  type PhotomosaicResult,
} from '../../utils/photomosaicEngine';
import { getSkiaModule, isSkiaRuntimeAvailable } from '../../utils/postcardSkiaRuntime';
import { buildPhotomosaicPosterHtml } from '../../utils/photomosaicPosterHtml';
import { getSafeCaptureRef } from '../../utils/viewShotRuntime';
import { InWindowModal } from '../InWindowModal';
import { SecureImage } from '../SecureImage';

const MAX_ZOOM = 14;

export interface PhotomosaicZoomModalProps {
  visible: boolean;
  space: PixorySpace;
  ipId?: number | null;
  filter?: GlobalExhibitionPoolFilter;
  title: string;
  initialTargetAssetId?: number | null;
  onClose: () => void;
  onOpenImage?: (item: { id: number; ipId: number }) => void;
  onToast: (message: string) => void;
}

/**
 * Zoomable Living Photomosaic (WP3 — "宏微双境 · 千图活体马赛克"):
 * - Consumes existing SQLite V81/V82 OKLab colors with ZERO re-indexing.
 * - 3-tier LOD keeps memory constant even for thousands of tiles:
 *   - Far (`scale < 2.1×`): single Skia Canvas (or SVG fallback) draws all ~1,500 micro-tiles
 *     plus a fading macro guide layer.
 *   - Mid (`2.1×..5.2×`): viewport-culled pool of `<= 64` 120px thumbnails.
 *   - Macro (`>= 5.2×`): `<= 16` center tiles upgraded to 320px clarity; tap any tile to dive in.
 */
export const PhotomosaicZoomModal = memo(function PhotomosaicZoomModal({
  visible,
  space,
  ipId,
  filter,
  title,
  initialTargetAssetId,
  onClose,
  onOpenImage,
  onToast,
}: PhotomosaicZoomModalProps) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const exportRef = useRef<View>(null);
  const [poolItems, setPoolItems] = useState<ChromaticHarpSourceItem[]>([]);
  const [targetItem, setTargetItem] = useState<ChromaticHarpSourceItem | null>(null);
  const [mosaic, setMosaic] = useState<PhotomosaicResult | null>(null);
  const [candidates, setCandidates] = useState<PhotomosaicCandidate[]>([]);
  const [isBuilding, setIsBuilding] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [viewportSlots, setViewportSlots] = useState<MosaicViewportSlot[]>([]);
  const [cameraSnapshot, setCameraSnapshot] = useState({ scale: 1, tx: 0, ty: 0 });
  const [focusedTileId, setFocusedTileId] = useState<number | null>(null);
  const [posterExportHtml, setPosterExportHtml] = useState<string | null>(null);
  const exportResolveRef = useRef<((dataUri: string | null) => void) | null>(null);
  const exportTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exportSessionRef = useRef(0);

  const scaleSV = useSharedValue(1);
  const savedScaleSV = useSharedValue(1);
  const txSV = useSharedValue(0);
  const tySV = useSharedValue(0);
  const savedTxSV = useSharedValue(0);
  const savedTySV = useSharedValue(0);
  const pinchFocalXSV = useSharedValue(0);
  const pinchFocalYSV = useSharedValue(0);

  const resolvePendingWebViewExport = useCallback((value: string | null) => {
    if (exportTimeoutRef.current) {
      clearTimeout(exportTimeoutRef.current);
      exportTimeoutRef.current = null;
    }
    const resolve = exportResolveRef.current;
    exportResolveRef.current = null;
    resolve?.(value);
  }, []);

  const stageW = Math.max(240, screenWidth);
  const stageH = Math.max(300, screenHeight - insets.top - insets.bottom - 120);

  const baseBox = useMemo(() => {
    const imgW = targetItem?.width && targetItem.width > 0 ? targetItem.width : 3;
    const imgH = targetItem?.height && targetItem.height > 0 ? targetItem.height : 4;
    const ratio = imgW / imgH;
    let w = stageW - 24;
    let h = w / ratio;
    if (h > stageH - 20) {
      h = stageH - 20;
      w = h * ratio;
    }
    return { width: Math.round(w), height: Math.round(h) };
  }, [stageH, stageW, targetItem?.height, targetItem?.width]);

  // Reset ephemeral state on privacy space switch or modal close.
  useEffect(() => {
    setPoolItems([]);
    setTargetItem(null);
    setMosaic(null);
    setCandidates([]);
    setViewportSlots([]);
    setPosterExportHtml(null);
  }, [space]);

  useEffect(() => {
    if (!visible) {
      exportSessionRef.current += 1;
      scaleSV.value = 1;
      txSV.value = 0;
      tySV.value = 0;
      setCameraSnapshot({ scale: 1, tx: 0, ty: 0 });
      setViewportSlots([]);
      setFocusedTileId(null);
      setPosterExportHtml(null);
      resolvePendingWebViewExport(null);
    }
  }, [resolvePendingWebViewExport, scaleSV, txSV, tySV, visible]);

  useEffect(() => {
    return () => {
      exportSessionRef.current += 1;
      resolvePendingWebViewExport(null);
    };
  }, [resolvePendingWebViewExport]);

  // Load candidate pool from SQLite once when modal opens.
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setIsBuilding(true);
    void runWithDatabaseSpace(space, (db) =>
      imageRepository.listChromaticHarpItems(db, {
        ipId: ipId ?? null,
        filter,
        limit: 1800,
      }),
    )
      .then((rows) => {
        if (cancelled) return;
        setPoolItems(rows);
        const preferred =
          (initialTargetAssetId ? rows.find((r) => r.id === initialTargetAssetId) : null) ??
          rows.find((r) => r.isFavorite) ??
          rows[0] ??
          null;
        setTargetItem(preferred);
        if (!preferred || rows.length === 0) {
          setMosaic(null);
          setIsBuilding(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPoolItems([]);
          setTargetItem(null);
          setMosaic(null);
          setIsBuilding(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filter, initialTargetAssetId, ipId, space, visible]);

  // Build OKLab photomosaic whenever target or pool changes.
  useEffect(() => {
    if (!visible || !targetItem || poolItems.length === 0) {
      return;
    }
    let cancelled = false;
    let tempUri: string | null = null;
    setIsBuilding(true);
    setViewportSlots([]);
    scaleSV.value = 1;
    txSV.value = 0;
    tySV.value = 0;
    setCameraSnapshot({ scale: 1, tx: 0, ty: 0 });

    void (async () => {
      let ctx: ReturnType<typeof ImageManipulator.manipulate> | null = null;
      let rendered: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | null = null;
      try {
        const sourceUri = targetItem.coverThumbnailFileUri || targetItem.thumbnailFileUri || targetItem.originalFileUri;
        // Keep SVG fallback lighter (<=576 cells) when Skia binary is absent.
        const targetCellsBudget = isSkiaRuntimeAvailable() ? 1152 : 576;
        const { cols, rows } = resolveMosaicGridDimensions(
          targetItem.width,
          targetItem.height,
          targetCellsBudget,
        );
        ctx = ImageManipulator.manipulate(sourceUri);
        ctx.resize({ width: cols * 2, height: rows * 2 });
        rendered = await ctx.renderAsync();
        const saved = await rendered.saveAsync({ format: SaveFormat.PNG, base64: true, compress: 1 });
        tempUri = saved.uri;
        if (!saved.base64) {
          throw new Error('Missing PNG base64');
        }
        const decoded = decodePngPixels(decodeBase64ToBytes(saved.base64));
        if (!decoded) {
          throw new Error('PNG decode failed');
        }

        const builtCandidates: PhotomosaicCandidate[] = [];
        for (const item of poolItems) {
          const lab = hexToOklabFast(item.dominantHex);
          const thumbUri = item.coverThumbnailFileUri || item.thumbnailFileUri || item.originalFileUri;
          if (!lab || !thumbUri) continue;
          builtCandidates.push({
            id: item.id,
            ipId: item.ipId,
            hex: item.dominantHex!.toUpperCase(),
            oklab: lab,
            thumbnailUri: thumbUri,
            originalUri: item.originalFileUri,
            filename: item.originalFilename,
          });
        }
        if (builtCandidates.length === 0) {
          throw new Error('No indexed colors');
        }

        const targetCells = sampleTargetMosaicGrid(decoded.rgba, decoded.width, decoded.height, cols, rows);
        const solved = solvePhotomosaicTiles(targetCells, builtCandidates, cols, rows);
        if (!cancelled) {
          setCandidates(builtCandidates);
          setMosaic(solved);
        }
      } catch {
        if (!cancelled) {
          setMosaic(null);
          onToast('马赛克构建失败，请确保图库已有完成主色索引的静图');
        }
      } finally {
        if (rendered && typeof rendered.release === 'function') {
          try {
            rendered.release();
          } catch {
            // Ignore release races
          }
        }
        if (ctx && typeof ctx.release === 'function') {
          try {
            ctx.release();
          } catch {
            // Ignore release races
          }
        }
        if (tempUri) {
          await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
        }
        if (!cancelled) {
          setIsBuilding(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [onToast, poolItems, scaleSV, targetItem, txSV, tySV, visible]);

  const syncLodSlots = useCallback(
    (scale: number, tx: number, ty: number) => {
      setCameraSnapshot({ scale, tx, ty });
      if (!mosaic || scale < 2.1) {
        setViewportSlots([]);
        setFocusedTileId(null);
        return;
      }
      const slots = selectVisibleMosaicSlots(mosaic, {
        scale,
        translateX: tx,
        translateY: ty,
        baseWidth: baseBox.width,
        baseHeight: baseBox.height,
        viewportWidth: stageW,
        viewportHeight: stageH,
      });
      setViewportSlots(slots);
      setFocusedTileId(slots[0]?.assignment.assetId ?? null);
    },
    [baseBox.height, baseBox.width, mosaic, stageH, stageW],
  );

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onStart((e) => {
          'worklet';
          cancelAnimation(scaleSV);
          cancelAnimation(txSV);
          cancelAnimation(tySV);
          savedScaleSV.value = scaleSV.value;
          savedTxSV.value = txSV.value;
          savedTySV.value = tySV.value;
          pinchFocalXSV.value = e.focalX - stageW * 0.5;
          pinchFocalYSV.value = e.focalY - stageH * 0.5;
        })
        .onUpdate((e) => {
          'worklet';
          const prevScale = Math.max(0.01, savedScaleSV.value);
          const nextScale = Math.max(1, Math.min(MAX_ZOOM, prevScale * e.scale));
          const ratio = nextScale / prevScale;
          const nextTx = pinchFocalXSV.value - (pinchFocalXSV.value - savedTxSV.value) * ratio;
          const nextTy = pinchFocalYSV.value - (pinchFocalYSV.value - savedTySV.value) * ratio;
          const maxX = Math.max(0, (baseBox.width * nextScale - stageW) * 0.5 + 32);
          const maxY = Math.max(0, (baseBox.height * nextScale - stageH) * 0.5 + 32);
          scaleSV.value = nextScale;
          txSV.value = nextScale <= 1.01 ? 0 : Math.max(-maxX, Math.min(maxX, nextTx));
          tySV.value = nextScale <= 1.01 ? 0 : Math.max(-maxY, Math.min(maxY, nextTy));
        })
        .onFinalize(() => {
          'worklet';
          if (scaleSV.value < 1.04) {
            scaleSV.value = withSpring(1);
            txSV.value = withSpring(0);
            tySV.value = withSpring(0);
            runOnJS(syncLodSlots)(1, 0, 0);
          } else {
            runOnJS(syncLodSlots)(scaleSV.value, txSV.value, tySV.value);
          }
        }),
    [
      baseBox.height,
      baseBox.width,
      pinchFocalXSV,
      pinchFocalYSV,
      savedScaleSV,
      savedTxSV,
      savedTySV,
      scaleSV,
      stageH,
      stageW,
      syncLodSlots,
      txSV,
      tySV,
    ],
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .onStart(() => {
          'worklet';
          cancelAnimation(txSV);
          cancelAnimation(tySV);
          savedTxSV.value = txSV.value;
          savedTySV.value = tySV.value;
        })
        .onUpdate((e) => {
          'worklet';
          if (scaleSV.value <= 1.01) return;
          const maxX = Math.max(0, (baseBox.width * scaleSV.value - stageW) * 0.5 + 32);
          const maxY = Math.max(0, (baseBox.height * scaleSV.value - stageH) * 0.5 + 32);
          txSV.value = Math.max(-maxX, Math.min(maxX, savedTxSV.value + e.translationX));
          tySV.value = Math.max(-maxY, Math.min(maxY, savedTySV.value + e.translationY));
        })
        .onFinalize(() => {
          'worklet';
          runOnJS(syncLodSlots)(scaleSV.value, txSV.value, tySV.value);
        }),
    [baseBox.height, baseBox.width, savedTxSV, savedTySV, scaleSV, stageH, stageW, syncLodSlots, txSV, tySV],
  );

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd(() => {
          'worklet';
          if (scaleSV.value > 2.2) {
            scaleSV.value = withSpring(1);
            txSV.value = withSpring(0);
            tySV.value = withSpring(0);
            runOnJS(syncLodSlots)(1, 0, 0);
          } else {
            scaleSV.value = withSpring(5.5);
            runOnJS(syncLodSlots)(5.5, txSV.value, tySV.value);
          }
        }),
    [scaleSV, syncLodSlots, txSV, tySV],
  );

  const composedGesture = useMemo(
    () => Gesture.Race(doubleTapGesture, Gesture.Simultaneous(pinchGesture, panGesture)),
    [doubleTapGesture, panGesture, pinchGesture],
  );

  const baseBoardAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: txSV.value },
      { translateY: tySV.value },
      { scale: scaleSV.value },
    ],
  }));

  const guideFadeStyle = useAnimatedStyle(() => {
    const t = Math.max(0, Math.min(1, (scaleSV.value - 1) / 2.2));
    return { opacity: (mosaic?.macroTintAlpha ?? 0.14) * (1 - t) };
  });

  const handleCycleTarget = useCallback(() => {
    if (poolItems.length <= 1) return;
    void Haptics.selectionAsync().catch(() => undefined);
    const currentIdx = targetItem ? poolItems.findIndex((p) => p.id === targetItem.id) : -1;
    const nextIdx = (currentIdx + 1) % poolItems.length;
    setTargetItem(poolItems[nextIdx]);
  }, [poolItems, targetItem]);

  const encodeThumbnailDataUri = useCallback(async (uri: string, edge = 56): Promise<string | null> => {
    let tempUri: string | null = null;
    let ctx: ReturnType<typeof ImageManipulator.manipulate> | null = null;
    let rendered: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | null = null;
    try {
      ctx = ImageManipulator.manipulate(uri);
      // Preserve natural aspect ratio (single-axis constraint) so Canvas center-crop never distorts tiles.
      ctx.resize({ width: edge });
      rendered = await ctx.renderAsync();
      const saved = await rendered.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.76,
        base64: true,
      });
      tempUri = saved.uri;
      return saved.base64 ? `data:image/jpeg;base64,${saved.base64}` : null;
    } catch {
      return null;
    } finally {
      if (rendered && typeof rendered.release === 'function') {
        try {
          rendered.release();
        } catch {
          // Ignore release races
        }
      }
      if (ctx && typeof ctx.release === 'function') {
        try {
          ctx.release();
        } catch {
          // Ignore release races
        }
      }
      if (tempUri) {
        await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
      }
    }
  }, []);

  const handlePosterWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const parsed = JSON.parse(event.nativeEvent.data) as { ok?: boolean; dataUri?: string };
        resolvePendingWebViewExport(
          parsed.ok && typeof parsed.dataUri === 'string' ? parsed.dataUri : null,
        );
      } catch {
        resolvePendingWebViewExport(null);
      }
    },
    [resolvePendingWebViewExport],
  );

  const handleExport = useCallback(
    async (destination: 'album' | 'ip' = 'album') => {
      if (!mosaic || !targetItem || isExporting) return;
      if (destination === 'album' && space === 'personal') {
        onToast('隐私空间马赛克海报已阻止直接写入系统相册；可点「存入 IP」保留在隐私空间内');
        return;
      }
      if (destination === 'ip' && ipId == null) {
        onToast('请先进入指定 IP 后再使用存入 IP');
        return;
      }
      const session = ++exportSessionRef.current;
      setIsExporting(true);
      let tmpUri: string | null = null;
      let copiedIpOriginalUri: string | null = null;
      let generatedIpThumbUri: string | null = null;
      try {
        // Prioritize most frequently assigned candidates so top visual tiles always get real thumbnails.
        const freq = new Map<number, number>();
        for (const a of mosaic.assignments) {
          freq.set(a.candidateIndex, (freq.get(a.candidateIndex) ?? 0) + 1);
        }
        const uniqueIndices = [...freq.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 220)
          .map(([idx]) => idx);

        const dataUriMap = new Map<number, string | null>();
        const BATCH_SIZE = 4;
        for (let i = 0; i < uniqueIndices.length; i += BATCH_SIZE) {
          if (session !== exportSessionRef.current) return;
          const batch = uniqueIndices.slice(i, i + BATCH_SIZE);
          const encoded = await Promise.all(
            batch.map(async (idx) => {
              const cand = candidates[idx];
              if (!cand) return [idx, null] as const;
              return [idx, await encodeThumbnailDataUri(cand.thumbnailUri, 56)] as const;
            }),
          );
          for (const [idx, uri] of encoded) {
            dataUriMap.set(idx, uri);
          }
        }
        if (session !== exportSessionRef.current) return;

        const targetUri =
          targetItem.coverThumbnailFileUri || targetItem.thumbnailFileUri || targetItem.originalFileUri;
        const guideDataUri = mosaic.macroTintAlpha > 0
          ? await encodeThumbnailDataUri(targetUri, 256)
          : null;
        if (session !== exportSessionRef.current) return;

        const aspect = baseBox.height / Math.max(1, baseBox.width);
        const canvasWidth = 2400;
        const canvasHeight = Math.max(1200, Math.min(3200, Math.round(canvasWidth * aspect)));

        const html = buildPhotomosaicPosterHtml({
          canvasWidth,
          canvasHeight,
          cols: mosaic.cols,
          rows: mosaic.rows,
          guideDataUri,
          guideAlpha: mosaic.macroTintAlpha,
          candidates: candidates.map((c, idx) => ({
            hex: c.hex,
            dataUri: dataUriMap.get(idx) ?? null,
          })),
          assignments: mosaic.assignments.map((a) => ({
            col: a.col,
            row: a.row,
            candidateIndex: a.candidateIndex,
            targetHex: a.targetHex,
          })),
        });

        const webViewDataUri = await new Promise<string | null>((resolve) => {
          exportResolveRef.current = resolve;
          setPosterExportHtml(html);
          exportTimeoutRef.current = setTimeout(() => {
            exportTimeoutRef.current = null;
            if (exportResolveRef.current === resolve) {
              exportResolveRef.current = null;
              resolve(null);
            }
          }, 12_000);
        });
        setPosterExportHtml(null);
        if (session !== exportSessionRef.current) return;

        let isTruePhotoPoster = false;
        let outExt: 'jpg' | 'png' = 'png';
        const jpegPrefix = 'data:image/jpeg;base64,';
        const pngPrefix = 'data:image/png;base64,';
        if (
          webViewDataUri &&
          (webViewDataUri.startsWith(jpegPrefix) || webViewDataUri.startsWith(pngPrefix))
        ) {
          const isJpeg = webViewDataUri.startsWith(jpegPrefix);
          outExt = isJpeg ? 'jpg' : 'png';
          isTruePhotoPoster = true;
          const base64Body = webViewDataUri.slice(isJpeg ? jpegPrefix.length : pngPrefix.length);
          tmpUri = `${FileSystem.cacheDirectory}pixory-mosaic-${Date.now()}.${outExt}`;
          await FileSystem.writeAsStringAsync(tmpUri, base64Body, {
            encoding: FileSystem.EncodingType.Base64,
          });
        } else {
          // Fallback track: clean un-transformed color-brick board via native view-shot.
          const captureRef = getSafeCaptureRef();
          if (!captureRef) {
            onToast('当前安装包不支持原生成图截图');
            return;
          }
          const mountDeadline = Date.now() + 450;
          while (!exportRef.current && Date.now() < mountDeadline) {
            await new Promise<void>((r) => setTimeout(r, 24));
          }
          await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
          if (session !== exportSessionRef.current || !exportRef.current) return;
          tmpUri = await captureRef(exportRef.current, {
            format: 'png',
            quality: 1,
            width: canvasWidth,
            height: canvasHeight,
            result: 'tmpfile',
          });
          outExt = 'png';
        }
        if (session !== exportSessionRef.current || !tmpUri) return;

        if (destination === 'ip' && ipId != null) {
          const stem = targetItem.originalFilename.replace(/\.[^.]+$/, '') || 'mosaic';
          const displayName = `${stem}_photomosaic_${Date.now()}.${outExt}`;
          const internalFilename = generateInternalFilename(displayName);
          copiedIpOriginalUri = await copyOriginalToAppStorage(tmpUri, ipId, internalFilename, space);
          const info = await getFileInfo(copiedIpOriginalUri);
          const contentHash = await computeFileSha256(copiedIpOriginalUri).catch(() => null);
          generatedIpThumbUri = await generateThumbnail(
            copiedIpOriginalUri,
            ipId,
            internalFilename,
            space,
          ).catch(() => null);
          const finalOriginal = copiedIpOriginalUri;
          const finalThumb = generatedIpThumbUri ?? finalOriginal;
          const record = await runWithDatabaseSpace(space, (db) =>
            imageRepository.create(db, {
              ipId,
              mediaType: 'image',
              originalFileUri: finalOriginal,
              thumbnailFileUri: finalThumb,
              originalFilename: displayName,
              internalFilename,
              width: canvasWidth,
              height: canvasHeight,
              mimeType: outExt === 'jpg' ? 'image/jpeg' : 'image/png',
              fileSize: info.size || 0,
              previewStatus: generatedIpThumbUri ? 'ready' : 'failed',
              contentHash,
            }),
          );
          copiedIpOriginalUri = null;
          generatedIpThumbUri = null;
          resetColorBackfillExhausted(space);
          emitAssetRestored(space, record.id);
          onToast(
            isTruePhotoPoster
              ? `已将真实图块马赛克海报存入当前 IP (${canvasWidth}×${canvasHeight})`
              : '已将马赛克色砖海报存入当前 IP',
          );
          return;
        }

        await saveImageToSystemAlbum(tmpUri, null, 'Pixory');
        onToast(
          isTruePhotoPoster
            ? `已保存真实图块千图马赛克海报 (${canvasWidth}×${canvasHeight})`
            : '已保存千图马赛克色砖海报至系统相册',
        );
      } catch {
        if (generatedIpThumbUri && generatedIpThumbUri !== copiedIpOriginalUri) {
          await deleteLocalFile(generatedIpThumbUri).catch(() => undefined);
        }
        if (copiedIpOriginalUri) {
          await deleteLocalFile(copiedIpOriginalUri).catch(() => undefined);
        }
        if (session === exportSessionRef.current) {
          onToast('导出失败，请重试');
        }
      } finally {
        if (exportTimeoutRef.current) {
          clearTimeout(exportTimeoutRef.current);
          exportTimeoutRef.current = null;
        }
        setPosterExportHtml(null);
        if (tmpUri) {
          await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => undefined);
        }
        if (session === exportSessionRef.current) {
          setIsExporting(false);
        }
      }
    },
    [
      baseBox.height,
      baseBox.width,
      candidates,
      encodeThumbnailDataUri,
      ipId,
      isExporting,
      mosaic,
      onToast,
      space,
      targetItem,
    ],
  );

  const focusedCandidate = useMemo(
    () => (focusedTileId != null ? candidates.find((c) => c.id === focusedTileId) ?? null : null),
    [candidates, focusedTileId],
  );

  const skiaMod = isSkiaRuntimeAvailable() ? getSkiaModule() : null;
  const baseTileW = mosaic ? baseBox.width / mosaic.cols : 0;
  const baseTileH = mosaic ? baseBox.height / mosaic.rows : 0;

  // Memoize Tier-1 board so gesture-end LOD updates never re-reconcile ~1,152 Skia/SVG rects.
  const tier1BoardNode = useMemo(() => {
    if (!mosaic) return null;
    const tw = baseBox.width / mosaic.cols;
    const th = baseBox.height / mosaic.rows;
    if (skiaMod?.Canvas && skiaMod.Rect) {
      const RectComp = skiaMod.Rect;
      return (
        <skiaMod.Canvas style={{ width: baseBox.width, height: baseBox.height }}>
          {mosaic.assignments.map((cell) => {
            const cand = candidates[cell.candidateIndex];
            return (
              <RectComp
                color={cand?.hex ?? cell.targetHex}
                height={th + 0.35}
                key={`sk-${cell.index}`}
                width={tw + 0.35}
                x={cell.col * tw}
                y={cell.row * th}
              />
            );
          })}
        </skiaMod.Canvas>
      );
    }
    return (
      <Svg
        height={baseBox.height}
        viewBox={`0 0 ${baseBox.width} ${baseBox.height}`}
        width={baseBox.width}
      >
        {mosaic.assignments.map((cell) => {
          const cand = candidates[cell.candidateIndex];
          return (
            <Rect
              fill={cand?.hex ?? cell.targetHex}
              height={th + 0.35}
              key={`sv-${cell.index}`}
              width={tw + 0.35}
              x={cell.col * tw}
              y={cell.row * th}
            />
          );
        })}
      </Svg>
    );
  }, [baseBox.height, baseBox.width, candidates, mosaic, skiaMod]);

  if (!visible) {
    return null;
  }

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={isExporting ? () => undefined : onClose}
      overlayOrder={39}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View
        style={[
          styles.root,
          {
            paddingTop: Math.max(insets.top + 8, 20),
            paddingBottom: Math.max(insets.bottom + 12, 20),
          },
        ]}
      >
        {/* Top bar */}
        <View style={styles.topBar}>
          <Pressable
            accessibilityLabel="关闭千图马赛克"
            accessibilityRole="button"
            disabled={isExporting}
            hitSlop={10}
            onPress={onClose}
            style={[styles.iconBtn, isExporting && styles.pressed]}
          >
            <Ionicons color="#F4F4F2" name="close" size={20} />
          </Pressable>
          <View style={styles.titleBlock}>
            <Text numberOfLines={1} style={styles.titleText}>
              {title}
            </Text>
            <Text style={styles.subtitleMono}>
              {mosaic
                ? `${mosaic.cols}×${mosaic.rows} · ${cameraSnapshot.scale.toFixed(1)}× · ${candidates.length} TILES`
                : 'PHOTOMOSAIC LAB'}
            </Text>
          </View>
          <Pressable
            accessibilityLabel="切换主图"
            accessibilityRole="button"
            onPress={handleCycleTarget}
            style={({ pressed }) => [styles.actionPill, pressed && styles.pressed]}
          >
            <Ionicons color="#F4F4F2" name="shuffle-outline" size={14} />
            <Text style={styles.actionPillText}>换主图</Text>
          </Pressable>
          {ipId != null ? (
            <Pressable
              accessibilityLabel="将马赛克海报存入当前 IP"
              accessibilityRole="button"
              disabled={isExporting || !mosaic}
              onPress={() => void handleExport('ip')}
              style={({ pressed }) => [styles.actionPill, pressed && styles.pressed]}
            >
              <Ionicons color="#F4F4F2" name="albums-outline" size={13} />
              <Text style={styles.actionPillText}>存IP</Text>
            </Pressable>
          ) : null}
          {space !== 'personal' ? (
            <Pressable
              accessibilityLabel="导出高清海报至相册"
              accessibilityRole="button"
              disabled={isExporting || !mosaic}
              onPress={() => void handleExport('album')}
              style={({ pressed }) => [styles.savePill, pressed && styles.pressed]}
            >
              {isExporting ? (
                <ActivityIndicator color="#101012" size="small" />
              ) : (
                <Ionicons color="#101012" name="download-outline" size={14} />
              )}
            </Pressable>
          ) : null}
        </View>

        {/* 3-Tier LOD Interactive Stage */}
        <GestureDetector gesture={composedGesture}>
          <View style={[styles.stageViewport, { width: stageW, height: stageH }]}>
            {isBuilding ? (
              <View style={styles.loadingOverlay}>
                <ActivityIndicator color="#F4F4F2" size="small" />
                <Text style={styles.loadingText}>正在基于 OKLab 编织千图马赛克…</Text>
              </View>
            ) : mosaic ? (
              <>
                {/* Tier 1 + pixel-locked Tier 2/3 LOD thumbnails inside the SAME animated transform */}
                <Animated.View
                  style={[
                    styles.boardBox,
                    { width: baseBox.width, height: baseBox.height },
                    baseBoardAnimStyle,
                  ]}
                >
                  {tier1BoardNode}

                  {targetItem && (
                    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, guideFadeStyle]}>
                      <SecureImage
                        contentFit="cover"
                        space={space}
                        style={StyleSheet.absoluteFill}
                        transition={0}
                        uri={targetItem.coverThumbnailFileUri || targetItem.thumbnailFileUri || targetItem.originalFileUri}
                      />
                    </Animated.View>
                  )}

                  {/* Tier 2 & 3: Board-local thumbnails pixel-locked during pinch/pan/spring animations */}
                  {viewportSlots.map((slot) => {
                    const cand = candidates[slot.assignment.candidateIndex];
                    if (!cand) return null;
                    const isMacro = slot.tier === 'macro';
                    return (
                      <Pressable
                        key={`lod-${slot.assignment.index}`}
                        onPress={() => onOpenImage?.({ id: cand.id, ipId: cand.ipId })}
                        style={[
                          styles.lodTile,
                          isMacro && styles.lodTileMacro,
                          {
                            left: slot.assignment.col * baseTileW,
                            top: slot.assignment.row * baseTileH,
                            width: Math.max(1, baseTileW + 0.3),
                            height: Math.max(1, baseTileH + 0.3),
                          },
                        ]}
                      >
                        <SecureImage
                          contentFit="cover"
                          decodeTargetSize={
                            isMacro ? { width: 320, height: 320 } : { width: 120, height: 120 }
                          }
                          space={space}
                          style={StyleSheet.absoluteFill}
                          transition={0}
                          uri={cand.thumbnailUri}
                        />
                      </Pressable>
                    );
                  })}
                </Animated.View>
              </>
            ) : (
              <Text style={styles.emptyText}>需要至少 6 张完成色彩索引的静图</Text>
            )}
          </View>
        </GestureDetector>

        {/* Quiet bottom caption strip */}
        <View style={styles.bottomBar}>
          {focusedCandidate && cameraSnapshot.scale >= 2.1 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => onOpenImage?.({ id: focusedCandidate.id, ipId: focusedCandidate.ipId })}
              style={styles.focusBanner}
            >
              <View style={[styles.focusSwatch, { backgroundColor: focusedCandidate.hex }]} />
              <Text numberOfLines={1} style={styles.focusName}>
                {focusedCandidate.filename}
              </Text>
              <Text style={styles.focusJump}>钻入原图 →</Text>
            </Pressable>
          ) : (
            <Text style={styles.hintMono}>双指推近或双击进入微距 · 点击任意藏品砖钻入看图器</Text>
          )}
        </View>

        {/* Clean un-transformed on-screen fallback capture surface mounted ONLY while exporting */}
        {mosaic && isExporting ? (
          <>
            <View
              collapsable={false}
              pointerEvents="none"
              ref={exportRef}
              style={[
                styles.cleanExportBoard,
                { width: baseBox.width, height: baseBox.height },
              ]}
            >
              <Svg
                height={baseBox.height}
                viewBox={`0 0 ${baseBox.width} ${baseBox.height}`}
                width={baseBox.width}
              >
                {mosaic.assignments.map((cell) => {
                  const tw = baseBox.width / mosaic.cols;
                  const th = baseBox.height / mosaic.rows;
                  const cand = candidates[cell.candidateIndex];
                  return (
                    <Rect
                      fill={cand?.hex ?? cell.targetHex}
                      height={th + 0.35}
                      key={`ex-${cell.index}`}
                      width={tw + 0.35}
                      x={cell.col * tw}
                      y={cell.row * th}
                    />
                  );
                })}
              </Svg>
            </View>
            <View pointerEvents="none" style={styles.opaqueVeil} />
          </>
        ) : null}

        {/* Lazy-mounted offscreen WebView Canvas 2D for true miniature photo-tile 2400px export */}
        {posterExportHtml ? (
          <View pointerEvents="none" style={styles.hiddenWebViewWrap}>
            <WebView
              allowFileAccess={false}
              javaScriptEnabled
              onError={() => resolvePendingWebViewExport(null)}
              onMessage={handlePosterWebViewMessage}
              onRenderProcessGone={() => resolvePendingWebViewExport(null)}
              originWhitelist={['*']}
              source={{ html: posterExportHtml }}
              style={styles.hiddenWebView}
            />
          </View>
        ) : null}
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#070709',
    flex: 1,
    justifyContent: 'space-between',
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
  },
  iconBtn: {
    alignItems: 'center',
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  titleBlock: {
    flex: 1,
    gap: 1,
  },
  titleText: {
    color: '#F4F4F2',
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '600',
  },
  subtitleMono: {
    color: 'rgba(244,244,242,0.48)',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    letterSpacing: 0.5,
  },
  actionPill: {
    alignItems: 'center',
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 30,
    paddingHorizontal: 9,
  },
  actionPillText: {
    color: '#F4F4F2',
    fontFamily: typography.family.base,
    fontSize: 11.5,
  },
  savePill: {
    alignItems: 'center',
    backgroundColor: '#F4F4F2',
    borderRadius: 6,
    height: 30,
    justifyContent: 'center',
    width: 34,
  },
  stageViewport: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  boardBox: {
    backgroundColor: '#0C0D10',
    overflow: 'hidden',
    position: 'relative',
  },
  lodTile: {
    overflow: 'hidden',
    position: 'absolute',
  },
  lodTileMacro: {
    borderColor: 'rgba(255,255,255,0.28)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  loadingOverlay: {
    alignItems: 'center',
    gap: 10,
  },
  loadingText: {
    color: 'rgba(244,244,242,0.68)',
    fontFamily: typography.family.base,
    fontSize: 12.5,
  },
  emptyText: {
    color: 'rgba(244,244,242,0.48)',
    fontSize: 13,
  },
  bottomBar: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: 16,
  },
  hintMono: {
    color: 'rgba(244,244,242,0.42)',
    fontFamily: typography.family.mono,
    fontSize: 10,
  },
  focusBanner: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderColor: 'rgba(255,255,255,0.16)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    height: 36,
    paddingHorizontal: 12,
    width: '100%',
  },
  focusSwatch: {
    borderRadius: 4,
    height: 10,
    width: 10,
  },
  focusName: {
    color: '#F4F4F2',
    flex: 1,
    fontFamily: typography.family.base,
    fontSize: 12,
  },
  focusJump: {
    color: '#F5B841',
    fontFamily: typography.family.mono,
    fontSize: 10.5,
  },
  pressed: {
    opacity: 0.72,
  },
  cleanExportBoard: {
    backgroundColor: '#070709',
    left: 0,
    position: 'absolute',
    top: 0,
    zIndex: -2,
  },
  opaqueVeil: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#070709',
    zIndex: -1,
  },
  hiddenWebViewWrap: {
    height: 1,
    left: 0,
    opacity: 0,
    overflow: 'hidden',
    position: 'absolute',
    top: 0,
    width: 1,
    zIndex: -3,
  },
  hiddenWebView: {
    height: 1,
    width: 1,
  },
});
