import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, {
  Defs,
  LinearGradient as SvgLinearGradient,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import {
  imageRepository,
  runWithDatabaseSpace,
  type ImageListItem,
  type PixorySpace,
} from '../../database';
import { colors, spacing, typography } from '../../design/tokens';
import { GyroSensorBridge } from '../../hooks/useGyroAttitude';
import {
  computeTactileCardFrame,
  formatTactileAspectLabel,
  sanitizeTactileCaptionTitle,
  type AcrylicTintId,
  type SpecimenBaseId,
  type SpecimenFoilId,
  type TactileMaterialId,
} from '../../utils/tactileArtifactMath';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import { useRouteFocus } from '../RootOverlayPortal';
import { SecureImage } from '../SecureImage';

export interface TactileArtifactModalProps {
  visible: boolean;
  images: readonly ImageListItem[];
  initialImageId?: number | null;
  ipName?: string;
  space: PixorySpace;
  /** Keep parent status-bar visibility untouched when opened over immersive screens like ImageViewerScreen. */
  preserveStatusBar?: boolean;
  onClose: () => void;
  onOpenViewer?: (image: ImageListItem) => void;
  onNoteUpdated?: (imageId: number, note: string | null) => void;
  onToast?: (message: string) => void;
}

const DRAG_RETURN_SPRING = {
  mass: 0.85,
  damping: 7.5,
  stiffness: 195,
} as const;

const ACRYLIC_TINTS: Record<
  AcrylicTintId,
  {
    label: string;
    dotColor: string;
    shellBg: string;
    sliceBg: string;
    sliceBorder: string;
    outerBorder: string;
    innerRim: string;
    glintTint: string;
  }
> = {
  crystal: {
    label: '冰透水晶',
    dotColor: '#DCEBF5',
    shellBg: 'rgba(232, 244, 255, 0.14)',
    sliceBg: 'rgba(216, 236, 252, 0.18)',
    sliceBorder: 'rgba(235, 248, 255, 0.44)',
    outerBorder: 'rgba(255, 255, 255, 0.46)',
    innerRim: 'rgba(205, 232, 255, 0.32)',
    glintTint: 'rgba(255, 255, 255, 0.56)',
  },
  smoked: {
    label: '烟熏茶晶',
    dotColor: '#7B6D5F',
    shellBg: 'rgba(56, 48, 42, 0.36)',
    sliceBg: 'rgba(98, 84, 70, 0.24)',
    sliceBorder: 'rgba(232, 214, 192, 0.34)',
    outerBorder: 'rgba(242, 228, 208, 0.36)',
    innerRim: 'rgba(218, 198, 172, 0.24)',
    glintTint: 'rgba(255, 242, 222, 0.46)',
  },
  frosted: {
    label: '柔雾磨砂',
    dotColor: '#C5C8CE',
    shellBg: 'rgba(242, 244, 248, 0.24)',
    sliceBg: 'rgba(226, 230, 238, 0.22)',
    sliceBorder: 'rgba(255, 255, 255, 0.38)',
    outerBorder: 'rgba(255, 255, 255, 0.42)',
    innerRim: 'rgba(255, 255, 255, 0.28)',
    glintTint: 'rgba(255, 255, 255, 0.42)',
  },
};

const SPECIMEN_BASES: Record<
  SpecimenBaseId,
  { label: string; bg: string; dot: string; bevelDark: string; bevelLight: string; textMuted: string }
> = {
  'warm-cotton': {
    label: '暖棉卡',
    bg: '#F2ECE0',
    dot: '#EFE7D8',
    bevelDark: 'rgba(26, 22, 16, 0.22)',
    bevelLight: 'rgba(255, 255, 255, 0.85)',
    textMuted: 'rgba(42, 36, 28, 0.54)',
  },
  obsidian: {
    label: '曜石黑',
    bg: '#16161A',
    dot: '#1E1F25',
    bevelDark: 'rgba(0, 0, 0, 0.72)',
    bevelLight: 'rgba(255, 255, 255, 0.14)',
    textMuted: 'rgba(236, 232, 224, 0.52)',
  },
};

const SPECIMEN_FOILS: Record<
  SpecimenFoilId,
  { label: string; dot: string; baseHex: string; highlightHex: string; deepHex: string }
> = {
  'champagne-gold': {
    label: '香槟金',
    dot: '#D9B978',
    baseHex: '#B89652',
    highlightHex: '#FFF1C7',
    deepHex: '#7A5E29',
  },
  'holographic-silver': {
    label: '冷银箔',
    dot: '#C9D6E2',
    baseHex: '#92A2B4',
    highlightHex: '#F7FBFF',
    deepHex: '#596778',
  },
};

/**
 * Interactive single-artwork Tactile Artifact stage:
 * - Material 1: Transparent Thick Acrylic Block (4 micro-stepped rounded bevel slices, zero corner artifacts)
 * - Material 2: Metallic Foil Specimen Card (2.5D parallax + masked metallic foil sweep)
 * - Uses mountable/unmountable `<GyroSensorBridge />` (GRAVITY relative baseline) for zero background drain.
 * - Android 3D flip puts `perspective` first in transform and swaps front/back opacity cleanly at 90°.
 */
export const TactileArtifactModal = memo(function TactileArtifactModal({
  visible,
  images,
  initialImageId,
  ipName,
  space,
  preserveStatusBar = false,
  onClose,
  onOpenViewer,
  onNoteUpdated,
  onToast,
}: TactileArtifactModalProps) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const isRouteFocused = useRouteFocus();

  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [material, setMaterial] = useState<TactileMaterialId>('acrylic');
  const [acrylicTint, setAcrylicTint] = useState<AcrylicTintId>('crystal');
  const [specimenBase, setSpecimenBase] = useState<SpecimenBaseId>('warm-cotton');
  const [specimenFoil, setSpecimenFoil] = useState<SpecimenFoilId>('champagne-gold');
  const [flipped, setFlipped] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  const staticImages = useMemo(
    () => images.filter((item) => item.mediaType !== 'video'),
    [images],
  );

  const [activeIndex, setActiveIndex] = useState(0);
  const [noteById, setNoteById] = useState<Record<number, string>>({});
  const noteDraftRef = useRef('');
  const wasVisibleRef = useRef(false);
  const lastInitialImageIdRef = useRef<number | null | undefined>(undefined);
  const activeImageIdRef = useRef<number | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => sub.remove();
  }, []);

  // Initialize active index ONLY on fresh open or explicit initialImageId change (never reset on note/pool patch!)
  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      setFlipped(false);
      return;
    }
    const isFreshOpen = !wasVisibleRef.current;
    const initIdChanged = initialImageId !== lastInitialImageIdRef.current;
    wasVisibleRef.current = true;
    lastInitialImageIdRef.current = initialImageId;

    if (staticImages.length === 0) {
      setActiveIndex(0);
      return;
    }

    if (isFreshOpen || initIdChanged) {
      if (initialImageId != null) {
        const idx = staticImages.findIndex((img) => img.id === initialImageId);
        setActiveIndex(idx >= 0 ? idx : 0);
      } else {
        setActiveIndex(0);
      }
      setFlipped(false);
      return;
    }

    // Preserve current artwork across async pool hydration / note updates
    const curId = activeImageIdRef.current;
    if (curId != null) {
      const preserved = staticImages.findIndex((img) => img.id === curId);
      if (preserved >= 0) {
        setActiveIndex(preserved);
        return;
      }
    }
    setActiveIndex((prev) => Math.max(0, Math.min(staticImages.length - 1, prev)));
  }, [initialImageId, staticImages, visible]);

  const activeImage = staticImages[activeIndex] ?? staticImages[0] ?? null;
  activeImageIdRef.current = activeImage?.id ?? null;

  useEffect(() => {
    if (!activeImage) {
      noteDraftRef.current = '';
      return;
    }
    const existing = noteById[activeImage.id] ?? activeImage.note ?? '';
    noteDraftRef.current = existing;
  }, [activeImage, noteById]);

  // Sensor & drag attitude shared values (all UI-thread driven)
  const sensorTiltX = useSharedValue(0);
  const sensorTiltY = useSharedValue(0);
  const dragTiltX = useSharedValue(0);
  const dragTiltY = useSharedValue(0);
  const flipProgress = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) {
      flipProgress.value = flipped ? 1 : 0;
    } else {
      flipProgress.value = withTiming(flipped ? 1 : 0, {
        duration: 420,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
      });
    }
  }, [flipProgress, flipped, reducedMotion]);

  const combinedTiltX = useDerivedValue(() => {
    if (reducedMotion || flipped) return 0;
    return Math.max(-1, Math.min(1, sensorTiltX.value + dragTiltX.value));
  });

  const combinedTiltY = useDerivedValue(() => {
    if (reducedMotion || flipped) return 0;
    return Math.max(-1, Math.min(1, sensorTiltY.value + dragTiltY.value));
  });

  const toggleFlip = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    setFlipped((prev) => !prev);
  }, []);

  const stageGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(!reducedMotion && !flipped)
      .maxPointers(1)
      .minDistance(4)
      .onUpdate((e) => {
        dragTiltX.value = Math.max(-0.95, Math.min(0.95, e.translationX / 130));
        dragTiltY.value = Math.max(-0.95, Math.min(0.95, e.translationY / 130));
      })
      .onFinalize((e) => {
        dragTiltX.value = withSpring(0, { ...DRAG_RETURN_SPRING, velocity: e.velocityX / 180 });
        dragTiltY.value = withSpring(0, { ...DRAG_RETURN_SPRING, velocity: e.velocityY / 180 });
      });

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd(() => {
        runOnJS(toggleFlip)();
      });

    return Gesture.Simultaneous(pan, doubleTap);
  }, [dragTiltX, dragTiltY, flipped, reducedMotion, toggleFlip]);

  const topBarHeight = insets.top + 54;
  const bottomBarHeight = Math.max(insets.bottom + 18, 28) + 96;
  const stageWidth = screenWidth;
  const stageHeight = Math.max(260, screenHeight - topBarHeight - bottomBarHeight);

  const frame = useMemo(
    () =>
      computeTactileCardFrame(
        stageWidth,
        stageHeight,
        activeImage?.width,
        activeImage?.height,
        material,
      ),
    [activeImage?.height, activeImage?.width, material, stageHeight, stageWidth],
  );

  // Android 3D flip guardrail: `perspective` ALWAYS first in transform, opacity swaps cleanly at 90°.
  const front3DStyle = useAnimatedStyle(() => {
    const flip = flipProgress.value;
    const tx = combinedTiltX.value;
    const ty = combinedTiltY.value;
    const maxDeg = material === 'acrylic' ? 14 : 12;
    const rotY = tx * maxDeg + interpolate(flip, [0, 1], [0, 180]);
    const rotX = -ty * maxDeg;
    const visibleFront = flip < 0.5;
    return {
      opacity: visibleFront ? 1 : 0,
      transform: [
        { perspective: 1200 },
        { rotateX: `${rotX}deg` },
        { rotateY: `${rotY}deg` },
      ],
    };
  });

  const back3DStyle = useAnimatedStyle(() => {
    const flip = flipProgress.value;
    const visibleBack = flip >= 0.5;
    if (flip >= 0.999) {
      return { opacity: 1, transform: [] };
    }
    return {
      opacity: visibleBack ? 1 : 0,
      transform: [
        { perspective: 1200 },
        { rotateY: `${interpolate(flip, [0, 1], [-180, 0])}deg` },
      ],
    };
  });

  const shadowAnimStyle = useAnimatedStyle(() => {
    const tx = combinedTiltX.value;
    const ty = combinedTiltY.value;
    return {
      opacity: flipProgress.value < 0.5 ? 0.55 : 0.35,
      transform: [
        { translateX: -tx * 16 },
        { translateY: 16 - ty * 12 },
        { scaleX: 0.96 },
        { scaleY: 0.96 },
      ],
    };
  });

  const artParallaxStyle = useAnimatedStyle(() => {
    const mult = material === 'acrylic' ? 3.2 : 4.2;
    return {
      transform: [
        { translateX: combinedTiltX.value * mult },
        { translateY: combinedTiltY.value * mult },
      ],
    };
  });

  // 4 micro-stepped rounded acrylic bevel slices (matching exact borderRadius — zero corner poke)
  const slice1Style = useAnimatedStyle(() => ({
    transform: [{ translateX: -combinedTiltX.value * 2.8 }, { translateY: -combinedTiltY.value * 2.8 }],
  }));
  const slice2Style = useAnimatedStyle(() => ({
    transform: [{ translateX: -combinedTiltX.value * 5.6 }, { translateY: -combinedTiltY.value * 5.6 }],
  }));
  const slice3Style = useAnimatedStyle(() => ({
    transform: [{ translateX: -combinedTiltX.value * 8.4 }, { translateY: -combinedTiltY.value * 8.4 }],
  }));
  const slice4Style = useAnimatedStyle(() => ({
    transform: [{ translateX: -combinedTiltX.value * 11.2 }, { translateY: -combinedTiltY.value * 11.2 }],
  }));

  const glassGlintStyle = useAnimatedStyle(() => {
    const tx = combinedTiltX.value;
    const ty = combinedTiltY.value;
    const mag = Math.min(1, Math.hypot(tx, ty));
    return {
      opacity: 0.24 + mag * 0.62,
      transform: [
        { translateX: (tx * 0.85 + ty * 0.35) * frame.cardWidth * 0.72 },
        { translateY: (ty * 0.55 - tx * 0.25) * frame.cardHeight * 0.42 },
        { rotate: '32deg' },
      ],
    };
  });

  const foilSweepStyle = useAnimatedStyle(() => {
    const tx = combinedTiltX.value;
    const ty = combinedTiltY.value;
    const mag = Math.min(1, Math.hypot(tx, ty));
    return {
      opacity: 0.22 + mag * 0.72,
      transform: [
        { translateX: (tx * 0.9 + ty * 0.4) * frame.cardWidth * 0.78 },
        { rotate: '24deg' },
      ],
    };
  });

  const handleSaveNote = useCallback(async () => {
    if (!activeImage || savingNote) return;
    const trimmed = noteDraftRef.current.trim();
    const nextVal = trimmed.length > 0 ? trimmed : null;
    setSavingNote(true);
    try {
      await runWithDatabaseSpace(space, (db) =>
        imageRepository.updateManyNote(db, [activeImage.id], nextVal),
      );
      setNoteById((prev) => ({ ...prev, [activeImage.id]: trimmed }));
      onNoteUpdated?.(activeImage.id, nextVal);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onToast?.(nextVal ? '策展手记已保存' : '已清空手记');
    } catch {
      onToast?.('保存失败，请重试');
    } finally {
      setSavingNote(false);
    }
  }, [activeImage, onNoteUpdated, onToast, savingNote, space]);

  const handleStep = useCallback(
    (delta: number) => {
      if (staticImages.length <= 1) return;
      void Haptics.selectionAsync().catch(() => undefined);
      setFlipped(false);
      setActiveIndex((prev) => (prev + delta + staticImages.length) % staticImages.length);
    },
    [staticImages.length],
  );

  const sensorActive = visible && isRouteFocused && appActive && !reducedMotion && !flipped;
  const tintSpec = ACRYLIC_TINTS[acrylicTint];
  const baseSpec = SPECIMEN_BASES[specimenBase];
  const foilSpec = SPECIMEN_FOILS[specimenFoil];

  const imageUri =
    activeImage?.originalFileUri ||
    activeImage?.coverThumbnailFileUri ||
    activeImage?.thumbnailFileUri ||
    '';

  const plateCode = `NO. ${String(activeIndex + 1).padStart(3, '0')}`;
  const aspectLabel = formatTactileAspectLabel(activeImage?.width, activeImage?.height);
  const cleanTitle = sanitizeTactileCaptionTitle(activeImage?.originalFilename);
  const specimenTitle = cleanTitle ?? ipName ?? 'PIXORY SPECIMEN';
  const currentNote = activeImage ? (noteById[activeImage.id] ?? activeImage.note ?? '') : '';

  return (
    <InWindowModal
      animationType="fade"
      onRequestClose={onClose}
      overlayOrder={46}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={styles.root}>
        {!preserveStatusBar ? (
          <ExpoStatusBar animated hidden={false} style="light" translucent />
        ) : null}

        {/* Unmountable GRAVITY hardware sensor bridge — truly unregisters when suspended/backgrounded */}
        {sensorActive ? (
          <GyroSensorBridge sensorTiltX={sensorTiltX} sensorTiltY={sensorTiltY} />
        ) : null}

        {/* Subtle ambient plinth radial spotlight */}
        <LinearGradient
          colors={['#171920', '#0D0E12', '#08090B']}
          locations={[0, 0.54, 1]}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />

        {/* Minimal top bar: close + material switcher */}
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <Pressable
            accessibilityLabel="退出实体把玩"
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [styles.topCircleBtn, pressed && styles.pressed]}
          >
            <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={19} />
          </Pressable>

          <View style={styles.materialSwitch}>
            {([
              { id: 'acrylic', label: '亚克力砖' },
              { id: 'specimen', label: '烫金标本' },
            ] as const).map((tab) => {
              const selected = material === tab.id;
              return (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  key={tab.id}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setFlipped(false);
                    setMaterial(tab.id);
                  }}
                  style={[styles.materialTab, selected && styles.materialTabActive]}
                >
                  <Text style={[styles.materialTabText, selected && styles.materialTabTextActive]}>
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {onOpenViewer && activeImage ? (
            <Pressable
              accessibilityLabel="查看原图"
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                onOpenViewer(activeImage);
              }}
              style={({ pressed }) => [styles.topCircleBtn, pressed && styles.pressed]}
            >
              <Ionicons color={colors.gallery.darkroomInk} name="expand-outline" size={17} />
            </Pressable>
          ) : (
            <View style={styles.topCirclePlaceholder} />
          )}
        </View>

        {/* Center interactive 2.5D stage */}
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.stageCenter}
        >
          {activeImage ? (
            <GestureDetector gesture={stageGesture}>
              <View style={[styles.cardStageWrap, { width: frame.cardWidth, height: frame.cardHeight }]}>
                {/* Soft dynamic plinth shadow */}
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.plinthShadow,
                    {
                      borderRadius: frame.borderRadius,
                      width: frame.cardWidth,
                      height: frame.cardHeight,
                    },
                    shadowAnimStyle,
                  ]}
                />

                {/* FRONT FACE */}
                <Animated.View
                  pointerEvents={flipped ? 'none' : 'auto'}
                  style={[
                    styles.faceContainer,
                    { width: frame.cardWidth, height: frame.cardHeight },
                    front3DStyle,
                  ]}
                >
                  {material === 'acrylic' ? (
                    <>
                      {/* 4 micro-stepped rounded bevel slices for real acrylic crystal thickness */}
                      {[slice4Style, slice3Style, slice2Style, slice1Style].map((sStyle, idx) => (
                        <Animated.View
                          key={`slice-${idx}`}
                          pointerEvents="none"
                          style={[
                            styles.acrylicSlice,
                            {
                              backgroundColor: tintSpec.sliceBg,
                              borderColor: tintSpec.sliceBorder,
                              borderRadius: frame.borderRadius,
                              width: frame.cardWidth,
                              height: frame.cardHeight,
                              opacity: 0.34 + idx * 0.14,
                            },
                            sStyle,
                          ]}
                        />
                      ))}

                      {/* Front acrylic shell */}
                      <View
                        style={[
                          styles.acrylicShell,
                          {
                            backgroundColor: tintSpec.shellBg,
                            borderColor: tintSpec.outerBorder,
                            borderRadius: frame.borderRadius,
                            width: frame.cardWidth,
                            height: frame.cardHeight,
                          },
                        ]}
                      >
                        {/* Inner beveled optical refraction rim */}
                        <View
                          pointerEvents="none"
                          style={[
                            styles.acrylicInnerRim,
                            {
                              borderColor: tintSpec.innerRim,
                              borderRadius: Math.max(4, frame.borderRadius - 3),
                            },
                          ]}
                        />

                        {/* Suspended artwork inside crystal */}
                        <Animated.View
                          style={[
                            styles.acrylicArtFrame,
                            {
                              borderRadius: frame.artBorderRadius,
                              height: frame.artHeight,
                              left: frame.artLeft,
                              top: frame.artTop,
                              width: frame.artWidth,
                            },
                            artParallaxStyle,
                          ]}
                        >
                          <SecureImage
                            contentFit="contain"
                            space={space}
                            style={StyleSheet.absoluteFill}
                            transition={0}
                            uri={imageUri}
                          />
                        </Animated.View>

                        {/* Dynamic specular glass reflection band */}
                        <Animated.View pointerEvents="none" style={[styles.glintLayer, glassGlintStyle]}>
                          <LinearGradient
                            colors={[
                              'rgba(255,255,255,0)',
                              'rgba(255,255,255,0.06)',
                              tintSpec.glintTint,
                              'rgba(255,255,255,0.08)',
                              'rgba(255,255,255,0)',
                            ]}
                            end={{ x: 1, y: 0.5 }}
                            locations={[0, 0.34, 0.5, 0.66, 1]}
                            start={{ x: 0, y: 0.5 }}
                            style={styles.glintGradient}
                          />
                        </Animated.View>
                      </View>
                    </>
                  ) : (
                    /* SPECIMEN FOIL CARD */
                    <View
                      style={[
                        styles.specimenShell,
                        {
                          backgroundColor: baseSpec.bg,
                          borderColor: baseSpec.bevelLight,
                          borderRadius: frame.borderRadius,
                          width: frame.cardWidth,
                          height: frame.cardHeight,
                        },
                      ]}
                    >
                      {/* Recessed window mat + parallax artwork */}
                      <View
                        style={[
                          styles.specimenWindow,
                          {
                            borderBottomColor: baseSpec.bevelLight,
                            borderLeftColor: baseSpec.bevelDark,
                            borderRadius: frame.artBorderRadius,
                            borderRightColor: baseSpec.bevelLight,
                            borderTopColor: baseSpec.bevelDark,
                            height: frame.artHeight,
                            left: frame.artLeft,
                            top: frame.artTop,
                            width: frame.artWidth,
                          },
                        ]}
                      >
                        <Animated.View style={[StyleSheet.absoluteFill, artParallaxStyle]}>
                          <SecureImage
                            contentFit="contain"
                            space={space}
                            style={StyleSheet.absoluteFill}
                            transition={0}
                            uri={imageUri}
                          />
                        </Animated.View>
                      </View>

                      {/* Metallic foil vector frame + stamped caption */}
                      <View
                        pointerEvents="none"
                        style={[
                          styles.specimenFoilFooter,
                          {
                            left: frame.artLeft,
                            top: frame.artTop + frame.artHeight + 10,
                            width: frame.artWidth,
                          },
                        ]}
                      >
                        <Svg height={46} width={frame.artWidth}>
                          <Defs>
                            <SvgLinearGradient id="foilGrad" x1="0" x2="1" y1="0" y2="1">
                              <Stop offset="0" stopColor={foilSpec.deepHex} />
                              <Stop offset="0.48" stopColor={foilSpec.highlightHex} />
                              <Stop offset="1" stopColor={foilSpec.baseHex} />
                            </SvgLinearGradient>
                          </Defs>
                          <Rect fill="url(#foilGrad)" height={0.8} opacity={0.82} width={frame.artWidth} x={0} y={0} />
                          <SvgText
                            fill="url(#foilGrad)"
                            fontFamily={typography.family.mono}
                            fontSize={9.5}
                            letterSpacing={1.4}
                            x={0}
                            y={18}
                          >
                            {`${plateCode}  ·  ${aspectLabel}`}
                          </SvgText>
                          <SvgText
                            fill="url(#foilGrad)"
                            fontFamily={typography.family.sansMedium}
                            fontSize={12}
                            letterSpacing={0.6}
                            x={0}
                            y={36}
                          >
                            {specimenTitle.slice(0, 22)}
                          </SvgText>
                        </Svg>

                        {/* Focused metallic sweep strictly over footer foil region */}
                        <Animated.View pointerEvents="none" style={[styles.foilSweepClip, foilSweepStyle]}>
                          <LinearGradient
                            colors={[
                              'rgba(255,255,255,0)',
                              'rgba(255,248,225,0.44)',
                              'rgba(255,255,255,0)',
                            ]}
                            end={{ x: 1, y: 0.5 }}
                            start={{ x: 0, y: 0.5 }}
                            style={StyleSheet.absoluteFill}
                          />
                        </Animated.View>
                      </View>
                    </View>
                  )}
                </Animated.View>

                {/* BACK FACE (Curated Note) */}
                <Animated.View
                  pointerEvents={flipped ? 'auto' : 'none'}
                  style={[
                    styles.faceContainer,
                    styles.backFaceCard,
                    {
                      borderRadius: frame.borderRadius,
                      height: frame.cardHeight,
                      width: frame.cardWidth,
                    },
                    back3DStyle,
                  ]}
                >
                  <View style={styles.backHeaderRow}>
                    <Text style={styles.backMonoCode}>{`${plateCode} · 策展手记`}</Text>
                    <Pressable
                      accessibilityLabel="翻回正面"
                      accessibilityRole="button"
                      hitSlop={10}
                      onPress={toggleFlip}
                      style={({ pressed }) => [styles.backFlipBtn, pressed && styles.pressed]}
                    >
                      <Ionicons color="#EAE6DD" name="repeat-outline" size={16} />
                    </Pressable>
                  </View>

                  <TextInput
                    defaultValue={currentNote}
                    key={`tactile-note-${activeImage.id}`}
                    multiline
                    onChangeText={(text) => {
                      noteDraftRef.current = text;
                    }}
                    placeholder="写下此刻收藏的心情或灵感备注..."
                    placeholderTextColor="rgba(234,230,221,0.34)"
                    style={styles.backNoteInput}
                    textAlignVertical="top"
                  />

                  <View style={styles.backFooterRow}>
                    <Text style={styles.backMetaText}>{`${aspectLabel} · 双击可翻转`}</Text>
                    <Pressable
                      accessibilityLabel="保存策展手记"
                      accessibilityRole="button"
                      disabled={savingNote}
                      onPress={() => void handleSaveNote()}
                      style={({ pressed }) => [styles.backSaveBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.backSaveText}>{savingNote ? '保存中' : '保存'}</Text>
                    </Pressable>
                  </View>
                </Animated.View>
              </View>
            </GestureDetector>
          ) : (
            <Text style={styles.emptyText}>暂无可把玩的静态作品</Text>
          )}
        </KeyboardAvoidingView>

        {/* Bottom tactile controls: finish swatches + stepping + flip */}
        <View
          style={[
            styles.bottomDock,
            { paddingBottom: Math.max(insets.bottom + 14, 22) },
          ]}
        >
          {/* Sub-finish selectors */}
          <View style={styles.swatchRow}>
            {material === 'acrylic' ? (
              (['crystal', 'smoked', 'frosted'] as const).map((tid) => {
                const spec = ACRYLIC_TINTS[tid];
                const selected = acrylicTint === tid;
                return (
                  <Pressable
                    accessibilityLabel={spec.label}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    key={tid}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setAcrylicTint(tid);
                    }}
                    style={[styles.finishPill, selected && styles.finishPillActive]}
                  >
                    <View style={[styles.finishDot, { backgroundColor: spec.dotColor }]} />
                    <Text style={[styles.finishLabel, selected && styles.finishLabelActive]}>
                      {spec.label}
                    </Text>
                  </Pressable>
                );
              })
            ) : (
              <>
                {(['warm-cotton', 'obsidian'] as const).map((bid) => {
                  const spec = SPECIMEN_BASES[bid];
                  const selected = specimenBase === bid;
                  return (
                    <Pressable
                      accessibilityLabel={spec.label}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      key={bid}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setSpecimenBase(bid);
                      }}
                      style={[styles.finishPill, selected && styles.finishPillActive]}
                    >
                      <View style={[styles.finishDot, { backgroundColor: spec.dot }]} />
                      <Text style={[styles.finishLabel, selected && styles.finishLabelActive]}>
                        {spec.label}
                      </Text>
                    </Pressable>
                  );
                })}
                {(['champagne-gold', 'holographic-silver'] as const).map((fid) => {
                  const spec = SPECIMEN_FOILS[fid];
                  const selected = specimenFoil === fid;
                  return (
                    <Pressable
                      accessibilityLabel={spec.label}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      key={fid}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        setSpecimenFoil(fid);
                      }}
                      style={[styles.finishPill, selected && styles.finishPillActive]}
                    >
                      <View style={[styles.finishDot, { backgroundColor: spec.dot }]} />
                      <Text style={[styles.finishLabel, selected && styles.finishLabelActive]}>
                        {spec.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </>
            )}
          </View>

          {/* Compact transport + flip row */}
          <View style={styles.actionRow}>
            {staticImages.length > 1 ? (
              <View style={styles.stepperGroup}>
                <Pressable
                  accessibilityLabel="上一幅"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => handleStep(-1)}
                  style={({ pressed }) => [styles.dockCircleBtn, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.gallery.darkroomInk} name="chevron-back" size={16} />
                </Pressable>
                <Text style={styles.stepperText}>
                  {`${String(activeIndex + 1).padStart(2, '0')} / ${String(staticImages.length).padStart(2, '0')}`}
                </Text>
                <Pressable
                  accessibilityLabel="下一幅"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => handleStep(1)}
                  style={({ pressed }) => [styles.dockCircleBtn, pressed && styles.pressed]}
                >
                  <Ionicons color={colors.gallery.darkroomInk} name="chevron-forward" size={16} />
                </Pressable>
              </View>
            ) : (
              <Text style={styles.hintText}>倾斜或轻拖端详 · 双击翻面</Text>
            )}

            <Pressable
              accessibilityLabel={flipped ? '翻回正面' : '翻至背面手记'}
              accessibilityRole="button"
              onPress={toggleFlip}
              style={({ pressed }) => [
                styles.flipPill,
                flipped && styles.flipPillActive,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={flipped ? '#141518' : colors.gallery.darkroomInk}
                name="repeat-outline"
                size={14}
              />
              <Text style={[styles.flipPillText, flipped && styles.flipPillTextActive]}>
                {flipped ? '正面' : '手记'}
              </Text>
            </Pressable>
          </View>
        </View>

        <PersonalStealthCurtain space={space} />
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  root: {
    backgroundColor: '#0B0C0F',
    flex: 1,
  },
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[2],
    zIndex: 10,
  },
  topCircleBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  topCirclePlaceholder: {
    height: 36,
    width: 36,
  },
  materialSwitch: {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    padding: 3,
  },
  materialTab: {
    borderRadius: 15,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  materialTabActive: {
    backgroundColor: 'rgba(244, 244, 242, 0.92)',
  },
  materialTabText: {
    ...typography.createControlLabelStyle(12.5),
    color: 'rgba(244, 244, 242, 0.68)',
    fontFamily: typography.family.sansMedium,
  },
  materialTabTextActive: {
    color: '#121316',
  },
  stageCenter: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  cardStageWrap: {
    position: 'relative',
  },
  plinthShadow: {
    backgroundColor: 'rgba(0, 0, 0, 0.62)',
    position: 'absolute',
    left: 0,
    top: 0,
  },
  faceContainer: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  acrylicSlice: {
    borderWidth: 1,
    position: 'absolute',
    left: 0,
    top: 0,
  },
  acrylicShell: {
    borderWidth: 1.25,
    overflow: 'hidden',
    position: 'relative',
  },
  acrylicInnerRim: {
    borderWidth: StyleSheet.hairlineWidth,
    bottom: 3,
    left: 3,
    position: 'absolute',
    right: 3,
    top: 3,
    zIndex: 3,
  },
  acrylicArtFrame: {
    backgroundColor: 'rgba(0, 0, 0, 0.14)',
    overflow: 'hidden',
    position: 'absolute',
    zIndex: 2,
  },
  glintLayer: {
    height: '180%',
    left: '-40%',
    position: 'absolute',
    top: '-40%',
    width: '180%',
    zIndex: 5,
  },
  glintGradient: {
    height: '100%',
    width: '48%',
    alignSelf: 'center',
  },
  specimenShell: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  specimenWindow: {
    borderWidth: 1,
    overflow: 'hidden',
    position: 'absolute',
  },
  specimenFoilFooter: {
    height: 46,
    overflow: 'hidden',
    position: 'absolute',
  },
  foilSweepClip: {
    height: 80,
    left: -30,
    position: 'absolute',
    top: -16,
    width: 78,
  },
  backFaceCard: {
    backgroundColor: '#191A1F',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'space-between',
    padding: 18,
  },
  backHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  backMonoCode: {
    color: 'rgba(234, 230, 221, 0.62)',
    fontFamily: typography.family.mono,
    fontSize: 11,
    letterSpacing: 1.2,
  },
  backFlipBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 14,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  backNoteInput: {
    color: '#F2EEE6',
    flex: 1,
    fontFamily: typography.family.sans,
    fontSize: 14,
    lineHeight: 22,
    padding: 0,
  },
  backFooterRow: {
    alignItems: 'center',
    borderTopColor: 'rgba(255, 255, 255, 0.09)',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 12,
  },
  backMetaText: {
    ...typography.createControlLabelStyle(11),
    color: 'rgba(234, 230, 221, 0.44)',
  },
  backSaveBtn: {
    backgroundColor: 'rgba(244, 240, 232, 0.92)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  backSaveText: {
    ...typography.createControlLabelStyle(12),
    color: '#15161A',
    fontFamily: typography.family.sansMedium,
  },
  bottomDock: {
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing[4],
    paddingTop: 6,
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  finishPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  finishPillActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderColor: 'rgba(255, 255, 255, 0.42)',
  },
  finishDot: {
    borderColor: 'rgba(255, 255, 255, 0.28)',
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    height: 10,
    width: 10,
  },
  finishLabel: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(244, 244, 242, 0.64)',
  },
  finishLabelActive: {
    color: '#FFFFFF',
  },
  actionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 14,
    justifyContent: 'center',
  },
  stepperGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  dockCircleBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  stepperText: {
    color: 'rgba(244, 244, 242, 0.72)',
    fontFamily: typography.family.mono,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    minWidth: 56,
    textAlign: 'center',
  },
  hintText: {
    ...typography.createControlLabelStyle(11.5),
    color: 'rgba(244, 244, 242, 0.42)',
  },
  flipPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    height: 34,
    paddingHorizontal: 13,
  },
  flipPillActive: {
    backgroundColor: 'rgba(244, 244, 242, 0.92)',
    borderColor: 'rgba(244, 244, 242, 0.92)',
  },
  flipPillText: {
    ...typography.createControlLabelStyle(12),
    color: colors.gallery.darkroomInk,
    fontFamily: typography.family.sansMedium,
  },
  flipPillTextActive: {
    color: '#141518',
  },
  emptyText: {
    ...typography.createControlLabelStyle(14),
    color: 'rgba(244, 244, 242, 0.56)',
  },
  pressed: {
    opacity: 0.68,
  },
});
