import { Ionicons } from '@expo/vector-icons';
import { requireOptionalNativeModule } from 'expo';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PixorySpace } from '../../database';
import { colors, radius, spacing, typography } from '../../design/tokens';
import { openNativePdfUri } from '../../native/pixoryMediaModule';
import {
  sanitizeFileName,
  saveExportedDocumentToLocalSaf,
} from '../../services/export/exportDocumentService';
import {
  loadZineExportPreferences,
  saveZineExportPreferences,
} from '../../services/mediaExperiencePreferences';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import { formatFileSize } from '../../utils/formatters';
import { extractMoodboardColorDna } from '../../utils/tabletopMoodboardLayout';
import {
  buildLongScrollSegmentPlans,
  estimateBookPdfSizeBytes,
  exportZineBookToA5Pdf,
  exportZineEditionToA5Pdf,
  ZINE_BOOK_A5_PDF_MAX_PLATES,
  type ZineBookPdfQualityTier,
  type ZineBookPdfSpreadMode,
  type ZineExportablePlate,
} from '../../utils/zineEditionExporter';
import type { ZineBook, ZinePage } from '../../utils/zineLayoutEngine';
import {
  DEFAULT_ZINE_PHYSICAL_CRAFT,
  type ZinePhysicalCraftConfig,
} from '../../utils/zinePhysicalCraft';
import { AppDialog } from '../AppDialog';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { ZineExportPageView } from './ZineExportPageView';
import type { ZinePaperTheme } from './ZinePageRenderer';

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
    const hasNative = Boolean(
      (typeof rn?.TurboModuleRegistry?.get === 'function'
        ? rn.TurboModuleRegistry.get('RNViewShot')
        : null) ?? rn?.NativeModules?.RNViewShot,
    );
    if (!hasNative) {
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
    // Fall through cleanly
  }
  cachedCaptureRef = null;
  return null;
}

async function safeSharePdfFile(fileUri: string, dialogTitle: string): Promise<boolean> {
  try {
    const g = globalThis as { expo?: { modules?: Record<string, unknown> } };
    const hasNativeSharing =
      Boolean(g.expo?.modules?.ExpoSharing) || Boolean(requireOptionalNativeModule('ExpoSharing'));
    if (!hasNativeSharing) {
      return false;
    }
    const Sharing = await import('expo-sharing');
    if (typeof Sharing.isAvailableAsync === 'function' && !(await Sharing.isAvailableAsync())) {
      return false;
    }
    if (typeof Sharing.shareAsync === 'function') {
      await Sharing.shareAsync(fileUri, {
        mimeType: 'application/pdf',
        dialogTitle,
        UTI: 'com.adobe.pdf',
      });
      return true;
    }
  } catch {
    // Let caller inform user gracefully
  }
  return false;
}

export interface ZineEditionExportModalProps {
  visible: boolean;
  space: PixorySpace;
  book?: ZineBook | null;
  currentPageIndex?: number;
  title: string;
  dedication?: string | null;
  isGlobalScope: boolean;
  theme: ZinePaperTheme;
  pageThemes?: Readonly<Record<string, ZinePaperTheme>>;
  craftConfig?: ZinePhysicalCraftConfig;
  plates: readonly ZineExportablePlate[];
  onClose: () => void;
  onToast: (message: string) => void;
}

/**
 * Page-faithful Long-Scroll Proof Canvas:
 * Renders each Zine page at exact monograph (148:210) proportions with its own paper color,
 * paper texture, physical craft mount, refreshed layout, and kept edits.
 */
const LongScrollBookCanvas = memo(function LongScrollBookCanvas({
  canvasWidth,
  book,
  pages,
  title,
  dedication,
  theme,
  pageThemes,
  craftConfig,
  space,
  isPreview = false,
  onImageSettled,
}: {
  canvasWidth: number;
  book: ZineBook;
  pages: readonly ZinePage[];
  title: string;
  dedication?: string | null;
  theme: ZinePaperTheme;
  pageThemes: Readonly<Record<string, ZinePaperTheme>>;
  craftConfig: ZinePhysicalCraftConfig;
  space: PixorySpace;
  isPreview?: boolean;
  onImageSettled?: () => void;
}) {
  const pageHeight = Math.round(canvasWidth * (210 / 148));
  const pageGap = Math.max(6, Math.round(canvasWidth * 0.018));
  const sheetPad = Math.max(4, Math.round(canvasWidth * 0.014));
  const innerPageW = canvasWidth - sheetPad * 2;
  const innerPageH = Math.round(innerPageW * (210 / 148));
  const hasMultiplePaperFinishes = useMemo(() => {
    const ids = new Set<string>();
    for (const pg of pages) {
      ids.add((pageThemes[pg.pageId] ?? theme).id);
    }
    return ids.size > 1;
  }, [pageThemes, pages, theme]);
  const backdropBg = hasMultiplePaperFinishes
    ? '#141518'
    : theme.isDark
      ? '#0A0B0E'
      : '#E5E0D7';

  return (
    <View
      collapsable={false}
      style={{
        backgroundColor: backdropBg,
        gap: pageGap,
        paddingHorizontal: sheetPad,
        paddingVertical: sheetPad,
        width: canvasWidth,
      }}
    >
      {pages.map((pg, idx) => {
        const pgTheme = pageThemes[pg.pageId] ?? theme;
        return (
          <View
            key={`ls-pg-${pg.pageId}-${idx}`}
            style={{
              borderColor: pgTheme.hairline,
              borderWidth: StyleSheet.hairlineWidth,
              height: innerPageH || pageHeight,
              overflow: 'hidden',
              width: innerPageW,
            }}
          >
            <ZineExportPageView
              book={book}
              craftConfig={craftConfig}
              dedication={dedication}
              isPreview={isPreview}
              onImageSettled={onImageSettled}
              page={pg}
              pageHeight={innerPageH || pageHeight}
              pageWidth={innerPageW}
              space={space}
              theme={pgTheme}
              title={title}
            />
          </View>
        );
      })}
    </View>
  );
});

