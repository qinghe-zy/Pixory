import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Line, Path } from 'react-native-svg';

import type { PixorySpace } from '../../database';
import { radius, spacing, typography } from '../../design/tokens';
import { useDeviceTiltLighting } from '../../hooks/useDeviceTiltLighting';
import type { JournalAchievementCategory } from '../../services/journalAchievementDefinitions';
import type { JournalAchievementProjection } from '../../services/journalAchievementService';
import { saveImageToSystemAlbum } from '../../services/mediaLibraryService';
import type { AppMilestones, ArchivalKeepsakeExtras } from '../../services/milestoneService';
import type { AboutEditorialPalette } from './AboutArchivalPaper';
import { formatArchivalDateDot } from './aboutJournalHelpers';
import { JournalHankoStamp } from './JournalHankoStamp';

type CaptureRefFn = (
  view: unknown,
  options?: { format?: 'png' | 'jpg'; quality?: number; result?: 'tmpfile' | 'data-uri' },
) => Promise<string>;

let viewShotProbeDone = false;
let cachedCaptureRef: CaptureRefFn | null = null;

function loadSafeCaptureRef(): CaptureRefFn | null {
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
    // Graceful fallback when native RNViewShot is absent
  }
  cachedCaptureRef = null;
  return null;
}

const ALL_CATEGORIES: JournalAchievementCategory[] = [
  'journey',
  'connection',
  'time',
  'world',
  'organize',
];

// >= 28dp horizontal margin keeps perforation tear safely clear of Android 10+ edge-swipe back (0-24dp)
const TICKET_SIDE_MARGIN = 30;
const TEAR_COMPLETE_THRESHOLD = 0.76;
const TEAR_HAPTIC_STEP = 0.11;

interface TearParticleSpec {
  id: number;
  originRatio: number;
  dx: number;
  dyPeak: number;
  dyEnd: number;
  rotDeg: number;
  w: number;
  h: number;
  tone: 'paper' | 'cinnabar' | 'gold';
}

const TEAR_PARTICLES: TearParticleSpec[] = [
  { id: 0, originRatio: 0.10, dx: -26, dyPeak: -22, dyEnd: 64, rotDeg: -140, w: 5.5, h: 3.2, tone: 'paper' },
  { id: 1, originRatio: 0.18, dx: -12, dyPeak: -30, dyEnd: 78, rotDeg: 110, w: 3.5, h: 3.5, tone: 'cinnabar' },
  { id: 2, originRatio: 0.27, dx: -8, dyPeak: -18, dyEnd: 56, rotDeg: -90, w: 6.5, h: 2.8, tone: 'gold' },
  { id: 3, originRatio: 0.36, dx: 6, dyPeak: -34, dyEnd: 88, rotDeg: 165, w: 5.0, h: 3.4, tone: 'paper' },
  { id: 4, originRatio: 0.45, dx: -16, dyPeak: -26, dyEnd: 72, rotDeg: -125, w: 4.0, h: 4.0, tone: 'cinnabar' },
  { id: 5, originRatio: 0.54, dx: 14, dyPeak: -38, dyEnd: 94, rotDeg: 190, w: 6.0, h: 3.0, tone: 'paper' },
  { id: 6, originRatio: 0.62, dx: 8, dyPeak: -24, dyEnd: 68, rotDeg: -150, w: 3.8, h: 3.8, tone: 'gold' },
  { id: 7, originRatio: 0.71, dx: 22, dyPeak: -32, dyEnd: 84, rotDeg: 135, w: 5.5, h: 3.0, tone: 'cinnabar' },
  { id: 8, originRatio: 0.79, dx: 18, dyPeak: -20, dyEnd: 62, rotDeg: -115, w: 6.2, h: 2.8, tone: 'paper' },
  { id: 9, originRatio: 0.87, dx: 30, dyPeak: -28, dyEnd: 76, rotDeg: 160, w: 4.2, h: 3.2, tone: 'gold' },
  { id: 10, originRatio: 0.93, dx: 26, dyPeak: -16, dyEnd: 58, rotDeg: -85, w: 4.6, h: 2.8, tone: 'cinnabar' },
  { id: 11, originRatio: 0.50, dx: 2, dyPeak: -42, dyEnd: 96, rotDeg: 210, w: 4.8, h: 2.6, tone: 'gold' },
];

const TearParticle = memo(function TearParticle({
  spec,
  burstSV,
  trackWidth,
  palette,
}: {
  spec: TearParticleSpec;
  burstSV: SharedValue<number>;
  trackWidth: number;
  palette: AboutEditorialPalette;
}) {
  const color =
    spec.tone === 'cinnabar'
      ? palette.cinnabar
      : spec.tone === 'gold'
        ? '#C8A872'
        : palette.isDark
          ? '#E9E4D8'
          : '#FFFDF8';

  const particleStyle = useAnimatedStyle(() => {
    const t = burstSV.value;
    if (t <= 0.001) {
      return { opacity: 0 };
    }
    const tx = spec.dx * t;
    // Parabolic lift then gentle paper float downward
    const ty =
      t < 0.34
        ? interpolate(t, [0, 0.34], [0, spec.dyPeak], Extrapolation.CLAMP)
        : interpolate(t, [0.34, 1], [spec.dyPeak, spec.dyEnd], Extrapolation.CLAMP);
    const opacity = interpolate(t, [0, 0.08, 0.7, 1], [0, 0.95, 0.75, 0], Extrapolation.CLAMP);
    const scale = interpolate(t, [0, 0.2, 1], [0.5, 1.08, 0.72], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [
        { translateX: tx },
        { translateY: ty },
        { rotateZ: `${spec.rotDeg * t}deg` },
        { scale },
      ],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.particle,
        {
          backgroundColor: color,
          height: spec.h,
          left: 12 + spec.originRatio * Math.max(120, trackWidth - 24),
          width: spec.w,
        },
        particleStyle,
      ]}
    />
  );
});

