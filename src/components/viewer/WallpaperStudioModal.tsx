import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageListItem, PixorySpace } from '../../database';
import { typography } from '../../design/tokens';
import {
  hasNativeWallpaperSupport,
  setNativeSystemWallpaper,
  type NativeWallpaperTarget,
} from '../../native/pixoryMediaModule';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import { resolveSafeViewerDecodeSize } from '../../utils/imageViewerMath';
import { getSafeCaptureRef } from '../../utils/viewShotRuntime';
import {
  computeOutpaintBackdropStops,
  computeWallpaperTargetDimensions,
  extractSecondaryPaletteHex,
  requiresWallpaperPrivacyWarning,
  resolveWallpaperBaseScale,
  type WallpaperOutpaintMode,
  type WallpaperPreviewOverlayMode,
} from '../../utils/wallpaperStudioMath';
import { AppDialog } from '../AppDialog';
import { InWindowModal } from '../InWindowModal';
import { SecureImage } from '../SecureImage';
import { WallpaperDeviceOverlay } from './WallpaperDeviceOverlay';

const OVERLAY_OPTIONS: ReadonlyArray<{ id: WallpaperPreviewOverlayMode; label: string }> = [
  { id: 'magazine-lock', label: '杂志锁屏' },
  { id: 'minimal-clock', label: '极简时钟' },
  { id: 'home-grid', label: '桌面图标' },
  { id: 'clean', label: '纯净预览' },
];

const OUTPAINT_OPTIONS: ReadonlyArray<{ id: WallpaperOutpaintMode; label: string }> = [
  { id: 'oklab-gradient', label: '流光融色' },
  { id: 'mirror-frost', label: '柔彩延展' },
  { id: 'obsidian-vignette', label: '暗房曜石' },
];

export interface WallpaperStudioModalProps {
  visible: boolean;
  image: ImageListItem | null | undefined;
  space: PixorySpace;
  onClose: () => void;
  onToast: (message: string) => void;
}

/**
 * Lockscreen Depth Simulator & Zero-Residue Native Wallpaper Studio (WP6):
 * - WYSIWYG lockscreen/homescreen overlays verify subject placement clear of clocks & icons.
 * - OKLab zero-banding backdrop extends landscape/square art smoothly onto 9:20 phone screens.
 * - Dual-track output: native `WallpaperManager` zero-residue direct apply on updated APKs,
 *   or exact device-resolution PNG save to album on pure-OTA 2.9.7 clients.
 */