/**
 * Monograph Edition Export Modal ("整册导出：原版式长卷 PNG & A5 典藏 PDF"):
 * - Renders actual Zine pages (preserving refreshed templates/architectures, kept user edits,
 *   per-page chromatic paper finishes, paper textures, and craft mounts).
 * - Long-Scroll PNG strictly capped at 12 pages with adaptive width for Android Bitmap OOM safety.
 * - A5 (148×210mm) PDF uses Android-safe absolute mm coordinates (zero display:flex collapse)
 *   with strict `try / finally` temp cleanup.
 */
export const ZineEditionExportModal = memo(function ZineEditionExportModal({
  visible,
  space,
  book,
  currentPageIndex = 0,
  title,
  dedication,
  isGlobalScope,
  theme,
  pageThemes = {},
  craftConfig = DEFAULT_ZINE_PHYSICAL_CRAFT,
  plates,
  onClose,
  onToast,
}: ZineEditionExportModalProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();

  const [mode, setMode] = useState<'long-scroll' | 'a5-pdf'>('a5-pdf');
  const [qualityTier, setQualityTier] = useState<ZineBookPdfQualityTier>('high');
  const [spreadMode, setSpreadMode] = useState<ZineBookPdfSpreadMode>('a5-single');
  const [showFooterMeta, setShowFooterMeta] = useState(true);
  const [showSwatches, setShowSwatches] = useState(true);
  const [draftFileName, setDraftFileName] = useState('');
  const [draftDedication, setDraftDedication] = useState('');
  const [rememberedSafDirUri, setRememberedSafDirUri] = useState<string | null>(null);
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);
  const [longScrollSegmentIdx, setLongScrollSegmentIdx] = useState(0);
  const [savedPdfReceipt, setSavedPdfReceipt] = useState<{
    fileName: string;
    safUri: string;
    pageCount: number;
    sizeLabel: string;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isCapturingLongScroll, setIsCapturingLongScroll] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [pendingPersonalAction, setPendingPersonalAction] = useState<
    'long-scroll' | 'a5-pdf-save' | 'a5-pdf-share' | null
  >(null);

  const longScrollCaptureRef = useRef<View | null>(null);
  const longScrollExpectedRef = useRef(0);
  const longScrollSettledRef = useRef(0);
  const longScrollResolveRef = useRef<(() => void) | null>(null);
  const longScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const wasVisibleRef = useRef(false);
  const lastSpaceRef = useRef(space);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (longScrollTimerRef.current) {
        clearTimeout(longScrollTimerRef.current);
        longScrollTimerRef.current = null;
      }
      longScrollResolveRef.current = null;
    };
  }, []);

  const handleLongScrollImageSettled = useCallback(() => {
    longScrollSettledRef.current += 1;
    if (
      longScrollResolveRef.current &&
      longScrollSettledRef.current >= Math.max(1, longScrollExpectedRef.current)
    ) {
      if (longScrollTimerRef.current) {
        clearTimeout(longScrollTimerRef.current);
        longScrollTimerRef.current = null;
      }
      const done = longScrollResolveRef.current;
      longScrollResolveRef.current = null;
      done();
    }
  }, []);

  const swatches = useMemo(() => extractMoodboardColorDna(plates, 5), [plates]);
  const previewWidth = Math.min(320, winWidth - 52);

  const bookPages = useMemo(() => book?.pages ?? [], [book?.pages]);

  // Full state initialization strictly on closed -> open (or space switch) so parent re-renders never wipe edits/receipt.
  useEffect(() => {
    const opening = visible && !wasVisibleRef.current;
    const spaceChanged = space !== lastSpaceRef.current;
    wasVisibleRef.current = visible;
    lastSpaceRef.current = space;

    if (!visible) {
      if (longScrollTimerRef.current) {
        clearTimeout(longScrollTimerRef.current);
        longScrollTimerRef.current = null;
      }
      longScrollResolveRef.current = null;
      setIsExporting(false);
      setIsCapturingLongScroll(false);
      setProgressLabel(null);
      setPendingPersonalAction(null);
      setSavedPdfReceipt(null);
      return;
    }

    if (!opening && !spaceChanged) {
      // Only reconcile surviving page IDs and clamp segment index while modal remains open.
      const validIds = new Set(bookPages.map((pg) => pg.pageId));
      setSelectedPageIds((prev) => {
        const next = prev.filter((id) => validIds.has(id));
        return next.length === prev.length ? prev : next;
      });
      const maxSeg = Math.max(0, Math.ceil(bookPages.length / 12) - 1);
      setLongScrollSegmentIdx((prev) => Math.min(prev, maxSeg));
      return;
    }

    const baseName = sanitizeFileName(title).slice(0, 36) || 'Pixory_Zine';
    setDraftFileName(baseName);
    setDraftDedication(dedication ?? '');
    setSelectedPageIds(bookPages.map((pg) => pg.pageId));
    setLongScrollSegmentIdx(0);
    setSavedPdfReceipt(null);
    setQualityTier('high');
    setRememberedSafDirUri(null);
    let cancelled = false;
    void loadZineExportPreferences(space).then((prefs) => {
      if (cancelled || !mountedRef.current) return;
      setQualityTier(prefs.lastPdfQualityTier === 'share' ? 'share' : 'high');
      setRememberedSafDirUri(space === 'normal' ? (prefs.lastPdfSafDirectoryUri ?? null) : null);
    });
    return () => {
      cancelled = true;
    };
  }, [bookPages, dedication, space, title, visible]);

  const selectedPageIdSet = useMemo(() => new Set(selectedPageIds), [selectedPageIds]);
  const selectedBookPages = useMemo(
    () => bookPages.filter((pg) => selectedPageIdSet.has(pg.pageId)),
    [bookPages, selectedPageIdSet],
  );

  const bookSummary = useMemo(() => {
    const paperIds = new Set<string>();
    const imageIds = new Set<number>();
    let multiSpreadPages = 0;
    const sourceForStats = selectedBookPages.length > 0 ? selectedBookPages : [];
    for (const pg of sourceForStats) {
      paperIds.add((pageThemes[pg.pageId] ?? theme).id);
      if (pg.images.length >= 2) multiSpreadPages += 1;
      for (const img of pg.images) {
        imageIds.add(img.id);
      }
    }
    const uniqueCount = bookPages.length === 0 ? plates.length : imageIds.size;
    return {
      pageCount: bookPages.length,
      selectedPageCount: sourceForStats.length,
      uniqueImages: uniqueCount,
      estimatedBytes: estimateBookPdfSizeBytes(uniqueCount, qualityTier),
      truncatedImages: Math.max(0, uniqueCount - ZINE_BOOK_A5_PDF_MAX_PLATES),
      paperCount: Math.max(1, paperIds.size),
      multiSpreadPages,
    };
  }, [bookPages.length, pageThemes, plates.length, qualityTier, selectedBookPages, theme]);

  const longScrollSegments = useMemo(
    () => buildLongScrollSegmentPlans(bookPages),
    [bookPages],
  );
  const safeSegmentIdx = Math.max(
    0,
    Math.min(Math.max(0, longScrollSegments.length - 1), longScrollSegmentIdx),
  );
  const activeLongScrollSegment = longScrollSegments[safeSegmentIdx] ?? null;
  const longScrollBookPlan = activeLongScrollSegment?.plan ?? {
    canvasWidth: 920,
    pageHeight: 1305,
    pageGap: 16,
    totalHeight: 0,
    pages: [] as ZinePage[],
    truncatedPageCount: 0,
    expectedImageSlots: 0,
  };

  const toggleSelectedPage = useCallback((pageId: string) => {
    if (isExporting) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setSavedPdfReceipt(null);
    setSelectedPageIds((prev) =>
      prev.includes(pageId) ? prev.filter((id) => id !== pageId) : [...prev, pageId],
    );
  }, [isExporting]);

  const runLongScrollExport = useCallback(async () => {
    if (!book || longScrollBookPlan.pages.length === 0) {
      onToast('当前画册暂无可导出的页面');
      return;
    }
    setIsExporting(true);
    setProgressLabel('正在合成原版式高清长卷…');
    let tmpUri: string | null = null;
    try {
      const captureRef = loadNativeCaptureRef();
      if (!captureRef) {
        throw new Error('当前客户端暂不支持原生截图合成，请更新安装包后再试。');
      }
      const expectedCount = longScrollBookPlan.expectedImageSlots;
      longScrollExpectedRef.current = expectedCount;
      longScrollSettledRef.current = 0;
      const settledPromise =
        expectedCount > 0
          ? new Promise<void>((resolve) => {
              longScrollResolveRef.current = resolve;
              longScrollTimerRef.current = setTimeout(() => {
                longScrollTimerRef.current = null;
                if (longScrollResolveRef.current === resolve) {
                  longScrollResolveRef.current = null;
                  resolve();
                }
              }, 3600);
            })
          : Promise.resolve();

      setIsCapturingLongScroll(true);
      await settledPromise;
      if (!mountedRef.current) return;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            setTimeout(resolve, 80);
          }),
        ),
      );
      if (!mountedRef.current || !longScrollCaptureRef.current) {
        return;
      }
      tmpUri = await captureRef(longScrollCaptureRef.current, {
        format: 'png',
        quality: 1,
        width: longScrollBookPlan.canvasWidth,
        result: 'tmpfile',
      });
      if (!mountedRef.current) return;
      await saveImageToSystemAlbum(tmpUri, null, 'Pixory');
      if (!mountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onToast(
        longScrollSegments.length > 1 && activeLongScrollSegment
          ? `已保存长卷第 ${activeLongScrollSegment.label} 页到系统相册`
          : '已保存高清原版式长卷到系统相册',
      );
      onClose();
    } catch (err) {
      if (mountedRef.current) {
        onToast(err instanceof Error ? err.message : '长卷导出失败');
      }
    } finally {
      if (longScrollTimerRef.current) {
        clearTimeout(longScrollTimerRef.current);
        longScrollTimerRef.current = null;
      }
      longScrollResolveRef.current = null;
      if (tmpUri) {
        void FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => undefined);
      }
      if (mountedRef.current) {
        setIsCapturingLongScroll(false);
        setIsExporting(false);
        setProgressLabel(null);
      }
    }
  }, [
    activeLongScrollSegment,
    book,
    longScrollBookPlan.canvasWidth,
    longScrollBookPlan.expectedImageSlots,
    longScrollBookPlan.pages.length,
    longScrollSegments.length,
    onClose,
    onToast,
  ]);

  const runA5PdfExport = useCallback(async (destination: 'save' | 'share') => {
    setIsExporting(true);
    setSavedPdfReceipt(null);
    let generatedPdfUri: string | null = null;
    let exportSucceeded = false;
    try {
      let grantedDirectoryUri: string | null = null;
      if (destination === 'save' && Platform.OS === 'android') {
        setProgressLabel('请选择本地保存目录…');
        const initialDir = space === 'normal' ? rememberedSafDirUri : null;
        let permissions: { granted: boolean; directoryUri?: string } | null = null;
        try {
          permissions = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(
            initialDir,
          );
        } catch {
          permissions = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(
            null,
          );
        }
        if (!permissions?.granted || !permissions.directoryUri) {
          return;
        }
        grantedDirectoryUri = permissions.directoryUri;
        if (space === 'normal') {
          setRememberedSafDirUri(grantedDirectoryUri);
          void saveZineExportPreferences('normal', { lastPdfSafDirectoryUri: grantedDirectoryUri });
        }
      }

      const effectiveTitle = title.trim() || 'Pixory_Zine';
      const effectiveDedication = draftDedication.trim() || null;
      const safeFileBase =
        sanitizeFileName(draftFileName.trim() || effectiveTitle).slice(0, 48) || 'Pixory_Zine';
      const suffixTag = spreadMode === 'a4-spread' ? '_A4对开' : '_A5';
      const pdfFileName = safeFileBase.toLowerCase().endsWith('.pdf')
        ? safeFileBase
        : `${safeFileBase}${suffixTag}.pdf`;

      setProgressLabel('正在准备原版式画幅…');
      const res = book && book.pages.length > 0
        ? await exportZineBookToA5Pdf({
            book,
            title: effectiveTitle,
            dedication: effectiveDedication,
            isGlobalScope,
            pageThemes,
            fallbackTheme: theme,
            craftConfig,
            selectedPageIds: selectedPageIds.length > 0 ? selectedPageIds : undefined,
            qualityTier,
            pageSpreadMode: spreadMode,
            showFooterMeta,
            showSwatches,
            onProgress: (done, total, tier) => {
              setProgressLabel(
                tier === 'balanced'
                  ? `正在优化画幅 ${done}/${total}…`
                  : tier === 'share'
                    ? `正在压缩分享画幅 ${done}/${total}…`
                    : `正在合成高清画幅 ${done}/${total}…`,
              );
            },
          })
        : await exportZineEditionToA5Pdf({
            title: effectiveTitle,
            dedication: effectiveDedication,
            isGlobalScope,
            paperHex: theme.bg,
            inkPrimary: theme.inkPrimary,
            inkSecondary: theme.inkSecondary,
            hairline: theme.hairline,
            swatches,
            plates,
            onProgress: (done, total) => {
              setProgressLabel(`正在处理画幅 ${done}/${total}…`);
            },
          });
      generatedPdfUri = res.fileUri;
      const pageCount =
        'pageCount' in res && typeof res.pageCount === 'number' ? res.pageCount : res.plateCount;
      const sizeBytes =
        'fileSizeBytes' in res && typeof res.fileSizeBytes === 'number' ? res.fileSizeBytes : 0;
      const sizeLabel = sizeBytes > 0 ? ` · ${formatFileSize(sizeBytes)}` : '';

      if (destination === 'save' && Platform.OS === 'android') {
        setProgressLabel('正在写入本地文件…');
        const savedSafUri = await saveExportedDocumentToLocalSaf(
          res.fileUri,
          pdfFileName,
          'application/pdf',
          null,
          grantedDirectoryUri,
        );
        exportSucceeded = true;
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        setSavedPdfReceipt({
          fileName: pdfFileName,
          safUri: savedSafUri,
          pageCount,
          sizeLabel,
        });
        onToast(`已保存至本地：${pdfFileName}（${pageCount} 页${sizeLabel}）`);
        return;
      }

      setProgressLabel('正在唤起系统分享 / 另存 PDF…');
      const shared = await safeSharePdfFile(res.fileUri, `${effectiveTitle} · 画册 PDF`);
      if (!shared) {
        exportSucceeded = false;
        onToast(
          Platform.OS === 'android'
            ? '当前环境暂不支持系统分享，请改用「保存到本地」'
            : '当前环境暂不支持系统分享',
        );
        return;
      }
      exportSucceeded = true;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onToast(`原版式画册 PDF（${pageCount} 页${sizeLabel}）已唤起分享`);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成 PDF 失败';
      if (!msg.includes('已取消')) {
        onToast(msg);
      }
    } finally {
      if (generatedPdfUri) {
        if (destination === 'save' || !exportSucceeded) {
          void FileSystem.deleteAsync(generatedPdfUri, { idempotent: true }).catch(() => undefined);
        } else if (space === 'personal') {
          // Delay unlink briefly so the receiving Android share target finishes reading the stream.
          const uriToDrop = generatedPdfUri;
          setTimeout(() => {
            void FileSystem.deleteAsync(uriToDrop, { idempotent: true }).catch(() => undefined);
          }, 15_000);
        }
      }
      if (mountedRef.current) {
        setIsExporting(false);
        setProgressLabel(null);
      }
    }
  }, [
    book,
    craftConfig,
    draftDedication,
    draftFileName,
    isGlobalScope,
    onClose,
    onToast,
    pageThemes,
    plates,
    qualityTier,
    rememberedSafDirUri,
    selectedPageIds,
    showFooterMeta,
    showSwatches,
    space,
    spreadMode,
    swatches,
    theme,
    title,
  ]);

  const canExportPdf =
    bookPages.length === 0
      ? plates.length > 0
      : selectedBookPages.length > 0 && bookSummary.uniqueImages > 0;

  const triggerExport = useCallback(
    (kind: 'long-scroll' | 'a5-pdf-save' | 'a5-pdf-share') => {
      if (isExporting || (bookPages.length === 0 && plates.length === 0)) return;
      if (space === 'personal') {
        setPendingPersonalAction(kind);
        return;
      }
      if (kind === 'long-scroll') {
        void runLongScrollExport();
      } else if (kind === 'a5-pdf-save') {
        void runA5PdfExport('save');
      } else {
        void runA5PdfExport('share');
      }
    },
    [bookPages.length, isExporting, plates.length, runA5PdfExport, runLongScrollExport, space],
  );

  const canExport = bookPages.length > 0 || plates.length > 0;

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={isExporting ? undefined : onClose}
      overlayOrder={53}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <KeyboardAvoidingView behavior="padding" style={styles.root}>
        <View style={[styles.header, { paddingTop: Math.max(insets.top + 8, 18) }]}>
          <Pressable
            accessibilityLabel="返回画册"
            disabled={isExporting}
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={20} />
          </Pressable>
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>整册画册导出</Text>
            <Text style={styles.headerSub}>
              {`${title} · ${bookSummary.pageCount > 0 ? `${bookSummary.pageCount} 页 · ` : ''}${bookSummary.uniqueImages} 幅作品`}
            </Text>
          </View>
          <View style={styles.headerSpacer} />
        </View>

        {/* Format Tabs */}
        <View style={styles.tabRow}>
          <Pressable
            disabled={isExporting}
            onPress={() => {
              setMode('a5-pdf');
              setSavedPdfReceipt(null);
            }}
            style={[styles.tabPill, mode === 'a5-pdf' && styles.tabPillActive]}
          >
            <Text style={[styles.tabPillText, mode === 'a5-pdf' && styles.tabPillTextActive]}>
              A5 典藏画册 PDF
            </Text>
          </Pressable>
          <Pressable
            disabled={isExporting}
            onPress={() => {
              setMode('long-scroll');
              setSavedPdfReceipt(null);
            }}
            style={[styles.tabPill, mode === 'long-scroll' && styles.tabPillActive]}
          >
            <Text style={[styles.tabPillText, mode === 'long-scroll' && styles.tabPillTextActive]}>
              长卷样张 PNG
            </Text>
          </Pressable>
        </View>

        <ScrollView
          bounces={false}
          contentContainerStyle={[
            styles.scrollBody,
            { paddingBottom: Math.max(insets.bottom + 18, 26) },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {mode === 'a5-pdf' ? (
            <View style={styles.pdfSummaryCard}>
              <View style={styles.cardTopMetaRow}>
                <Text style={styles.cardEyebrow}>
                  {spreadMode === 'a4-spread'
                    ? 'A4 SPREAD · 296 × 210 MM'
                    : 'A5 MONOGRAPH · 148 × 210 MM'}
                </Text>
                <Text style={styles.estSizeBadge}>
                  {`约 ${formatFileSize(bookSummary.estimatedBytes)}`}
                </Text>
              </View>

              <TextInput
                editable={!isExporting}
                maxLength={48}
                onChangeText={(txt) => {
                  setDraftFileName(txt);
                  setSavedPdfReceipt(null);
                }}
                placeholder="导出文件名"
                placeholderTextColor="rgba(244,244,242,0.34)"
                style={styles.inlineEditInput}
                value={draftFileName}
              />
              <TextInput
                editable={!isExporting}
                maxLength={120}
                onChangeText={(txt) => {
                  setDraftDedication(txt);
                  setSavedPdfReceipt(null);
                }}
                placeholder="可选：扉页 / 封底题词"
                placeholderTextColor="rgba(244,244,242,0.34)"
                style={styles.inlineDedicationInput}
                value={draftDedication}
              />

              {/* Quality tier & page layout toggles */}
              <View style={styles.optionRow}>
                <View style={styles.miniSegmented}>
                  <Pressable
                    disabled={isExporting}
                    onPress={() => {
                      setQualityTier('high');
                      setSavedPdfReceipt(null);
                      void saveZineExportPreferences(space, { lastPdfQualityTier: 'high' });
                    }}
                    style={[styles.miniSegBtn, qualityTier === 'high' && styles.miniSegBtnActive]}
                  >
                    <Text style={[styles.miniSegText, qualityTier === 'high' && styles.miniSegTextActive]}>
                      高清典藏
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={isExporting}
                    onPress={() => {
                      setQualityTier('share');
                      setSavedPdfReceipt(null);
                      void saveZineExportPreferences(space, { lastPdfQualityTier: 'share' });
                    }}
                    style={[styles.miniSegBtn, qualityTier === 'share' && styles.miniSegBtnActive]}
                  >
                    <Text style={[styles.miniSegText, qualityTier === 'share' && styles.miniSegTextActive]}>
                      轻量分享
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.miniSegmented}>
                  <Pressable
                    disabled={isExporting}
                    onPress={() => {
                      setSpreadMode('a5-single');
                      setSavedPdfReceipt(null);
                    }}
                    style={[styles.miniSegBtn, spreadMode === 'a5-single' && styles.miniSegBtnActive]}
                  >
                    <Text style={[styles.miniSegText, spreadMode === 'a5-single' && styles.miniSegTextActive]}>
                      A5单页
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={isExporting}
                    onPress={() => {
                      setSpreadMode('a4-spread');
                      setSavedPdfReceipt(null);
                    }}
                    style={[styles.miniSegBtn, spreadMode === 'a4-spread' && styles.miniSegBtnActive]}
                  >
                    <Text style={[styles.miniSegText, spreadMode === 'a4-spread' && styles.miniSegTextActive]}>
                      A4对开
                    </Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.quickToggleRow}>
                <Pressable
                  disabled={isExporting}
                  onPress={() => {
                    setShowFooterMeta((v) => !v);
                    setSavedPdfReceipt(null);
                  }}
                  style={[styles.toggleChip, showFooterMeta && styles.toggleChipActive]}
                >
                  <Text style={[styles.toggleChipText, showFooterMeta && styles.toggleChipTextActive]}>
                    页码
                  </Text>
                </Pressable>
                <Pressable
                  disabled={isExporting}
                  onPress={() => {
                    setShowSwatches((v) => !v);
                    setSavedPdfReceipt(null);
                  }}
                  style={[styles.toggleChip, showSwatches && styles.toggleChipActive]}
                >
                  <Text style={[styles.toggleChipText, showSwatches && styles.toggleChipTextActive]}>
                    色票
                  </Text>
                </Pressable>
                <View style={styles.selActionsRight}>
                  <Pressable
                    disabled={isExporting}
                    onPress={() => {
                      setSelectedPageIds(bookPages.map((pg) => pg.pageId));
                      setSavedPdfReceipt(null);
                    }}
                  >
                    <Text style={styles.selActionLink}>全选</Text>
                  </Pressable>
                  <Pressable
                    disabled={isExporting || !bookPages[currentPageIndex]}
                    onPress={() => {
                      const cur = bookPages[currentPageIndex];
                      if (cur) {
                        setSelectedPageIds([cur.pageId]);
                        setSavedPdfReceipt(null);
                      }
                    }}
                  >
                    <Text style={styles.selActionLink}>仅本页</Text>
                  </Pressable>
                  <Pressable
                    disabled={isExporting}
                    onPress={() => {
                      setSelectedPageIds([]);
                      setSavedPdfReceipt(null);
                    }}
                  >
                    <Text style={styles.selActionLink}>清空</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.metricsRow}>
                <View style={styles.metricBox}>
                  <Text style={styles.metricVal}>{`${bookSummary.selectedPageCount}/${bookSummary.pageCount}`}</Text>
                  <Text style={styles.metricLabel}>导出页数</Text>
                </View>
                <View style={styles.metricBox}>
                  <Text style={styles.metricVal}>{bookSummary.uniqueImages}</Text>
                  <Text style={styles.metricLabel}>收录作品</Text>
                </View>
                <View style={styles.metricBox}>
                  <Text style={styles.metricVal}>{bookSummary.paperCount}</Text>
                  <Text style={styles.metricLabel}>纸张配色</Text>
                </View>
              </View>

              {/* Virtualized selectable miniature preview strip */}
              {book && bookPages.length > 0 ? (
                <FlatList
                  ItemSeparatorComponent={() => <View style={styles.pdfThumbSep} />}
                  contentContainerStyle={styles.pdfThumbStrip}
                  data={bookPages}
                  getItemLayout={(_data, index) => ({
                    index,
                    length: 122,
                    offset: 122 * index,
                  })}
                  horizontal
                  initialNumToRender={5}
                  keyExtractor={(pg, idx) => `pdf-thumb-${pg.pageId}-${idx}`}
                  maxToRenderPerBatch={4}
                  renderItem={({ item: pg, index: idx }) => {
                    const pgTheme = pageThemes[pg.pageId] ?? theme;
                    const isSelected = selectedPageIdSet.has(pg.pageId);
                    return (
                      <Pressable
                        accessibilityLabel={`切换导出第 ${idx + 1} 页`}
                        disabled={isExporting}
                        onPress={() => toggleSelectedPage(pg.pageId)}
                        style={styles.pdfThumbCardWrap}
                      >
                        <View
                          style={[
                            styles.pdfThumbFrame,
                            { borderColor: isSelected ? '#F2F0EB' : pgTheme.hairline },
                            !isSelected && styles.pdfThumbDimmed,
                          ]}
                        >
                          <ZineExportPageView
                            book={book}
                            craftConfig={craftConfig}
                            dedication={draftDedication.trim() || null}
                            isPreview
                            page={pg}
                            pageHeight={159}
                            pageWidth={112}
                            space={space}
                            theme={pgTheme}
                            title={title}
                          />
                          <View style={[styles.selectCheckBadge, isSelected && styles.selectCheckBadgeOn]}>
                            {isSelected ? (
                              <Ionicons color="#121316" name="checkmark" size={11} />
                            ) : null}
                          </View>
                        </View>
                        <Text style={[styles.pdfThumbPageNum, isSelected && styles.pdfThumbPageNumOn]}>
                          {`P.${String(idx + 1).padStart(2, '0')}`}
                        </Text>
                      </Pressable>
                    );
                  }}
                  showsHorizontalScrollIndicator={false}
                  windowSize={5}
                />
              ) : null}

              {savedPdfReceipt ? (
                <View style={styles.savedReceiptBar}>
                  <View style={styles.savedReceiptLeft}>
                    <Ionicons color="#A8D5B2" name="checkmark-circle" size={16} />
                    <Text numberOfLines={1} style={styles.savedReceiptText}>
                      {`已保存 ${savedPdfReceipt.fileName}（${savedPdfReceipt.pageCount} 页${savedPdfReceipt.sizeLabel}）`}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      void (async () => {
                        const opened = await openNativePdfUri(savedPdfReceipt.safUri);
                        if (!opened) {
                          const shared = await safeSharePdfFile(
                            savedPdfReceipt.safUri,
                            savedPdfReceipt.fileName,
                          );
                          if (!shared) {
                            onToast('请在系统文件管理器中打开已保存的 PDF');
                          }
                        }
                      })();
                    }}
                    style={styles.savedReceiptOpenBtn}
                  >
                    <Text style={styles.savedReceiptOpenText}>打开</Text>
                  </Pressable>
                </View>
              ) : null}

              <Text style={styles.cardHint}>
                轻点缩略页可勾选导出范围；逐页同步排版、单页纸色、边框与已保留编辑。
                {bookSummary.truncatedImages > 0
                  ? `（单册上限 ${ZINE_BOOK_A5_PDF_MAX_PLATES} 幅静图）`
                  : ''}
              </Text>
            </View>
          ) : (
            <View style={styles.longScrollPreviewWrap}>
              {longScrollSegments.length > 1 ? (
                <ScrollView
                  contentContainerStyle={styles.segmentChipsRow}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                >
                  {longScrollSegments.map((seg) => (
                    <Pressable
                      disabled={isExporting}
                      key={`ls-seg-${seg.index}`}
                      onPress={() => setLongScrollSegmentIdx(seg.index)}
                      style={[
                        styles.toggleChip,
                        seg.index === safeSegmentIdx && styles.toggleChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.toggleChipText,
                          seg.index === safeSegmentIdx && styles.toggleChipTextActive,
                        ]}
                      >
                        {`P.${seg.label}`}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}
              <Text style={styles.cardHint}>
                {longScrollSegments.length > 1 && activeLongScrollSegment
                  ? `分 ${longScrollSegments.length} 段导出以防大图内存溢出，当前第 ${activeLongScrollSegment.label} 页`
                  : `按原画册逐页排版拼接（当前预览 ${longScrollBookPlan.pages.length} 页）`}
              </Text>
              {book && longScrollBookPlan.pages.length > 0 ? (
                <View style={styles.previewFrame}>
                  <LongScrollBookCanvas
                    book={book}
                    canvasWidth={previewWidth}
                    craftConfig={craftConfig}
                    dedication={draftDedication.trim() || null}
                    isPreview
                    pageThemes={pageThemes}
                    pages={longScrollBookPlan.pages}
                    space={space}
                    theme={theme}
                    title={title}
                  />
                </View>
              ) : null}
            </View>
          )}

          {progressLabel ? (
            <View style={styles.progressRow}>
              <ActivityIndicator color={colors.gallery.darkroomInk} size="small" />
              <Text style={styles.progressText}>{progressLabel}</Text>
            </View>
          ) : null}

          {mode === 'a5-pdf' ? (
            <View style={styles.pdfActionRow}>
              {Platform.OS === 'android' ? (
                <Pressable
                  accessibilityLabel="保存高清 PDF 到本地"
                  disabled={isExporting || !canExportPdf}
                  onPress={() => triggerExport('a5-pdf-save')}
                  style={({ pressed }) => [
                    styles.exportBtn,
                    styles.pdfPrimaryBtn,
                    (isExporting || !canExportPdf) && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons color="#121316" name="download-outline" size={16} />
                  <Text style={styles.exportBtnText}>
                    {space === 'personal' ? '保存到本地（隐私）' : '保存到本地'}
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityLabel="生成并分享画册 PDF"
                disabled={isExporting || !canExportPdf}
                onPress={() => triggerExport('a5-pdf-share')}
                style={({ pressed }) => [
                  Platform.OS === 'android' ? styles.exportSecondaryBtn : styles.exportBtn,
                  styles.pdfShareBtn,
                  (isExporting || !canExportPdf) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  color={Platform.OS === 'android' ? colors.gallery.darkroomInk : '#121316'}
                  name="share-outline"
                  size={16}
                />
                <Text
                  style={
                    Platform.OS === 'android' ? styles.exportSecondaryBtnText : styles.exportBtnText
                  }
                >
                  {Platform.OS === 'android'
                    ? '分享 PDF'
                    : space === 'personal'
                      ? '生成并分享 PDF（隐私确认）'
                      : '生成并分享 A5 典藏 PDF'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              disabled={isExporting || !canExport}
              onPress={() => triggerExport('long-scroll')}
              style={({ pressed }) => [
                styles.exportBtn,
                (isExporting || !canExport) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color="#121316" name="image-outline" size={16} />
              <Text style={styles.exportBtnText}>
                {space === 'personal'
                  ? '保存长卷样张到相册（隐私确认）'
                  : '保存长卷样张 PNG 到相册'}
              </Text>
            </Pressable>
          )}
        </ScrollView>

        {/* Offscreen high-res Long-Scroll capture host mounted STRICTLY during active export */}
        {isCapturingLongScroll ? (
          book && longScrollBookPlan.pages.length > 0 ? (
            <View pointerEvents="none" style={styles.offscreenCaptureHost}>
              <View collapsable={false} ref={longScrollCaptureRef}>
                <LongScrollBookCanvas
                  book={book}
                  canvasWidth={longScrollBookPlan.canvasWidth}
                  craftConfig={craftConfig}
                  dedication={draftDedication.trim() || null}
                  onImageSettled={handleLongScrollImageSettled}
                  pageThemes={pageThemes}
                  pages={longScrollBookPlan.pages}
                  space={space}
                  theme={theme}
                  title={title}
                />
              </View>
            </View>
          ) : null
        ) : null}

        <AppDialog
          danger
          message="当前处于隐私空间。导出长卷图片或 A5 PDF 后，文件将离开 Pixory 隐私沙盒并进入系统相册或外部应用。确认继续？"
          onClose={() => setPendingPersonalAction(null)}
          onPrimary={() => {
            const action = pendingPersonalAction;
            setPendingPersonalAction(null);
            if (action === 'long-scroll') {
              void runLongScrollExport();
            } else if (action === 'a5-pdf-save') {
              void runA5PdfExport('save');
            } else if (action === 'a5-pdf-share') {
              void runA5PdfExport('share');
            }
          }}
          primaryLabel="确认导出"
          secondaryLabel="取消"
          space={space}
          title="隐私空间导出确认"
          tone="dark"
          visible={pendingPersonalAction != null}
        />

        <PersonalStealthCurtain space={space} />
      </KeyboardAvoidingView>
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
    flex: 1,
    gap: 2,
    paddingHorizontal: 8,
  },
  headerTitle: {
    ...typography.createControlLabelStyle(14.5),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  headerSub: {
    ...typography.createControlLabelStyle(10.5),
    color: 'rgba(244, 244, 242, 0.48)',
  },
  headerSpacer: {
    width: 32,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 10,
    paddingHorizontal: spacing[4],
  },
  tabPill: {
    alignItems: 'center',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    paddingVertical: 8,
  },
  tabPillActive: {
    backgroundColor: 'rgba(244, 242, 238, 0.95)',
    borderColor: 'rgba(244, 242, 238, 0.95)',
  },
  tabPillText: {
    ...typography.createControlLabelStyle(12),
    color: 'rgba(244, 244, 242, 0.72)',
  },
  tabPillTextActive: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  scrollBody: {
    gap: 14,
    paddingHorizontal: spacing[4],
    paddingTop: 4,
  },
  pdfSummaryCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.09)',
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 12,
    padding: 16,
  },
  cardEyebrow: {
    color: 'rgba(244, 244, 242, 0.44)',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
    letterSpacing: 1.2,
  },
  cardTopMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  estSizeBadge: {
    color: 'rgba(244, 244, 242, 0.68)',
    fontFamily: typography.family.mono,
    fontSize: 10,
  },
  inlineEditInput: {
    borderBottomColor: 'rgba(255, 255, 255, 0.16)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    fontSize: 15.5,
    paddingVertical: 5,
  },
  inlineDedicationInput: {
    borderBottomColor: 'rgba(255, 255, 255, 0.10)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    color: 'rgba(244, 244, 242, 0.78)',
    fontSize: 12,
    paddingVertical: 4,
  },
  optionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  miniSegmented: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'rgba(255, 255, 255, 0.10)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    padding: 2,
  },
  miniSegBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flex: 1,
    paddingVertical: 5,
  },
  miniSegBtnActive: {
    backgroundColor: '#F2F0EB',
  },
  miniSegText: {
    color: 'rgba(244, 244, 242, 0.68)',
    fontSize: 11,
  },
  miniSegTextActive: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  quickToggleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  toggleChip: {
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  toggleChipActive: {
    backgroundColor: 'rgba(242, 240, 235, 0.92)',
    borderColor: 'rgba(242, 240, 235, 0.92)',
  },
  toggleChipText: {
    color: 'rgba(244, 244, 242, 0.68)',
    fontSize: 11,
  },
  toggleChipTextActive: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
  },
  selActionsRight: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
  },
  selActionLink: {
    color: 'rgba(244, 244, 242, 0.72)',
    fontSize: 11,
  },
  pdfThumbDimmed: {
    opacity: 0.42,
  },
  selectCheckBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(12, 13, 16, 0.55)',
    borderColor: 'rgba(255, 255, 255, 0.5)',
    borderRadius: 99,
    borderWidth: 1,
    height: 18,
    justifyContent: 'center',
    position: 'absolute',
    right: 5,
    top: 5,
    width: 18,
  },
  selectCheckBadgeOn: {
    backgroundColor: '#F2F0EB',
    borderColor: '#F2F0EB',
  },
  pdfThumbPageNumOn: {
    color: '#F2F0EB',
  },
  savedReceiptBar: {
    alignItems: 'center',
    backgroundColor: 'rgba(168, 213, 178, 0.10)',
    borderColor: 'rgba(168, 213, 178, 0.28)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  savedReceiptLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minWidth: 0,
  },
  savedReceiptText: {
    color: '#D8EBD9',
    flexShrink: 1,
    fontSize: 11.5,
  },
  savedReceiptOpenBtn: {
    backgroundColor: '#F2F0EB',
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  savedReceiptOpenText: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
    fontSize: 11,
  },
  segmentChipsRow: {
    gap: 8,
    paddingHorizontal: 4,
  },
  cardTitle: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    fontSize: 17,
  },
  cardDedication: {
    color: 'rgba(244, 244, 242, 0.68)',
    fontSize: 12.5,
    lineHeight: 18,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  metricBox: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: 2,
    paddingVertical: 10,
  },
  metricVal: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.mono,
    fontSize: 16,
  },
  metricLabel: {
    color: 'rgba(244, 244, 242, 0.52)',
    fontSize: 10.5,
  },
  pdfThumbStrip: {
    paddingVertical: 2,
  },
  pdfThumbSep: {
    width: 10,
  },
  pdfThumbCardWrap: {
    alignItems: 'center',
    gap: 4,
  },
  pdfThumbFrame: {
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  pdfThumbPageNum: {
    color: 'rgba(244, 244, 242, 0.48)',
    fontFamily: typography.family.mono,
    fontSize: 9.5,
  },
  cardHint: {
    color: 'rgba(244, 244, 242, 0.54)',
    fontSize: 11.5,
    lineHeight: 17,
  },
  longScrollPreviewWrap: {
    alignItems: 'center',
    gap: 10,
  },
  previewFrame: {
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  progressRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: 4,
  },
  progressText: {
    color: 'rgba(244, 244, 242, 0.78)',
    fontSize: 12,
  },
  pdfActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  pdfPrimaryBtn: {
    flex: 1.25,
  },
  pdfShareBtn: {
    flex: 1,
  },
  exportBtn: {
    alignItems: 'center',
    backgroundColor: '#F2F0EB',
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: 16,
  },
  exportBtnText: {
    color: '#121316',
    fontFamily: typography.family.sansMedium,
    fontSize: 13.5,
  },
  exportSecondaryBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 7,
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: 14,
  },
  exportSecondaryBtnText: {
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
    fontSize: 13.5,
  },
  offscreenCaptureHost: {
    left: -9999,
    opacity: 0.01,
    position: 'absolute',
    top: 0,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.76,
  },
});