function formatCompactChars(count: number): string {
  if (count >= 10000) {
    return `${(count / 10000).toFixed(1)} 万字`;
  }
  return `${count.toLocaleString()} 字`;
}

function formatBytesShort(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function buildJaggedTearPath(width: number, height: number): string {
  const step = 10;
  let d = `M 0 0 L ${width} 0 L ${width} ${height * 0.45}`;
  for (let x = width; x >= 0; x -= step) {
    const peakY = ((Math.round(x / step) % 2) === 0 ? height : height * 0.35);
    d += ` L ${Math.max(0, x - step * 0.5)} ${peakY.toFixed(1)}`;
    if (x - step >= 0) {
      d += ` L ${x - step} ${(height * 0.45).toFixed(1)}`;
    }
  }
  d += ' Z';
  return d;
}

interface TicketBodyContentProps {
  space: PixorySpace;
  milestones: AppMilestones;
  extras: ArchivalKeepsakeExtras | null;
  unlockedCategories: Set<JournalAchievementCategory>;
  palette: AboutEditorialPalette;
  version: string;
  standaloneExport?: boolean;
}

/**
 * Pure static letterpress archival ticket body — shared verbatim between the interactive modal
 * and the clean mounted ViewShot export surface (zero specular glare, zero tear progress bar, zero black-corner alpha).
 */
const TicketBodyContent = memo(function TicketBodyContent({
  space,
  milestones,
  extras,
  unlockedCategories,
  palette,
  version,
  standaloneExport = false,
}: TicketBodyContentProps) {
  const serialNo = `NO.${String(milestones.daysTogether).padStart(3, '0')}`;
  const dateRange = `${formatArchivalDateDot(milestones.firstUseDate)} — ${formatArchivalDateDot(Date.now())}`;
  const spaceSeal = space === 'personal' ? 'PRIVATE FOLIO' : 'ARCHIVAL FOLIO';

  const highlightLines = useMemo(() => {
    const lines: Array<{ label: string; value: string }> = [];
    if (extras?.timeHighlight) {
      lines.push({
        label: extras.timeHighlight.kind === 'late-night' ? '最晚一次深夜长谈' : '最常相伴的时刻',
        value: extras.timeHighlight.timeLabel,
      });
    }
    if (extras && extras.totalMessageChars > 0) {
      lines.push({
        label: '累计落笔',
        value: formatCompactChars(extras.totalMessageChars),
      });
    }
    if (extras?.mostFrequentCompanion) {
      lines.push({
        label: extras.mostFrequentCompanion.kind === 'role' ? '最常重逢的角色' : '最丰盛的专属世界',
        value: extras.mostFrequentCompanion.name,
      });
    }
    return lines;
  }, [extras]);

  const metricsGrid = useMemo(
    () => [
      { label: '光影', value: String(milestones.totalImages) },
      { label: '交汇', value: String(milestones.totalAiMessages) },
      { label: '世界', value: String(milestones.totalIps) },
      { label: '记忆', value: String(milestones.totalMemories) },
      { label: '珍藏', value: String(milestones.totalFavoriteImages) },
      { label: '存量', value: formatBytesShort(milestones.totalStorageBytes) },
    ],
    [milestones],
  );

  return (
    <View
      style={[
        styles.ticketBody,
        standaloneExport && styles.ticketBodyStandalone,
        { backgroundColor: palette.paperTicketBg, borderColor: palette.hairlineStrong },
      ]}
    >
      {/* Top registration meta */}
      <View style={[styles.ticketTopBar, { borderBottomColor: palette.hairline }]}>
        <Text style={[styles.monoSerial, { color: palette.cinnabar }]}>{serialNo}</Text>
        <Text style={[styles.monoMeta, { color: palette.inkTertiary }]}>{spaceSeal}</Text>
      </View>

      {/* Hero day count & date range */}
      <View style={styles.ticketHero}>
        <View style={styles.ticketDaysRow}>
          <Text style={[styles.ticketDaysNumber, { color: palette.inkTitle }]}>
            {milestones.daysTogether}
          </Text>
          <Text style={[styles.ticketDaysUnit, { color: palette.inkTertiary }]}>天</Text>
        </View>
        <Text style={[styles.ticketDateRange, { color: palette.inkSecondary }]}>{dateRange}</Text>
      </View>

      {/* Real local highlights with fixed minimum reserve height to prevent async layout jump */}
      <View style={[styles.highlightsBox, { borderTopColor: palette.hairline, borderBottomColor: palette.hairline }]}>
        {highlightLines.length > 0 ? (
          highlightLines.map((item) => (
            <View key={item.label} style={styles.highlightRow}>
              <Text style={[styles.highlightLabel, { color: palette.inkTertiary }]}>{item.label}</Text>
              <Text numberOfLines={1} style={[styles.highlightValue, { color: palette.inkPrimary }]}>
                {item.value}
              </Text>
            </View>
          ))
        ) : (
          <View style={styles.highlightEmptyWrap}>
            <Text style={[styles.highlightEmptyText, { color: palette.inkTertiary }]}>
              纸页初启，时光正在落墨。
            </Text>
          </View>
        )}
      </View>

      {/* Compact 3x2 editorial tabular metrics */}
      <View style={styles.metricsMatrix}>
        {metricsGrid.map((cell) => (
          <View key={cell.label} style={styles.metricCell}>
            <Text style={[styles.metricValue, { color: palette.inkTitle }]}>{cell.value}</Text>
            <Text style={[styles.metricLabel, { color: palette.inkTertiary }]}>{cell.label}</Text>
          </View>
        ))}
      </View>

      {/* 5-chapter geometric archival emblem matrix */}
      <View style={[styles.sealRow, { borderTopColor: palette.hairline }]}>
        <View style={styles.sealGroup}>
          {ALL_CATEGORIES.map((category) => (
            <JournalHankoStamp
              achievementId={`keepsake-seal-${category}`}
              category={category}
              inkColor={palette.cinnabar}
              key={category}
              muted={false}
              paperColor={palette.paperTicketBg}
              size={22}
              stamped={unlockedCategories.has(category)}
              unreadStrokeColor={palette.hairlineStrong}
            />
          ))}
        </View>
        <Text style={[styles.colophonStamp, { color: palette.inkMuted }]}>
          PIXORY · v{version}
        </Text>
      </View>
    </View>
  );
});

interface ArchivalKeepsakeModalProps {
  visible: boolean;
  isFocused: boolean;
  space: PixorySpace;
  milestones: AppMilestones | null;
  journal: JournalAchievementProjection | null;
  extras: ArchivalKeepsakeExtras | null;
  palette: AboutEditorialPalette;
  version: string;
  onClose: () => void;
  onShowToast: (message: string) => void;
}

/**
 * Endpaper Personal Archival Keepsake Ticket:
 * - Theatrical 3D card landing + warm daylight intro sweep.
 * - Real physical paper separation while dragging: stub tilts left-down around right hinge,
 *   perforation splits open with jagged deckle edge, 12 warm paper/cinnabar/gold fiber flecks burst on detach.
 * - Native RNGH `Gesture.Race(Pan, Tap)` prevents Pressable touch stealing on Android; tapping plays
 *   the full choreographed 460ms auto-tear climax before saving.
 * - Dedicated in-modal toast banner ensures save status is ALWAYS visible above the Android Modal window.
 */
export const ArchivalKeepsakeModal = memo(function ArchivalKeepsakeModal({
  visible,
  isFocused,
  space,
  milestones,
  journal,
  extras,
  palette,
  version,
  onClose,
  onShowToast,
}: ArchivalKeepsakeModalProps) {
  const { width: screenWidth } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const ticketWidth = Math.min(352, Math.max(260, screenWidth - TICKET_SIDE_MARGIN * 2));
  const tearTrackWidth = Math.max(160, ticketWidth - 40);

  const exportRef = useRef<View | null>(null);
  const autoTearTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const modalToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isTorn, setIsTorn] = useState(false);
  const [isTearingOut, setIsTearingOut] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [modalToast, setModalToast] = useState<{ text: string; tone: 'success' | 'info' } | null>(null);

  // Choreography SharedValues
  const entrySV = useSharedValue(0);
  const haloSV = useSharedValue(0);
  const tearProgressSV = useSharedValue(0);
  const stubDropSV = useSharedValue(0);
  const burstSV = useSharedValue(0);
  const ticketLiftSV = useSharedValue(0);
  const flashSweepSV = useSharedValue(0);
  const archivedStampSV = useSharedValue(0);
  const gripBeckonSV = useSharedValue(0);
  const lastHapticStepSV = useSharedValue(0);

  const { tiltXSV, tiltYSV } = useDeviceTiltLighting({
    active: visible && isFocused,
    enabled: true,
  });

  const clearTimers = useCallback(() => {
    for (const timer of autoTearTimersRef.current) {
      clearTimeout(timer);
    }
    autoTearTimersRef.current = [];
    if (modalToastTimerRef.current !== null) {
      clearTimeout(modalToastTimerRef.current);
      modalToastTimerRef.current = null;
    }
  }, []);

  const showInModalToast = useCallback(
    (text: string, tone: 'success' | 'info' = 'success') => {
      if (modalToastTimerRef.current !== null) {
        clearTimeout(modalToastTimerRef.current);
      }
      setModalToast({ text, tone });
      modalToastTimerRef.current = setTimeout(() => {
        setModalToast(null);
        modalToastTimerRef.current = null;
      }, 2800);
      // Mirror to host toast only if modal closes shortly after
      onShowToast(text);
    },
    [onShowToast],
  );

  // Theatrical 3D card landing on open; clean state reset on close
  useEffect(() => {
    if (visible) {
      entrySV.value = reducedMotion ? 1 : 0;
      haloSV.value = reducedMotion ? 1 : 0;
      gripBeckonSV.value = 0;
      if (!reducedMotion) {
        haloSV.value = withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) });
        entrySV.value = withSpring(1, { damping: 16, stiffness: 185, mass: 0.94 });
        flashSweepSV.value = 0;
        flashSweepSV.value = withDelay(
          200,
          withTiming(1, { duration: 840, easing: Easing.out(Easing.cubic) }),
        );
        // Gentle horizontal beckon nudge on the tear grip once card settles (zero tutorial clutter)
        gripBeckonSV.value = withDelay(
          680,
          withSequence(
            withTiming(10, { duration: 220, easing: Easing.out(Easing.cubic) }),
            withSpring(0, { damping: 14, stiffness: 220 }),
          ),
        );
      }
    } else {
      clearTimers();
      setIsTorn(false);
      setIsTearingOut(false);
      setIsSaving(false);
      setModalToast(null);
      entrySV.value = 0;
      haloSV.value = 0;
      tearProgressSV.value = 0;
      stubDropSV.value = 0;
      burstSV.value = 0;
      ticketLiftSV.value = 0;
      flashSweepSV.value = 0;
      archivedStampSV.value = 0;
      gripBeckonSV.value = 0;
      lastHapticStepSV.value = 0;
    }
    return () => clearTimers();
  }, [
    archivedStampSV,
    burstSV,
    clearTimers,
    entrySV,
    flashSweepSV,
    gripBeckonSV,
    haloSV,
    lastHapticStepSV,
    reducedMotion,
    stubDropSV,
    tearProgressSV,
    ticketLiftSV,
    visible,
  ]);

  const unlockedCategories = useMemo(() => {
    const set = new Set<JournalAchievementCategory>();
    if (!journal) return set;
    for (const cat of journal.categories) {
      if (cat.achievements.length > 0) {
        set.add(cat.id);
      }
    }
    return set;
  }, [journal]);

  const saveTicketToAlbum = useCallback(async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const captureRef = loadSafeCaptureRef();
      if (!captureRef || !exportRef.current) {
        showInModalToast('当前版本暂不支持直接保存图片，请升级后使用', 'info');
        return;
      }

      // Wait one animation frame to ensure Android Fabric has committed the mounted capture node
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const uri = await captureRef(exportRef.current, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });

      // Track 1: Native Android MediaStore write (zero READ_MEDIA_IMAGES permission needed on Android 10+)
      try {
        await saveImageToSystemAlbum(uri, null, 'Pixory');
        showInModalToast('已将个人活字票根存入相册', 'success');
        return;
      } catch {
        // Track 2: Write-only Expo MediaLibrary permission fallback
      }

      try {
        const perm = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
        if (perm.granted) {
          await MediaLibrary.saveToLibraryAsync(uri);
          showInModalToast('已将个人活字票根存入相册', 'success');
          return;
        }
      } catch {
        // Track 3: System share sheet fallback
      }

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: '保存个人活字票根' });
        showInModalToast('已调起系统分享保存票根', 'success');
      } else {
        showInModalToast('未获得相册写入权限，无法保存', 'info');
      }
    } catch {
      showInModalToast('保存失败，请稍后重试', 'info');
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, showInModalToast]);

  const triggerTearTickHaptic = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
  }, []);

  const finishStubDetach = useCallback(() => {
    setIsTorn(true);
    setIsTearingOut(false);
  }, []);

  const playDetachClimax = useCallback(() => {
    setIsTearingOut(true);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    void saveTicketToAlbum();

    // 1. Main ticket celebratory micro-lift + light sweep + "已典藏" stamp slam
    if (!reducedMotion) {
      ticketLiftSV.value = withSequence(
        withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) }),
        withSpring(0, { damping: 14, stiffness: 200 }),
      );
      flashSweepSV.value = 0;
      flashSweepSV.value = withTiming(1, { duration: 780, easing: Easing.out(Easing.cubic) });
      burstSV.value = 0;
      burstSV.value = withTiming(1, { duration: 860, easing: Easing.out(Easing.cubic) });
      archivedStampSV.value = 0;
      archivedStampSV.value = withDelay(
        110,
        withSpring(1, { damping: 15, stiffness: 260, mass: 0.85 }),
      );
    } else {
      archivedStampSV.value = 1;
    }

    // 2. Stub floats down & rotates free before swapping to quiet post-save bar
    stubDropSV.value = withTiming(
      1,
      {
        duration: reducedMotion ? 80 : 540,
        easing: Easing.in(Easing.quad),
      },
      (finished) => {
        if (finished) {
          runOnJS(finishStubDetach)();
        }
      },
    );
  }, [
    archivedStampSV,
    burstSV,
    finishStubDetach,
    flashSweepSV,
    reducedMotion,
    saveTicketToAlbum,
    stubDropSV,
    ticketLiftSV,
  ]);

  // Tapping the stub runs a full choreographed 420ms tear-across + climax sequence!
  const triggerAutoTearSequence = useCallback(() => {
    if (isTorn || isTearingOut || isSaving) return;
    setIsTearingOut(true);

    if (reducedMotion) {
      tearProgressSV.value = 1;
      playDetachClimax();
      return;
    }

    tearProgressSV.value = withTiming(
      1,
      { duration: 420, easing: Easing.inOut(Easing.cubic) },
      (finished) => {
        if (finished) {
          runOnJS(playDetachClimax)();
        }
      },
    );

    // Choreographed paper-fiber ripping haptic pulses along the 420ms tear
    const pulseDelays = [30, 110, 190, 275, 355];
    for (const delay of pulseDelays) {
      autoTearTimersRef.current.push(
        setTimeout(() => {
          void Haptics.selectionAsync().catch(() => {});
        }, delay),
      );
    }
  }, [isSaving, isTearingOut, isTorn, playDetachClimax, reducedMotion, tearProgressSV]);

  const tearPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!isTorn && !isTearingOut && !isSaving)
        .activeOffsetX([4, 999])
        .failOffsetY([-24, 24])
        .onBegin(() => {
          lastHapticStepSV.value = 0;
        })
        .onUpdate((event) => {
          const progress = Math.max(0, Math.min(1, event.translationX / tearTrackWidth));
          tearProgressSV.value = progress;
          const step = Math.floor(progress / TEAR_HAPTIC_STEP);
          if (step > lastHapticStepSV.value) {
            lastHapticStepSV.value = step;
            runOnJS(triggerTearTickHaptic)();
          }
        })
        .onEnd(() => {
          if (tearProgressSV.value >= TEAR_COMPLETE_THRESHOLD) {
            tearProgressSV.value = withTiming(1, { duration: 110 });
            runOnJS(playDetachClimax)();
          } else {
            tearProgressSV.value = withSpring(0, { damping: 18, stiffness: 260 });
          }
        }),
    [isSaving, isTearingOut, isTorn, lastHapticStepSV, playDetachClimax, tearProgressSV, tearTrackWidth, triggerTearTickHaptic],
  );

  const tearTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .enabled(!isTorn && !isTearingOut && !isSaving)
        .maxDuration(260)
        .onEnd((_event, success) => {
          if (success) {
            runOnJS(triggerAutoTearSequence)();
          }
        }),
    [isSaving, isTearingOut, isTorn, triggerAutoTearSequence],
  );

  const combinedStubGesture = useMemo(
    () => Gesture.Race(tearPanGesture, tearTapGesture),
    [tearPanGesture, tearTapGesture],
  );

  // Card 3D ribbon-pull landing + live tilt + celebratory tear lift
  const cardTiltStyle = useAnimatedStyle(() => {
    const enterY = interpolate(entrySV.value, [0, 1], [-74, 0]);
    const enterScale = interpolate(entrySV.value, [0, 1], [0.87, 1]);
    const enterRotX = interpolate(entrySV.value, [0, 1], [22, 0]);
    const enterRotZ = interpolate(entrySV.value, [0, 1], [-3.4, 0]);
    const liftY = -ticketLiftSV.value * 9;
    const liftScale = 1 + ticketLiftSV.value * 0.024;

    if (reducedMotion) {
      return {
        opacity: entrySV.value,
        transform: [{ translateY: liftY }],
      };
    }

    const rotY = interpolate(tiltXSV.value, [-1, 1], [-2.6, 2.6]);
    const rotX = interpolate(tiltYSV.value, [-1, 1], [2.4, -2.4]) + enterRotX;
    return {
      opacity: interpolate(entrySV.value, [0, 0.3, 1], [0, 0.94, 1], Extrapolation.CLAMP),
      transform: [
        { perspective: 950 },
        { translateY: enterY + liftY },
        { scale: enterScale * liftScale },
        { rotateX: `${rotX}deg` },
        { rotateY: `${rotY}deg` },
        { rotateZ: `${enterRotZ}deg` },
      ],
    };
  });

  // Soft gallery-spotlight halo bloom behind the suspended ticket
  const haloStyle = useAnimatedStyle(() => ({
    opacity: interpolate(haloSV.value, [0, 1], [0, palette.isDark ? 0.16 : 0.26], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(haloSV.value, [0, 1], [0.78, 1.05]) }],
  }));

  // Live matte paper tilt catchlight
  const sheenStyle = useAnimatedStyle(() => {
    if (reducedMotion) return { opacity: 0.04 };
    const shiftX = interpolate(tiltXSV.value, [-1, 1], [-52, 52]);
    const opacity = interpolate(Math.abs(tiltXSV.value) + Math.abs(tiltYSV.value), [0, 1.4], [0.05, 0.14]);
    return {
      opacity,
      transform: [{ translateX: shiftX }],
    };
  });

  // Theatrical archival shutter gloss sweep across the ticket on open & tear
  const flashSweepStyle = useAnimatedStyle(() => {
    const t = flashSweepSV.value;
    if (t <= 0.001 || t >= 0.999) {
      return { opacity: 0 };
    }
    const tx = interpolate(t, [0, 1], [-ticketWidth * 1.1, ticketWidth * 1.3]);
    const opacity = interpolate(t, [0, 0.25, 0.75, 1], [0, 0.42, 0.32, 0], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateX: tx }, { rotateZ: '18deg' }],
    };
  });

  // "已典藏" physical cinnabar stamp slam on tear climax
  const archivedStampStyle = useAnimatedStyle(() => {
    const t = archivedStampSV.value;
    if (t <= 0.001) {
      return { opacity: 0 };
    }
    return {
      opacity: interpolate(t, [0, 0.4, 1], [0, 0.95, 0.88], Extrapolation.CLAMP),
      transform: [
        { rotateZ: '-11deg' },
        { scale: interpolate(t, [0, 0.65, 1], [1.65, 0.95, 1]) },
      ],
    };
  });

  const tearProgressFillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: tearProgressSV.value }],
  }));

  const tearHandleStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tearProgressSV.value * (tearTrackWidth - 22) + (tearProgressSV.value < 0.02 ? gripBeckonSV.value : 0) },
      { scale: interpolate(tearProgressSV.value, [0, 0.15, 0.9, 1], [1, 1.12, 1.08, 0.92], Extrapolation.CLAMP) },
    ],
  }));

  const stubHintFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(tearProgressSV.value, [0, 0.22], [1, 0], Extrapolation.CLAMP),
  }));

  // Real physical paper hinge separation: as you tear left->right, stub hinges down on left, then tumbles free!
  const stubPhysicsStyle = useAnimatedStyle(() => {
    const liveTiltDeg = -tearProgressSV.value * 8.5;
    const liveDropY = tearProgressSV.value * 11;
    const liveShiftX = tearProgressSV.value * 3;

    const detachY = stubDropSV.value * 165;
    const detachX = stubDropSV.value * 24;
    const detachRot = stubDropSV.value * 22;
    const opacity = interpolate(stubDropSV.value, [0, 0.55, 1], [1, 0.72, 0], Extrapolation.CLAMP);

    return {
      opacity,
      transform: [
        { translateX: liveShiftX + detachX },
        { translateY: liveDropY + detachY },
        { rotateZ: `${liveTiltDeg + detachRot}deg` },
      ],
    };
  });

  if (!visible || !milestones) {
    return null;
  }

  const scrimColor = palette.isDark ? 'rgba(8, 8, 10, 0.86)' : 'rgba(34, 30, 24, 0.48)';
  const notchRadius = 7;
  const perforationShapePath =
    `M 0 0 L ${ticketWidth} 0 L ${ticketWidth} 1 ` +
    `A ${notchRadius} ${notchRadius} 0 0 0 ${ticketWidth} 15 ` +
    `L ${ticketWidth} 16 L 0 16 L 0 15 ` +
    `A ${notchRadius} ${notchRadius} 0 0 0 0 1 Z`;
  const jaggedEdgePath = buildJaggedTearPath(ticketWidth, 7);

  return (
    <Modal
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <GestureHandlerRootView style={styles.modalRoot}>
        {/* Backdrop scrim */}
        <Animated.View
          entering={FadeIn.duration(220)}
          exiting={FadeOut.duration(180)}
          style={[StyleSheet.absoluteFill, { backgroundColor: scrimColor }]}
        >
          <Pressable accessibilityLabel="关闭封底票根" onPress={onClose} style={StyleSheet.absoluteFill} />
        </Animated.View>

        {/* Dedicated In-Modal Toast (always visible above native Android Modal Window!) */}
        {modalToast ? (
          <Animated.View
            entering={FadeIn.duration(200)}
            exiting={FadeOut.duration(220)}
            pointerEvents="none"
            style={[
              styles.inModalToast,
              {
                backgroundColor: palette.isDark ? '#242327' : '#1E1D1B',
                borderColor: palette.cinnabarMuted,
              },
            ]}
          >
            <Feather
              color={modalToast.tone === 'success' ? '#E48977' : '#D5D0C6'}
              name={modalToast.tone === 'success' ? 'check-circle' : 'info'}
              size={14}
            />
            <Text style={styles.inModalToastText}>{modalToast.text}</Text>
          </Animated.View>
        ) : null}

        {/* Clean mounted export surface (no glare, no tear bar, solid archival mat border) */}
        <View pointerEvents="none" style={styles.hiddenExportHost}>
          <View
            collapsable={false}
            ref={exportRef}
            style={[
              styles.exportMatFrame,
              { backgroundColor: palette.paperMountBg, width: ticketWidth + 28 },
            ]}
          >
            <TicketBodyContent
              extras={extras}
              milestones={milestones}
              palette={palette}
              space={space}
              standaloneExport
              unlockedCategories={unlockedCategories}
              version={version}
            />
          </View>
        </View>

        {/* Soft warm archival spotlight halo behind suspended keepsake ticket */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.galleryHalo,
            {
              backgroundColor: palette.isDark ? '#C8A872' : '#F4E5C8',
              height: ticketWidth * 1.15,
              width: ticketWidth * 1.15,
            },
            haloStyle,
          ]}
        />

        {/* Interactive ticket card */}
        <Animated.View style={[styles.ticketContainer, { width: ticketWidth }, cardTiltStyle]}>
          <View style={styles.ticketMainWrap}>
            <TicketBodyContent
              extras={extras}
              milestones={milestones}
              palette={palette}
              space={space}
              unlockedCategories={unlockedCategories}
              version={version}
            />

            {/* "已典藏" physical stamp landing on the ticket after tearing */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.archivedStampBadge,
                { borderColor: palette.cinnabar },
                archivedStampStyle,
              ]}
            >
              <Text style={[styles.archivedStampText, { color: palette.cinnabar }]}>已典藏</Text>
            </Animated.View>

            {/* Restrained matte coated-paper oblique daylight catchlight */}
            <Animated.View pointerEvents="none" style={[styles.sheenOverlay, sheenStyle]}>
              <LinearGradient
                colors={['transparent', 'rgba(255, 253, 246, 0.85)', 'transparent']}
                end={{ x: 1, y: 0.7 }}
                start={{ x: 0, y: 0.3 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>

            {/* Celebratory daylight shutter gloss sweep */}
            <Animated.View pointerEvents="none" style={[styles.flashSweepBand, flashSweepStyle]}>
              <LinearGradient
                colors={['transparent', 'rgba(255, 252, 242, 0.72)', 'transparent']}
                end={{ x: 1, y: 0.5 }}
                start={{ x: 0, y: 0.5 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          </View>

          {/* Perforation line OR torn jagged deckle bottom edge */}
          {!isTorn ? (
            <View style={styles.perforationBand}>
              <Svg height={16} style={StyleSheet.absoluteFill} width={ticketWidth}>
                <Path d={perforationShapePath} fill={palette.paperTicketBg} />
                <Path
                  d={`M 0 0 L 0 1 A ${notchRadius} ${notchRadius} 0 0 1 0 15 L 0 16`}
                  fill="none"
                  stroke={palette.hairlineStrong}
                  strokeWidth={0.75}
                />
                <Path
                  d={`M ${ticketWidth} 0 L ${ticketWidth} 1 A ${notchRadius} ${notchRadius} 0 0 0 ${ticketWidth} 15 L ${ticketWidth} 16`}
                  fill="none"
                  stroke={palette.hairlineStrong}
                  strokeWidth={0.75}
                />
                <Line
                  stroke={palette.hairlineStrong}
                  strokeDasharray="4 4"
                  strokeWidth={1}
                  x1={12}
                  x2={ticketWidth - 12}
                  y1={8}
                  y2={8}
                />
              </Svg>
              {/* Dynamic torn split indicator — exact inner width stops cleanly before right notch */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.tearProgressLine,
                  { backgroundColor: palette.cinnabar, width: Math.max(0, ticketWidth - 24) },
                  tearProgressFillStyle,
                ]}
              />
            </View>
          ) : (
            <View style={styles.jaggedEdgeWrap}>
              <Svg height={7} width={ticketWidth}>
                <Path d={jaggedEdgePath} fill={palette.paperTicketBg} />
              </Svg>
            </View>
          )}

          {/* Paper fiber & warm gold/cinnabar dust burst right along the tear seam */}
          <View pointerEvents="none" style={[styles.particleLayer, { width: ticketWidth }]}>
            {TEAR_PARTICLES.map((spec) => (
              <TearParticle
                burstSV={burstSV}
                key={spec.id}
                palette={palette}
                spec={spec}
                trackWidth={ticketWidth}
              />
            ))}
          </View>

          {/* Detachable stub OR quiet post-save confirmation action */}
          {!isTorn ? (
            <GestureDetector gesture={combinedStubGesture}>
              <Animated.View
                style={[
                  styles.stubBox,
                  {
                    backgroundColor: palette.paperTicketBg,
                    borderColor: palette.hairlineStrong,
                  },
                  stubPhysicsStyle,
                ]}
              >
                <View style={styles.stubInner}>
                  <View style={[styles.tearRail, { width: tearTrackWidth }]}>
                    {/* Inset cinnabar grip tab cleanly clear of Android edge swipe */}
                    <Animated.View
                      style={[styles.tearGrip, { backgroundColor: palette.cinnabar }, tearHandleStyle]}
                    >
                      <Feather color="#FAF7F0" name="chevrons-right" size={12} />
                    </Animated.View>
                    <Animated.Text style={[styles.stubHint, { color: palette.inkSecondary }, stubHintFadeStyle]}>
                      {isSaving ? '正在装裱存图…' : '向右划开撕票典藏，或轻点自动撕票'}
                    </Animated.Text>
                  </View>
                </View>
              </Animated.View>
            </GestureDetector>
          ) : (
            <Animated.View entering={FadeIn.duration(240)} style={styles.postTearRow}>
              <Pressable
                accessibilityLabel="再次保存书签图"
                disabled={isSaving}
                onPress={() => void saveTicketToAlbum()}
                style={({ pressed }) => [styles.postTearBtn, pressed && styles.pressed]}
              >
                <Feather color="#E48977" name="check" size={13} />
                <Text style={styles.postTearText}>
                  {isSaving ? '正在保存…' : '已存至相册 · 轻点再次保存'}
                </Text>
              </Pressable>
            </Animated.View>
          )}

          {/* Quiet text close action */}
          <Pressable
            accessibilityLabel="合上封底衬页"
            hitSlop={12}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <Text style={[styles.closeText, { color: palette.isDark ? palette.inkSecondary : '#FAF7F0' }]}>
              合上衬页
            </Text>
          </Pressable>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
});

const styles = StyleSheet.create({
  modalRoot: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  galleryHalo: {
    borderRadius: 999,
    position: 'absolute',
  },
  inModalToast: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    position: 'absolute',
    top: 62,
    zIndex: 40,
  },
  inModalToastText: {
    ...typography.textStyles.caption,
    color: '#FAF7F0',
    letterSpacing: 0.4,
  },
  hiddenExportHost: {
    // Non-zero micro-alpha keeps Android Fabric RenderNode alive for ViewShot while 100% invisible behind scrim
    opacity: 0.004,
    position: 'absolute',
    zIndex: -1,
  },
  exportMatFrame: {
    padding: 14,
  },
  ticketContainer: {
    alignItems: 'center',
  },
  ticketMainWrap: {
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  ticketBody: {
    borderTopLeftRadius: radius.sm,
    borderTopRightRadius: radius.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing[5],
    paddingTop: spacing[4],
    paddingBottom: spacing[4],
    width: '100%',
  },
  ticketBodyStandalone: {
    borderBottomLeftRadius: radius.sm,
    borderBottomRightRadius: radius.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  archivedStampBadge: {
    borderRadius: 3,
    borderWidth: 1.4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    position: 'absolute',
    right: spacing[5],
    top: 46,
    zIndex: 6,
  },
  archivedStampText: {
    ...typography.textStyles.micro,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.4,
  },
  sheenOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  flashSweepBand: {
    bottom: -40,
    left: 0,
    position: 'absolute',
    top: -40,
    width: 110,
  },
  ticketTopBar: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing[2],
  },
  monoSerial: {
    ...typography.textStyles.galleryMono,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.2,
  },
  monoMeta: {
    ...typography.textStyles.galleryMono,
    fontSize: 10,
    letterSpacing: 1.1,
  },
  ticketHero: {
    alignItems: 'baseline',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing[4],
  },
  ticketDaysRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
  },
  ticketDaysNumber: {
    fontFamily: typography.family.serif,
    fontSize: 44,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    lineHeight: 50,
  },
  ticketDaysUnit: {
    ...typography.textStyles.caption,
    marginLeft: spacing[1.5],
  },
  ticketDateRange: {
    ...typography.textStyles.galleryMono,
    fontSize: 10,
    letterSpacing: 0.6,
  },
  highlightsBox: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    justifyContent: 'center',
    minHeight: 74,
    paddingVertical: spacing[3],
  },
  highlightRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  highlightLabel: {
    ...typography.textStyles.caption,
    fontSize: 11,
  },
  highlightValue: {
    ...typography.textStyles.galleryMono,
    flexShrink: 1,
    fontSize: 11,
    textAlign: 'right',
  },
  highlightEmptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[2],
  },
  highlightEmptyText: {
    ...typography.textStyles.caption,
    letterSpacing: 0.4,
  },
  metricsMatrix: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingVertical: spacing[3],
    rowGap: spacing[3],
  },
  metricCell: {
    width: '33.333%',
  },
  metricValue: {
    ...typography.textStyles.galleryMono,
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 20,
  },
  metricLabel: {
    ...typography.textStyles.micro,
    fontSize: 10,
    marginTop: 2,
  },
  sealRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing[3],
  },
  sealGroup: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  colophonStamp: {
    ...typography.textStyles.galleryMono,
    fontSize: 9,
    letterSpacing: 0.8,
  },
  perforationBand: {
    height: 16,
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  jaggedEdgeWrap: {
    height: 7,
    width: '100%',
  },
  tearProgressLine: {
    height: 2,
    left: 12,
    opacity: 0.9,
    position: 'absolute',
    top: 7,
    transformOrigin: 'left center',
  },
  particleLayer: {
    height: 1,
    overflow: 'visible',
    position: 'relative',
    zIndex: 20,
  },
  particle: {
    borderRadius: 1,
    position: 'absolute',
    top: -4,
  },
  stubBox: {
    borderBottomLeftRadius: radius.sm,
    borderBottomRightRadius: radius.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    transformOrigin: 'right top',
    width: '100%',
  },
  stubInner: {
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: spacing[3],
  },
  tearRail: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 30,
    position: 'relative',
  },
  tearGrip: {
    alignItems: 'center',
    borderRadius: 11,
    height: 22,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    width: 22,
    zIndex: 2,
  },
  stubHint: {
    ...typography.textStyles.micro,
    flex: 1,
    fontSize: 11,
    letterSpacing: 0.3,
    paddingLeft: 30,
  },
  postTearRow: {
    marginTop: spacing[3],
  },
  postTearBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[1.5],
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  postTearText: {
    ...typography.textStyles.caption,
    color: '#FAF7F0',
    fontSize: 12,
    letterSpacing: 0.4,
  },
  closeBtn: {
    marginTop: spacing[4],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  closeText: {
    ...typography.textStyles.caption,
    letterSpacing: 1.5,
  },
  pressed: {
    opacity: 0.6,
  },
});