export const WallpaperStudioModal = memo(function WallpaperStudioModal({
  visible,
  image,
  space,
  onClose,
  onToast,
}: WallpaperStudioModalProps) {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const captureStageRef = useRef<View>(null);

  const [overlayMode, setOverlayMode] = useState<WallpaperPreviewOverlayMode>('magazine-lock');
  const [outpaintMode, setOutpaintMode] = useState<WallpaperOutpaintMode>('oklab-gradient');
  const [topDimShield, setTopDimShield] = useState(true);
  const [isApplying, setIsApplying] = useState(false);
  const [applyingAction, setApplyingAction] = useState<NativeWallpaperTarget | 'album' | null>(null);
  const [pendingAction, setPendingAction] = useState<NativeWallpaperTarget | 'album' | null>(null);
  const [privacyConfirmVisible, setPrivacyConfirmVisible] = useState(false);

  const scaleSV = useSharedValue(1);
  const savedScaleSV = useSharedValue(1);
  const txSV = useSharedValue(0);
  const tySV = useSharedValue(0);
  const savedTxSV = useSharedValue(0);
  const savedTySV = useSharedValue(0);
  const pinchFocalXSV = useSharedValue(0);
  const pinchFocalYSV = useSharedValue(0);

  // Reset pan/zoom framing and pending privacy dialog whenever switching artwork or closing.
  useEffect(() => {
    scaleSV.value = 1;
    savedScaleSV.value = 1;
    txSV.value = 0;
    tySV.value = 0;
    savedTxSV.value = 0;
    savedTySV.value = 0;
    setPrivacyConfirmVisible(false);
    setPendingAction(null);
  }, [image?.id, savedScaleSV, savedTxSV, savedTySV, scaleSV, txSV, tySV, visible]);

  const targetDims = useMemo(
    () => computeWallpaperTargetDimensions(winW, winH, PixelRatio.get()),
    [winH, winW],
  );

  // Keep the captured stage strictly portrait-proportioned even if viewer is rotated to landscape,
  // preventing `createScaledBitmap` from horizontally squishing a landscape capture into portrait.
  const stageW = winW > winH ? Math.max(180, Math.round(winH * targetDims.aspectRatio)) : winW;
  const stageH = winH;

  const fitSpec = useMemo(
    () =>
      resolveWallpaperBaseScale(
        image?.width ?? stageW,
        image?.height ?? stageH,
        stageW,
        stageH,
      ),
    [image?.height, image?.width, stageH, stageW],
  );

  const artworkDecodeSize = useMemo(
    () =>
      resolveSafeViewerDecodeSize(
        image?.width ?? stageW,
        image?.height ?? stageH,
        stageW,
        stageH,
        'width',
        PixelRatio.get(),
      ),
    [image?.height, image?.width, stageH, stageW],
  );

  const secondaryHex = useMemo(
    () => extractSecondaryPaletteHex(image?.paletteJson, image?.dominantHex),
    [image?.dominantHex, image?.paletteJson],
  );

  const backdropSpec = useMemo(
    () =>
      computeOutpaintBackdropStops(
        image?.dominantHex,
        secondaryHex,
        outpaintMode,
      ),
    [image?.dominantHex, outpaintMode, secondaryHex],
  );

  const nativeWallpaperReady = hasNativeWallpaperSupport();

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
          const nextScale = Math.max(0.75, Math.min(4.5, prevScale * e.scale));
          const ratio = nextScale / prevScale;
          const rawTx = pinchFocalXSV.value - (pinchFocalXSV.value - savedTxSV.value) * ratio;
          const rawTy = pinchFocalYSV.value - (pinchFocalYSV.value - savedTySV.value) * ratio;
          const maxX = Math.max(stageW * 0.35, (fitSpec.containWidth * nextScale) * 0.5 + stageW * 0.25);
          const maxY = Math.max(stageH * 0.35, (fitSpec.containHeight * nextScale) * 0.5 + stageH * 0.25);
          scaleSV.value = nextScale;
          txSV.value = Math.max(-maxX, Math.min(maxX, rawTx));
          tySV.value = Math.max(-maxY, Math.min(maxY, rawTy));
        }),
    [
      fitSpec.containHeight,
      fitSpec.containWidth,
      pinchFocalXSV,
      pinchFocalYSV,
      savedScaleSV,
      savedTxSV,
      savedTySV,
      scaleSV,
      stageH,
      stageW,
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
          const maxX = Math.max(stageW * 0.35, (fitSpec.containWidth * scaleSV.value) * 0.5 + stageW * 0.25);
          const maxY = Math.max(stageH * 0.35, (fitSpec.containHeight * scaleSV.value) * 0.5 + stageH * 0.25);
          txSV.value = Math.max(-maxX, Math.min(maxX, savedTxSV.value + e.translationX));
          tySV.value = Math.max(-maxY, Math.min(maxY, savedTySV.value + e.translationY));
        }),
    [fitSpec.containHeight, fitSpec.containWidth, savedTxSV, savedTySV, scaleSV, stageH, stageW, txSV, tySV],
  );

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd(() => {
          'worklet';
          const target = Math.abs(scaleSV.value - fitSpec.coverScale) < 0.08 ? 1 : fitSpec.coverScale;
          scaleSV.value = withSpring(target);
          txSV.value = withSpring(0);
          tySV.value = withSpring(0);
        }),
    [fitSpec.coverScale, scaleSV, txSV, tySV],
  );

  const composedGesture = useMemo(
    () => Gesture.Race(doubleTapGesture, Gesture.Simultaneous(pinchGesture, panGesture)),
    [doubleTapGesture, panGesture, pinchGesture],
  );

  const artworkAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: txSV.value },
      { translateY: tySV.value },
      { scale: scaleSV.value },
    ],
  }));

  const executeWallpaperOutput = useCallback(
    async (action: NativeWallpaperTarget | 'album') => {
      if (!image || isApplying) return;
      const captureRef = getSafeCaptureRef();
      if (!captureRef || !captureStageRef.current) {
        onToast('当前安装包不支持原生成图截图，请升级 APK');
        return;
      }
      setIsApplying(true);
      setApplyingAction(action);
      let tmpUri: string | null = null;
      try {
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        tmpUri = await captureRef(captureStageRef.current, {
          format: 'png',
          quality: 1,
          width: targetDims.widthPx,
          height: targetDims.heightPx,
          result: 'tmpfile',
        });

        if (action === 'album' || !nativeWallpaperReady) {
          await saveImageToSystemAlbum(tmpUri, null, 'Pixory');
          onToast(`已保存本机满屏壁纸至相册 (${targetDims.widthPx}×${targetDims.heightPx})`);
          return;
        }

        await setNativeSystemWallpaper(tmpUri, action);
        const label =
          action === 'lock' ? '锁屏壁纸' : action === 'home' ? '桌面壁纸' : '锁屏与桌面壁纸';
        onToast(`已零冗余直接设为系统${label}`);
        onClose();
      } catch {
        onToast('壁纸生成或设定失败，请重试');
      } finally {
        if (tmpUri) {
          await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => undefined);
        }
        setIsApplying(false);
        setApplyingAction(null);
        setPendingAction(null);
      }
    },
    [image, isApplying, nativeWallpaperReady, onClose, onToast, targetDims.heightPx, targetDims.widthPx],
  );

  const requestOutput = useCallback(
    (action: NativeWallpaperTarget | 'album') => {
      if (requiresWallpaperPrivacyWarning(space)) {
        setPendingAction(action);
        setPrivacyConfirmVisible(true);
        return;
      }
      void executeWallpaperOutput(action);
    },
    [executeWallpaperOutput, space],
  );

  if (!visible || !image) {
    return null;
  }

  const displayUri = image.originalFileUri || image.thumbnailFileUri || '';

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={isApplying ? () => undefined : onClose}
      overlayOrder={42}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.root}>
        {/* Clean capture target (EXCLUDES simulated clock/grid & HUD chrome!) */}
        <View style={styles.stageCenterWrap}>
          <GestureDetector gesture={composedGesture}>
            <View
              collapsable={false}
              ref={captureStageRef}
              style={[styles.wallpaperCanvas, { width: stageW, height: stageH }]}
            >
              <LinearGradient
                colors={backdropSpec.colors}
                locations={backdropSpec.locations}
                style={StyleSheet.absoluteFill}
              />
              {outpaintMode === 'mirror-frost' ? (
                <View pointerEvents="none" style={styles.mirrorFrostBackdrop}>
                  <SecureImage
                    blurRadius={28}
                    contentFit="cover"
                    priority="normal"
                    space={space}
                    style={[StyleSheet.absoluteFill, styles.mirrorFrostImage]}
                    transition={0}
                    uri={image.thumbnailFileUri || displayUri}
                  />
                </View>
              ) : null}
              <Animated.View
                style={[
                  styles.artworkFrame,
                  {
                    width: fitSpec.containWidth,
                    height: fitSpec.containHeight,
                  },
                  artworkAnimStyle,
                ]}
              >
                <SecureImage
                  contentFit="contain"
                  decodeTargetSize={artworkDecodeSize}
                  priority="high"
                  space={space}
                  style={StyleSheet.absoluteFill}
                  transition={0}
                  uri={displayUri}
                />
              </Animated.View>
              {topDimShield ? (
                <LinearGradient
                  colors={['rgba(0,0,0,0.32)', 'rgba(0,0,0,0)']}
                  locations={[0, 0.34]}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
            </View>
          </GestureDetector>
        </View>

        {/* Simulated lockscreen / desktop overlay aligned 1:1 to the wallpaper stage frame */}
        <View pointerEvents="none" style={styles.stageCenterWrap}>
          <View pointerEvents="none" style={{ width: stageW, height: stageH, overflow: 'hidden' }}>
            <WallpaperDeviceOverlay
              bottomInset={insets.bottom}
              mode={overlayMode}
              topInset={insets.top}
            />
          </View>
        </View>

        {/* Top close button */}
        <View
          pointerEvents="box-none"
          style={[styles.topBar, { paddingTop: Math.max(insets.top + 8, 22) }]}
        >
          <Pressable
            accessibilityLabel="关闭壁纸试衣间"
            accessibilityRole="button"
            disabled={isApplying}
            onPress={onClose}
            style={[styles.topGlassBtn, isApplying && styles.pressed]}
          >
            <Ionicons color="#FFFFFF" name="close" size={20} />
          </Pressable>
          <Pressable
            accessibilityLabel={topDimShield ? '关闭时钟护眼暗幕' : '开启时钟护眼暗幕'}
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setTopDimShield((v) => !v);
            }}
            style={[styles.shieldPill, topDimShield && styles.shieldPillActive]}
          >
            <Ionicons color={topDimShield ? '#101012' : '#FFFFFF'} name="contrast-outline" size={13} />
            <Text style={[styles.shieldPillText, topDimShield && styles.shieldPillTextDark]}>
              顶暗护眼
            </Text>
          </Pressable>
        </View>

        {/* Bottom compact studio control dock */}
        <View
          style={[
            styles.bottomDock,
            { paddingBottom: Math.max(insets.bottom + 12, 20) },
          ]}
        >
          <View style={styles.segmentRow}>
            {OVERLAY_OPTIONS.map((opt) => {
              const active = overlayMode === opt.id;
              return (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  key={opt.id}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setOverlayMode(opt.id);
                  }}
                  style={[styles.segBtn, active && styles.segBtnActive]}
                >
                  <Text style={[styles.segText, active && styles.segTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.segmentRow}>
            {OUTPAINT_OPTIONS.map((opt) => {
              const active = outpaintMode === opt.id;
              return (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  key={opt.id}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setOutpaintMode(opt.id);
                  }}
                  style={[styles.segBtn, active && styles.segBtnActive]}
                >
                  <Text style={[styles.segText, active && styles.segTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {nativeWallpaperReady ? (
            <View style={styles.actionRow}>
              <Pressable
                disabled={isApplying}
                onPress={() => requestOutput('lock')}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
              >
                {applyingAction === 'lock' ? (
                  <ActivityIndicator color="#101012" size="small" />
                ) : (
                  <Text style={styles.primaryBtnText}>设锁屏</Text>
                )}
              </Pressable>
              <Pressable
                disabled={isApplying}
                onPress={() => requestOutput('home')}
                style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
              >
                {applyingAction === 'home' ? (
                  <ActivityIndicator color="#F4F4F2" size="small" />
                ) : (
                  <Text style={styles.secondaryBtnText}>设桌面</Text>
                )}
              </Pressable>
              <Pressable
                disabled={isApplying}
                onPress={() => requestOutput('both')}
                style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
              >
                {applyingAction === 'both' ? (
                  <ActivityIndicator color="#F4F4F2" size="small" />
                ) : (
                  <Text style={styles.secondaryBtnText}>双设</Text>
                )}
              </Pressable>
              <Pressable
                disabled={isApplying}
                onPress={() => requestOutput('album')}
                style={({ pressed }) => [styles.iconActionBtn, pressed && styles.pressed]}
              >
                {applyingAction === 'album' ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Ionicons color="#FFFFFF" name="download-outline" size={18} />
                )}
              </Pressable>
            </View>
          ) : (
            <Pressable
              disabled={isApplying}
              onPress={() => requestOutput('album')}
              style={({ pressed }) => [styles.primaryBtnFull, pressed && styles.pressed]}
            >
              {isApplying ? (
                <ActivityIndicator color="#101012" size="small" />
              ) : (
                <Ionicons color="#101012" name="download-outline" size={16} />
              )}
              <Text style={styles.primaryBtnText}>
                {`保存满屏壁纸至相册 (${targetDims.widthPx}×${targetDims.heightPx})`}
              </Text>
            </Pressable>
          )}
        </View>

        <AppDialog
          danger
          message="当前图片位于隐私空间。设为系统壁纸或保存到系统相册后，该画面将在公开锁屏/相册可见，是否继续？"
          onClose={() => {
            setPrivacyConfirmVisible(false);
            setPendingAction(null);
          }}
          onPrimary={() => {
            const action = pendingAction;
            setPrivacyConfirmVisible(false);
            if (action) {
              void executeWallpaperOutput(action);
            }
          }}
          primaryLabel="确认公开应用"
          space={space}
          title="隐私空间外泄风险提示"
          tone="dark"
          visible={privacyConfirmVisible}
        />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#000000',
    flex: 1,
  },
  stageCenterWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wallpaperCanvas: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  artworkFrame: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  mirrorFrostBackdrop: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.72,
    overflow: 'hidden',
  },
  mirrorFrostImage: {
    transform: [{ scale: 1.18 }, { scaleY: -1 }],
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 16,
    position: 'absolute',
    right: 16,
    top: 0,
    zIndex: 20,
  },
  topGlassBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(12, 12, 15, 0.62)',
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  shieldPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(12, 12, 15, 0.62)',
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    height: 34,
    paddingHorizontal: 12,
  },
  shieldPillActive: {
    backgroundColor: '#F4F4F2',
    borderColor: '#F4F4F2',
  },
  shieldPillText: {
    color: '#FFFFFF',
    fontFamily: typography.family.base,
    fontSize: 11.5,
    fontWeight: '500',
  },
  shieldPillTextDark: {
    color: '#101012',
    fontWeight: '600',
  },
  bottomDock: {
    backgroundColor: 'rgba(10, 10, 13, 0.84)',
    borderColor: 'rgba(255,255,255,0.14)',
    borderTopWidth: StyleSheet.hairlineWidth,
    bottom: 0,
    gap: 8,
    left: 0,
    paddingHorizontal: 14,
    paddingTop: 10,
    position: 'absolute',
    right: 0,
    zIndex: 20,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 6,
  },
  segBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255,255,255,0.16)',
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 30,
    justifyContent: 'center',
  },
  segBtnActive: {
    backgroundColor: 'rgba(244,244,242,0.92)',
    borderColor: 'rgba(244,244,242,0.92)',
  },
  segText: {
    color: 'rgba(244,244,242,0.78)',
    fontFamily: typography.family.base,
    fontSize: 11,
    fontWeight: '500',
  },
  segTextActive: {
    color: '#101012',
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  primaryBtn: {
    alignItems: 'center',
    backgroundColor: '#F4F4F2',
    borderRadius: 8,
    flex: 1.4,
    height: 42,
    justifyContent: 'center',
  },
  primaryBtnFull: {
    alignItems: 'center',
    backgroundColor: '#F4F4F2',
    borderRadius: 8,
    flexDirection: 'row',
    gap: 6,
    height: 42,
    justifyContent: 'center',
    marginTop: 2,
  },
  primaryBtnText: {
    color: '#101012',
    fontFamily: typography.family.base,
    fontSize: 13,
    fontWeight: '600',
  },
  secondaryBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255,255,255,0.24)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 42,
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: '#F4F4F2',
    fontFamily: typography.family.base,
    fontSize: 12.5,
    fontWeight: '500',
  },
  iconActionBtn: {
    alignItems: 'center',
    borderColor: 'rgba(255,255,255,0.24)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    height: 42,
    justifyContent: 'center',
    width: 44,
  },
  pressed: {
    opacity: 0.72,
  },
});
