import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { memo, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LazyMountedOverlay } from "../components/LazyMountedOverlay";
import { perfMarkPersonalMePainted, perfRecordRootTabRender } from "../utils/perfMetrics";
import { getAssetMutationVersion, getRecentViewedMutationVersion } from "../services/assetMutationEvents";
import { getAiAppearanceMutationVersion } from "../services/aiHomeMutationEvents";
import {
  Animated,
  Easing,
  Image,
  InteractionManager,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Reanimated, {
  cancelAnimation,
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
  withDelay,
  Easing as REasing,
} from "react-native-reanimated";

import { ContentCard } from "../components/ContentCard";
import { FloatingFooterContext } from "../components/AppScreen";
import {
  ARCHITECTURAL_HAIRLINE_WIDTH,
  ArchitecturalDivider,
  EditorialSectionHeader,
} from "../components/EditorialListChrome";
import { EditorialPressableRow } from "../components/EditorialPressableRow";
import { ScreenScaffold } from "../components/ScreenScaffold";
import { SoftMistPageBackdrop } from "../components/SoftMistPageBackdrop";
import {
  imageRepository,
  ipRepository,
  runWithDatabaseSpace,
  settingsRepository,
  type PixorySpace,
} from "../database";
import {
  colors,
  layout,
  radius,
  rhythm,
  shadows,
  spacing,
  typography,
} from "../design/tokens";
import { useScreenLoad } from "../hooks/useScreenLoad";
import { useUserSoftMistBackdrop } from "../hooks/useSoftMistBackdrop";
import { useToast } from "../components/AppToast";
import { copyProfileAvatarToAppStorage } from "../services/fileStorageService";
import {
  notifyProfileAvatarChanged,
  subscribeProfileAvatarChanged,
} from "../services/profileAvatarEvents";
import { formatPersonalLockCountdown } from "../services/personalSystemService";
import { formatFileSize } from "../utils/formatters";
import { UidService } from "../services/uidService";
import { ProfileRenameDialog } from "../components/ProfileRenameDialog";
import { OrbitalSpectralRing } from "../components/OrbitalSpectralRing";
import { MagneticLiquidContainer } from "../components/MagneticLiquidContainer";
import {
  useProfileInfoPreferences,
  useProfilePageStylePreference,
} from "../services/aiChatPreferences";
import { getLastKnownStorageTotalBytes } from "../services/storageUsageService";
import {
  getLatestStorageTotalBytes,
  subscribeLatestStorageTotalBytes,
} from "../services/storageUsageSnapshotCache";
import { checkAllAppUpdates, getAppVersion } from "../services/updateCheckService";
import { tuneCollectorSpectrumHex } from "../services/imagePaletteService";

// 16dp paddingLeft + 28dp icon width + 4dp marginRight = 48dp exact text left edge
const ME_ROW_DIVIDER_INSET_LEFT = 48;
const ME_ROW_DIVIDER_INSET_RIGHT = 16;

interface MeScreenProps {
  refreshToken: number;
  isActive?: boolean;
  space?: PixorySpace;
  personalSessionState: PersonalSessionState;
  personalLockedUntil?: string | null;
  footer?: ReactNode;
  onOpenFavorites: () => void;
  onOpenRecentViewed: () => void;
  onOpenTrash: () => void;
  onOpenBackup: () => void;
  onOpenStorageUsage: () => void;
  onOpenDuplicateReview: () => void;
  onOpenAbout: () => void;
  onOpenSettings: () => void;
  onRequestPersonalUnlock: () => void;
  onLockPersonalSpace: () => void;
  onOpenProfileInfo?: () => void;
  onOpenChatAppearance?: () => void;
  onCheckUpdates?: () => void;
}

type PersonalSessionState = "locked" | "unlocking" | "unlocked" | "locking";

interface MeStats {
  ipCount: number;
  activeAssetCount: number;
  recentViewedCount: number;
  favoriteImageCount: number;
  deletedImageCount: number;
  profileAvatarUri: string | null;
  profileNickname: string | null;
  uid: string | null;
  imageOriginalBytes: number;
  videoOriginalBytes: number;
}

// ENTRY_ITEMS removed for dashboard layout

function ProfileMemoryCore({ isActive }: { isActive: boolean }) {
  const rot1 = useSharedValue(0);
  const rot2 = useSharedValue(0);
  const rot3 = useSharedValue(0);
  const rot4 = useSharedValue(0);
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (!isActive) {
      cancelAnimation(rot1);
      cancelAnimation(rot2);
      cancelAnimation(rot3);
      cancelAnimation(rot4);
      cancelAnimation(pulse);
      rot1.value = 0;
      rot2.value = 0;
      rot3.value = 0;
      rot4.value = 0;
      pulse.value = 1;
      return;
    }
    rot1.value = withRepeat(
      withTiming(360, { duration: 8000, easing: REasing.linear }),
      -1,
      false,
    );
    rot2.value = withRepeat(
      withTiming(-360, { duration: 12000, easing: REasing.linear }),
      -1,
      false,
    );
    rot3.value = withRepeat(
      withTiming(360, { duration: 18000, easing: REasing.linear }),
      -1,
      false,
    );
    rot4.value = withRepeat(
      withTiming(-360, { duration: 30000, easing: REasing.linear }),
      -1,
      false,
    );
    pulse.value = withRepeat(
      withTiming(0.7, { duration: 3000, easing: REasing.inOut(REasing.ease) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(rot1);
      cancelAnimation(rot2);
      cancelAnimation(rot3);
      cancelAnimation(rot4);
      cancelAnimation(pulse);
    };
  }, [isActive, rot1, rot2, rot3, rot4, pulse]);

  const style1 = useAnimatedStyle(() => {
    const a = (rot1.value * Math.PI) / 180;
    const x = 11 * Math.cos(a);
    const y = 11 * Math.sin(a);
    return { transform: [{ translateX: x }, { translateY: y }] };
  });

  const style2 = useAnimatedStyle(() => {
    const a = (rot2.value * Math.PI) / 180;
    const x = 16 * Math.cos(a);
    const y = 16 * Math.sin(a) * 0.342; // cos(70)
    return { transform: [{ translateX: x }, { translateY: y }] };
  });

  const style3 = useAnimatedStyle(() => {
    const a = (rot3.value * Math.PI) / 180;
    const x = 21 * Math.cos(a);
    const y = 21 * Math.sin(a) * 0.422; // cos(65)
    return { transform: [{ translateX: x }, { translateY: y }] };
  });

  const style4 = useAnimatedStyle(() => {
    const a = (rot4.value * Math.PI) / 180;
    const x = 27 * Math.cos(a);
    const y = 27 * Math.sin(a) * 0.258; // cos(75)
    return { transform: [{ translateX: x }, { translateY: y }] };
  });

  const coreStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
    opacity: pulse.value,
  }));

  return (
    <View style={styles.coreContainer}>
      <Reanimated.View style={[styles.coreDot, coreStyle]} />

      {/* 静止的虚线轨道体系 - 还原原始正确的旋转顺序 (先 rotateZ 再 rotateX) */}
      <View style={styles.orbit1} />
      <View style={[styles.orbit2, { transform: [{ rotateX: "70deg" }] }]} />
      <View
        style={[
          styles.orbit3,
          { transform: [{ rotateZ: "60deg" }, { rotateX: "65deg" }] },
        ]}
      />
      <View
        style={[
          styles.orbit4,
          { transform: [{ rotateZ: "-45deg" }, { rotateX: "75deg" }] },
        ]}
      />

      {/* 运动的星球实体 (绝对居中，依靠 translateX/Y 实现运动) */}
      <Reanimated.View style={[styles.planet1, style1]} />

      <Reanimated.View style={[styles.planet2, style2]} />

      <View style={{ position: "absolute", transform: [{ rotateZ: "60deg" }] }}>
        <Reanimated.View style={[styles.planet3, style3]} />
      </View>

      <View
        style={{ position: "absolute", transform: [{ rotateZ: "-45deg" }] }}
      >
        <Reanimated.View style={[styles.planet4, style4]} />
      </View>
    </View>
  );
}

export const MeScreen = memo(function MeScreen({
  refreshToken,
  isActive = true,
  space = "normal",
  personalSessionState,
  personalLockedUntil,
  footer,
  onOpenFavorites,
  onOpenRecentViewed,
  onOpenTrash,
  onOpenBackup,
  onOpenStorageUsage,
  onOpenDuplicateReview,
  onOpenAbout,
  onOpenSettings,
  onRequestPersonalUnlock,
  onLockPersonalSpace,
  onOpenProfileInfo,
  onOpenChatAppearance,
  onCheckUpdates,
}: MeScreenProps) {
  perfRecordRootTabRender('me');
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const floatingFooterHeight = useContext(FloatingFooterContext);
  const version = getAppVersion();
  const [profileStyleMode] = useProfilePageStylePreference(space);
  const { avatarRadius: profileAvatarRadius, avatarFrameEnabled: profileAvatarFrameEnabled } =
    useProfileInfoPreferences(space);
  const [avatarOverrideUri, setAvatarOverrideUri] = useState<string | null>(
    null,
  );
  const isSelfAvatarNotifyRef = useRef(false);
  const [isRenameDialogVisible, setIsRenameDialogVisible] = useState(false);
  const [storageTotalBytes, setStorageTotalBytes] = useState<number | null>(
    () => getLatestStorageTotalBytes(space) ?? null,
  );
  // Strictly space-isolated collector spectrum strip (zero module cache; cleared synchronously on space switch)
  const spectrumRequestIdRef = useRef(0);
  const [spaceSpectrum, setSpaceSpectrum] = useState<{
    space: PixorySpace;
    hexes: string[];
  }>({ space, hexes: [] });
  const isPersonalMode = space === "personal";

  useEffect(() => {
    setSpaceSpectrum({ space, hexes: [] });
    const requestId = ++spectrumRequestIdRef.current;
    let cancelled = false;

    const interaction = InteractionManager.runAfterInteractions(() => {
      if (cancelled || spectrumRequestIdRef.current !== requestId) {
        return;
      }
      void runWithDatabaseSpace(space, (db) => ipRepository.findSpaceSpectrumHexes(db, 5))
        .then((rawHexes) => {
          if (cancelled || spectrumRequestIdRef.current !== requestId) {
            return;
          }
          const tuned = rawHexes
            .map((hex) => tuneCollectorSpectrumHex(hex))
            .filter((hex): hex is string => Boolean(hex));
          setSpaceSpectrum({ space, hexes: tuned });
        })
        .catch(() => {
          if (!cancelled && spectrumRequestIdRef.current === requestId) {
            setSpaceSpectrum({ space, hexes: [] });
          }
        });
    });

    return () => {
      cancelled = true;
      interaction.cancel();
    };
  }, [refreshToken, space]);

  const collectorSpectrumHexes = spaceSpectrum.space === space ? spaceSpectrum.hexes : [];

  useEffect(() => {
    const inMemoryTotal = getLatestStorageTotalBytes(space);
    setStorageTotalBytes(inMemoryTotal ?? null);

    const unsubscribe = subscribeLatestStorageTotalBytes(space, (nextTotal) => {
      setStorageTotalBytes(nextTotal);
    });

    let isMounted = true;
    if (inMemoryTotal === undefined) {
      void getLastKnownStorageTotalBytes(space).then((knownTotal) => {
        if (isMounted) {
          setStorageTotalBytes(knownTotal);
        }
      });
    }

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [space]);

  const [lockRemainingMs, setLockRemainingMs] = useState<number>(0);

  useEffect(() => {
    if (!personalLockedUntil) {
      setLockRemainingMs(0);
      return;
    }
    const targetMs = Date.parse(personalLockedUntil);
    if (!Number.isFinite(targetMs)) {
      setLockRemainingMs(0);
      return;
    }
    const updateRemaining = () => {
      const diff = Math.max(0, targetMs - Date.now());
      setLockRemainingMs(diff);
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [personalLockedUntil]);
  const isPersonalSwitchBusy =
    personalSessionState === "unlocking" || personalSessionState === "locking";
  const lockTransition = useRef(
    new Animated.Value(isPersonalMode ? 1 : 0),
  ).current;
  const lockPulse = useRef(new Animated.Value(1)).current;
  const { data, isLoading, errorMessage, reload } = useScreenLoad<MeStats>(
    async () => {
      return await runWithDatabaseSpace(space, async (db) => {
        const [
          ipCount,
          assetSummary,
          profileAvatarUri,
          profileNickname,
          uid,
        ] = await Promise.all([
          ipRepository.count(db),
          imageRepository.getMeScreenAssetSummary(db),
          settingsRepository.getProfileAvatarUri(db),
          settingsRepository.getProfileNickname(db),
          UidService.getUid(),
        ]);

        return {
          ipCount,
          activeAssetCount: assetSummary.activeAssetCount,
          recentViewedCount: assetSummary.recentViewedCount,
          favoriteImageCount: assetSummary.favoriteImageCount,
          deletedImageCount: assetSummary.deletedImageCount,
          profileAvatarUri,
          profileNickname,
          uid,
          imageOriginalBytes: assetSummary.imageOriginalBytes,
          videoOriginalBytes: assetSummary.videoOriginalBytes,
        };
      });
    },
    ['MeScreen', refreshToken, space],
    {
      keepPreviousData: true,
      scopeKey: space,
      cacheVersion:
        getAssetMutationVersion(space) +
        getRecentViewedMutationVersion(space) +
        getAiAppearanceMutationVersion(space),
      formatError: (error) => {
        const message = error instanceof Error ? error.message : "未知错误";
        return `读取个人页数据失败：${message}`;
      },
    },
  );

  useEffect(() => {
    if (space === "personal" && data) {
      perfMarkPersonalMePainted();
    }
  }, [data, space]);

  const handleCheckAllUpdates = useCallback(async () => {
    if (onCheckUpdates) {
      onCheckUpdates();
      return;
    }
    await checkAllAppUpdates(showToast);
  }, [onCheckUpdates, showToast]);

  function handleEntryPress(
    key:
      | "favorites"
      | "recent"
      | "trash"
      | "backup"
      | "duplicate-review"
      | "storage-usage"
      | "about"
      | "settings"
      | "check-updates",
  ) {
    if (key === "favorites") {
      onOpenFavorites();
      return;
    }

    if (key === "recent") {
      onOpenRecentViewed();
      return;
    }

    if (key === "trash") {
      onOpenTrash();
      return;
    }

    if (key === "backup") {
      onOpenBackup();
      return;
    }

    if (key === "duplicate-review") {
      onOpenDuplicateReview();
      return;
    }

    if (key === "storage-usage") {
      onOpenStorageUsage();
      return;
    }

    if (key === "about") {
      onOpenAbout();
      return;
    }
    if (key === "settings") {
      onOpenSettings();
      return;
    }
    if (key === "check-updates") {
      void handleCheckAllUpdates();
      return;
    }
  }

  function handlePersonalToggle() {
    if (isPersonalSwitchBusy) {
      return;
    }

    if (space === "personal") {
      onLockPersonalSpace();
      return;
    }

    onRequestPersonalUnlock();
  }

  async function handleAvatarPress() {
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showToast("Pixory 需要访问相册来选择本地头像");
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        allowsMultipleSelection: false,
        mediaTypes: ["images"],
        quality: 1,
      });

      if (result.canceled || result.assets.length === 0) {
        return;
      }

      const sourceUri = result.assets[0]?.uri;
      if (!sourceUri) {
        throw new Error("没有读取到所选图片。");
      }

      const avatarUri = await copyProfileAvatarToAppStorage(sourceUri);
      await runWithDatabaseSpace(space, (db) =>
        settingsRepository.setProfileAvatarUri(db, avatarUri),
      );
      setAvatarOverrideUri(avatarUri);
      isSelfAvatarNotifyRef.current = true;
      try {
        notifyProfileAvatarChanged(space);
      } finally {
        isSelfAvatarNotifyRef.current = false;
      }
      reload();
    } catch (error) {
      const message = error instanceof Error ? error.message : "未知错误";
      showToast(`更换头像失败：${message}`);
    }
  }

  const imageBytes = data?.imageOriginalBytes ?? 0;
  const videoBytes = data?.videoOriginalBytes ?? 0;
  const avatarUri = avatarOverrideUri ?? data?.profileAvatarUri ?? null;
  const { coverUri: backdropCoverUri, theme: backdropTheme } = useUserSoftMistBackdrop(space, {
    overrideUri: avatarUri,
    refreshToken,
  });

  useEffect(() => {
    setAvatarOverrideUri(null);
    return subscribeProfileAvatarChanged(space, () => {
      if (isSelfAvatarNotifyRef.current) {
        return;
      }
      setAvatarOverrideUri(null);
      reload();
    });
  }, [reload, space]);
  const lockOpenOpacity = lockTransition.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0],
  });
  const lockClosedOpacity = lockTransition;
  const lockRotate = lockTransition.interpolate({
    inputRange: [0, 1],
    outputRange: ["-12deg", "0deg"],
  });

  useEffect(() => {
    Animated.parallel([
      Animated.timing(lockTransition, {
        duration: 220,
        easing: Easing.out(Easing.cubic),
        toValue: isPersonalMode ? 1 : 0,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.timing(lockPulse, {
          duration: 90,
          easing: Easing.out(Easing.cubic),
          toValue: 0.9,
          useNativeDriver: true,
        }),
        Animated.spring(lockPulse, {
          friction: 5,
          tension: 140,
          toValue: 1,
          useNativeDriver: true,
        }),
      ]),
    ]).start();
  }, [isPersonalMode, lockPulse, lockTransition]);

  const scrollBottomPadding =
    (floatingFooterHeight > 0 ? floatingFooterHeight : insets.bottom) + layout.pageBottomOffset + spacing[4];
  const topFadeEndColor =
    backdropTheme.roleRailFadeColor.startsWith('#') && backdropTheme.roleRailFadeColor.length === 7
      ? `${backdropTheme.roleRailFadeColor}00`
      : 'rgba(247, 248, 250, 0)';

  return (
    <View style={styles.screenRoot}>
      <SoftMistPageBackdrop
        coverUri={backdropCoverUri}
        space={space}
        theme={backdropTheme}
      />
      <ScreenScaffold
        backgroundColor="transparent"
        contentContainerStyle={styles.meScaffoldContent}
        errorMessage={errorMessage}
        footer={footer}
        scrollable={false}
        showHeader={false}
      >
      {profileStyleMode === 'minimalist' ? (
        <View style={styles.fixedPageColumn}>
          {/* 顶部固定藏家身份卡（暖棉纸质感 + 0.5dp 细框 + 2dp 空间隔离 OKLab 色谱细条） */}
          <View style={styles.pinnedProfileHeader}>
            <EditorialPressableRow
              accessibilityLabel="个人信息"
              backgroundColor={colors.list.paperCard}
              containerStyle={styles.collectorCardOuter}
              highlightBorderRadius={16}
              onPress={() => {
                if (onOpenProfileInfo) {
                  onOpenProfileInfo();
                } else {
                  setIsRenameDialogVisible(true);
                }
              }}
              pressedBackgroundColor={backdropTheme.rowPressedBg}
              style={styles.collectorCardShell}
            >
              <View style={styles.minimalistProfileRow}>
                <View style={styles.minimalistAvatarWrap}>
                  <View
                    style={[
                      styles.minimalistAvatar,
                      { borderRadius: profileAvatarRadius },
                    ]}
                  >
                    {avatarUri ? (
                      <Image
                        resizeMode="cover"
                        source={{ uri: avatarUri }}
                        style={[
                          styles.minimalistAvatarImage,
                          { borderRadius: profileAvatarRadius },
                        ]}
                      />
                    ) : (
                      <Ionicons
                        color={colors.list.inkPrimary}
                        name="person-outline"
                        size={24}
                      />
                    )}
                    <View
                      pointerEvents="none"
                      style={[
                        styles.minimalistAvatarInnerBorder,
                        { borderRadius: profileAvatarRadius },
                      ]}
                    />
                  </View>
                  {profileAvatarFrameEnabled ? (
                    <OrbitalSpectralRing
                      avatarSize={52}
                      isActive={false}
                      padding={2}
                    />
                  ) : null}
                </View>

                <View style={styles.minimalistProfileInfo}>
                  <Text numberOfLines={1} style={styles.minimalistNickname}>
                    {data?.profileNickname || "本地空间"}
                  </Text>
                  {data?.uid ? (
                    <Text numberOfLines={1} style={styles.minimalistUid}>
                      UID: {data.uid}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.minimalistProfileRight}>
                  <Ionicons color="rgba(24, 24, 27, 0.28)" name="chevron-forward" size={17} />
                </View>
              </View>
              {collectorSpectrumHexes.length > 0 ? (
                <View pointerEvents="none" style={styles.collectorSpectrumStrip}>
                  {collectorSpectrumHexes.map((hex, idx) => (
                    <View
                      key={`${space}-spec-${idx}-${hex}`}
                      style={[styles.collectorSpectrumSegment, { backgroundColor: hex }]}
                    />
                  ))}
                </View>
              ) : null}
            </EditorialPressableRow>
          </View>

          <View style={styles.scrollStage}>
            <ScrollView
              contentContainerStyle={[
                styles.minimalistScrollContent,
                styles.minimalistContainer,
                { paddingBottom: scrollBottomPadding },
              ]}
              directionalLockEnabled
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.flexScroll}
            >

          {/* 空间与隐私（整卡一体微按压：专属沉稳暗房锚点，与解锁后烟熏底栏前后呼应） */}
          <EditorialSectionHeader
            eyebrowColor={backdropTheme.eyebrowColor}
            first
            hairlineColor={backdropTheme.hairlineColor}
            showBottomHairline={false}
            title="空间与隐私"
          />
          <EditorialPressableRow
            accessibilityLabel={isPersonalMode ? "隐私空间，已解锁，轻触返回普通空间" : "隐私空间，轻触解锁进入"}
            accessibilityState={{ busy: isPersonalSwitchBusy, selected: isPersonalMode }}
            backgroundColor={isPersonalMode ? colors.list.darkroomCard : 'rgba(24, 24, 27, 0.045)'}
            containerStyle={styles.privacyAnchorOuter}
            disabled={isPersonalSwitchBusy}
            highlightBorderRadius={14}
            onPress={() => {
              // Haptic strictly on confirmed press (never onPressIn) to prevent scroll-by vibration
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              handlePersonalToggle();
            }}
            pressedBackgroundColor={
              isPersonalMode ? 'rgba(244, 241, 234, 0.08)' : colors.list.rowPressed
            }
            style={[
              styles.privacyAnchorShell,
              isPersonalMode ? styles.privacyAnchorShellDark : styles.privacyAnchorShellLight,
            ]}
          >
            <View style={styles.privacyAnchorRow}>
              <View
                style={[
                  styles.privacyLockBadge,
                  isPersonalMode ? styles.privacyLockBadgeDark : styles.privacyLockBadgeLight,
                ]}
              >
                <Ionicons
                  color={colors.list.darkroomInk}
                  name={isPersonalMode ? "lock-open-outline" : "lock-closed-outline"}
                  size={16}
                />
              </View>
              <View style={styles.privacyAnchorCopy}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.privacyAnchorTitle,
                    isPersonalMode && styles.privacyAnchorTitleDark,
                  ]}
                >
                  {isPersonalMode ? "隐私空间 · 已解锁" : "隐私空间"}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.privacyAnchorSubtitle,
                    isPersonalMode && styles.privacyAnchorSubtitleDark,
                    !isPersonalMode && lockRemainingMs > 0 && styles.privacyAnchorCountdown,
                  ]}
                >
                  {isPersonalMode
                    ? "当前处于独立暗房，轻触返回普通空间"
                    : lockRemainingMs > 0
                      ? `锁定中 · ${formatPersonalLockCountdown(lockRemainingMs)}`
                      : "独立数据与媒体隔离 · 轻触解锁进入"}
                </Text>
              </View>
              <Ionicons
                color={isPersonalMode ? 'rgba(244, 241, 234, 0.56)' : 'rgba(24, 24, 27, 0.30)'}
                name="chevron-forward"
                size={17}
              />
            </View>
          </EditorialPressableRow>

          {/* 收藏与体验 */}
          <EditorialSectionHeader
            eyebrowColor={backdropTheme.eyebrowColor}
            hairlineColor={backdropTheme.hairlineColor}
            title="收藏与体验"
          />
          <View style={styles.minimalistGroup}>
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="heart-outline"
              monoValue
              onPress={() => handleEntryPress("favorites")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder
              title="收藏图片"
              valueText={String(data?.favoriteImageCount ?? 0)}
            />
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="time-outline"
              monoValue
              onPress={() => handleEntryPress("recent")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder
              title="最近查看"
              valueText={String(data?.recentViewedCount ?? 0)}
            />
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="chatbubble-ellipses-outline"
              onPress={() => {
                if (onOpenChatAppearance) onOpenChatAppearance();
              }}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder={false}
              title="聊天视觉与排版定制"
            />
          </View>

          {/* 资产与维护 */}
          <EditorialSectionHeader
            eyebrowColor={backdropTheme.eyebrowColor}
            hairlineColor={backdropTheme.hairlineColor}
            title="资产与维护"
          />
          <View style={styles.minimalistGroup}>
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="pie-chart-outline"
              monoValue={storageTotalBytes !== null}
              mutedValue={storageTotalBytes === null}
              onPress={() => handleEntryPress("storage-usage")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder
              title="存储占用"
              valueText={storageTotalBytes !== null ? formatFileSize(storageTotalBytes) : "点击统计"}
            />
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="archive-outline"
              onPress={() => handleEntryPress("backup")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder
              title="备份导出"
            />
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="copy-outline"
              onPress={() => handleEntryPress("duplicate-review")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder
              title="重复检测"
            />
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="trash-outline"
              monoValue={Boolean(data?.deletedImageCount)}
              onPress={() => handleEntryPress("trash")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder={false}
              title="回收站"
              valueText={data?.deletedImageCount ? String(data.deletedImageCount) : undefined}
            />
          </View>

          {/* 设置与成就 */}
          <EditorialSectionHeader
            eyebrowColor={backdropTheme.eyebrowColor}
            hairlineColor={backdropTheme.hairlineColor}
            title="设置与成就"
          />
          <View style={styles.minimalistGroup}>
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="settings-outline"
              onPress={() => handleEntryPress("settings")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder
              title="设置"
            />
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="information-circle-outline"
              onPress={() => handleEntryPress("about")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder
              title="关于"
            />
            <MinimalistRow
              hairlineColor={backdropTheme.hairlineColor}
              icon="cloud-download-outline"
              monoValue
              onPress={() => handleEntryPress("check-updates")}
              pressedBg={backdropTheme.rowPressedBg}
              showBorder={false}
              title="检查更新"
              valueText={`v${version}`}
            />
          </View>
            {isLoading ? (
              <Text style={styles.loadingText}>正在刷新本地统计…</Text>
            ) : null}
            {errorMessage ? (
              <Text onPress={reload} style={styles.retryText}>
                重新加载
              </Text>
            ) : null}
            </ScrollView>
            <LinearGradient
              colors={[backdropTheme.stickyHeaderBg, topFadeEndColor]}
              pointerEvents="none"
              style={styles.scrollTopFade}
            />
          </View>
        </View>
      ) : (
        <View style={styles.fixedPageColumn}>
          <View style={styles.pinnedClassicHeader}>
      <MagneticLiquidContainer
        damping={16}
        magneticStrength={0.15}
        stiffness={400}
        stretchFactor={0.001}
        maxScale={1.02}
        maxTranslation={10}
      >
        <ContentCard style={styles.heroCard}>
          <Pressable
            accessibilityLabel={
              space === "personal" ? "返回普通模式" : "进入隐私模式"
            }
            accessibilityRole="button"
            accessibilityState={{
              busy: isPersonalSwitchBusy,
              selected: isPersonalMode,
            }}
            disabled={isPersonalSwitchBusy}
            hitSlop={12}
            onPress={handlePersonalToggle}
            style={({ pressed }) => [
              styles.personalLockButton,
              isPersonalMode && styles.personalLockButtonActive,
              isPersonalSwitchBusy && styles.personalLockButtonBusy,
              pressed && !isPersonalSwitchBusy && styles.pressed,
            ]}
          >
            <Animated.View
              style={[
                styles.personalLockIconStage,
                { transform: [{ scale: lockPulse }, { rotate: lockRotate }] },
              ]}
            >
              <Animated.View
                style={[
                  styles.personalLockIconLayer,
                  { opacity: lockOpenOpacity },
                ]}
              >
                <Ionicons
                  color={colors.border.strong}
                  name="lock-open-outline"
                  size={19}
                />
              </Animated.View>
              <Animated.View
                style={[
                  styles.personalLockIconLayer,
                  { opacity: lockClosedOpacity },
                ]}
              >
                <Ionicons
                  color={colors.text.primary}
                  name="lock-closed-outline"
                  size={19}
                />
              </Animated.View>
            </Animated.View>
          </Pressable>
          {lockRemainingMs > 0 && !isPersonalMode ? (
            <View style={styles.lockCountdownBadge}>
              <Text style={styles.lockCountdownBadgeText}>
                {formatPersonalLockCountdown(lockRemainingMs)}
              </Text>
            </View>
          ) : null}
          <View style={styles.profileRow}>
            <MagneticLiquidContainer
              damping={14}
              stiffness={350}
              maxTranslation={12}
              stretchFactor={0.02}
            >
              <Pressable
                onPress={handleAvatarPress}
                style={({ pressed }) => [
                  styles.avatarButton,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.avatar}>
                  {avatarUri ? (
                    <Image
                      resizeMode="cover"
                      source={{ uri: avatarUri }}
                      style={styles.avatarImage}
                    />
                  ) : (
                    <Ionicons
                      color="#1A1C1C"
                      name="person-outline"
                      size={32}
                    />
                  )}
                </View>
                <OrbitalSpectralRing
                  avatarSize={68}
                  isActive={false}
                  padding={2}
                />
                <View style={styles.avatarEditBadge}>
                  <Ionicons
                    color={colors.primary.active}
                    name="camera-outline"
                    size={13}
                  />
                </View>
              </Pressable>
            </MagneticLiquidContainer>
            <View style={styles.profileCopy}>
              <View style={styles.nameRow}>
                <Pressable
                  onPress={() => setIsRenameDialogVisible(true)}
                  hitSlop={12}
                  style={({ pressed }) => [
                    styles.heroTitleContainer,
                    pressed && styles.pressed,
                  ]}
                >
                  <MagneticLiquidContainer
                    damping={14}
                    stiffness={350}
                    maxTranslation={8}
                    stretchFactor={0.01}
                  >
                    <Text style={styles.heroTitle}>
                      {data?.profileNickname || "本地空间"}
                    </Text>
                    {data?.uid ? (
                      <Text
                        style={[
                          typography.textStyles.brandSubtitle,
                          {
                            fontFamily: typography.family.mono,
                            fontVariant: ['tabular-nums'],
                            marginTop: 2,
                            fontSize: 11,
                            opacity: 0.6,
                          },
                        ]}
                      >
                        UID: {data.uid}
                      </Text>
                    ) : null}
                  </MagneticLiquidContainer>
                </Pressable>
                <ProfileMemoryCore isActive={isActive} />
              </View>
            </View>
          </View>
          <View style={styles.libraryStatsRow}>
            <StatBlock label="素材总数" value={data?.activeAssetCount ?? 0} />
            <View style={styles.statDivider} />
            <StatBlock label="IP 数量" value={data?.ipCount ?? 0} />
          </View>
          <View style={styles.storageBlock}>
            <View style={styles.storageVisualContainer}>
              <View style={styles.storageHeader}>
                <Text style={styles.storageTotalLabel}>存储总计</Text>
                <Text style={styles.storageTotalValue}>
                  {formatFileSize(imageBytes + videoBytes)}
                </Text>
              </View>
              <View style={styles.storageProgressBar}>
                <View
                  style={[
                    styles.storageProgressSegment,
                    {
                      backgroundColor: '#B8DDB9',
                      width: `${(imageBytes / (imageBytes + videoBytes || 1)) * 100}%`,
                    },
                  ]}
                />
                <View
                  style={[
                    styles.storageProgressSegment,
                    {
                      backgroundColor: '#A8C8F0',
                      width: `${(videoBytes / (imageBytes + videoBytes || 1)) * 100}%`,
                    },
                  ]}
                />
              </View>
              <View style={styles.storageLegendRow}>
                <View style={styles.storageInlineRow}>
                  <View
                    style={[
                      styles.storageLegendDot,
                      { backgroundColor: '#B8DDB9' },
                    ]}
                  />
                  <Text style={styles.storageLegendText}>图片原图</Text>
                  <Text style={styles.storageValue}>
                    {formatFileSize(imageBytes)}
                  </Text>
                </View>
                <View style={styles.storageInlineRow}>
                  <View
                    style={[
                      styles.storageLegendDot,
                      { backgroundColor: '#A8C8F0' },
                    ]}
                  />
                  <Text style={styles.storageLegendText}>视频存储</Text>
                  <Text style={styles.storageValue}>
                    {formatFileSize(videoBytes)}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </ContentCard>
      </MagneticLiquidContainer>
          </View>

          <View style={styles.scrollStage}>
            <ScrollView
              contentContainerStyle={[
                styles.classicScrollContent,
                { paddingBottom: scrollBottomPadding },
              ]}
              directionalLockEnabled
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={styles.flexScroll}
            >
      <View style={styles.entryList}>
        {/* BLOCK 1: Core Assets (Side-by-side squares) */}
        <View style={styles.coreAssetsRow}>
          <MagneticLiquidContainer
            damping={16}
            magneticStrength={0.15}
            stiffness={400}
            stretchFactor={0.001}
            maxScale={1.02}
            maxTranslation={10}
            style={{ flex: 1 }}
          >
            <Pressable
              accessibilityLabel="收藏图片"
              accessibilityRole="button"
              onPress={() => handleEntryPress("favorites")}
              style={({ pressed }) => [
                styles.coreAssetCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.coreAssetHeader}>
                <View style={styles.coreAssetIconWrap}>
                  <View style={[styles.coreAssetIconBg, { backgroundColor: '#FFF4EC' }]}>
                    <Ionicons color="#F4A86A" name="heart" size={22} />
                  </View>
                </View>
                <View style={styles.arrowButtonBadge}>
                  <Ionicons
                    color={colors.text.tertiary}
                    name="arrow-forward"
                    size={14}
                    style={{ transform: [{ rotate: "-45deg" }] }}
                  />
                </View>
              </View>
              <View style={styles.coreAssetBody}>
                <View style={styles.coreAssetCountRow}>
                  <MagneticLiquidContainer
                    damping={14}
                    stiffness={350}
                    maxTranslation={8}
                    stretchFactor={0.01}
                  >
                    <Text style={styles.coreAssetCount}>
                      {data?.favoriteImageCount ?? 0}
                    </Text>
                  </MagneticLiquidContainer>
                  <AnimatedSparkline
                    active={isActive}
                    heights={[6, 12, 4, 9]}
                  />
                </View>
                <Text style={styles.coreAssetTitle}>收藏图片</Text>
              </View>
            </Pressable>
          </MagneticLiquidContainer>

          <MagneticLiquidContainer
            damping={16}
            magneticStrength={0.15}
            stiffness={400}
            stretchFactor={0.001}
            maxScale={1.02}
            maxTranslation={10}
            style={{ flex: 1 }}
          >
            <Pressable
              accessibilityLabel="最近查看"
              accessibilityRole="button"
              onPress={() => handleEntryPress("recent")}
              style={({ pressed }) => [
                styles.coreAssetCard,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.coreAssetHeader}>
                <View style={styles.coreAssetIconWrap}>
                  <View style={[styles.coreAssetIconBg, { backgroundColor: '#EEF7FD' }]}>
                    <Ionicons color="#7AB8E8" name="eye-outline" size={22} />
                  </View>
                </View>
                <View style={styles.arrowButtonBadge}>
                  <Ionicons
                    color={colors.text.tertiary}
                    name="arrow-forward"
                    size={14}
                    style={{ transform: [{ rotate: "-45deg" }] }}
                  />
                </View>
              </View>
              <View style={styles.coreAssetBody}>
                <View style={styles.coreAssetCountRow}>
                  <MagneticLiquidContainer
                    damping={14}
                    stiffness={350}
                    maxTranslation={8}
                    stretchFactor={0.01}
                  >
                    <Text style={styles.coreAssetCount}>
                      {data?.recentViewedCount ?? 0}
                    </Text>
                  </MagneticLiquidContainer>
                  <AnimatedSparkline
                    active={isActive}
                    heights={[4, 9, 11, 5]}
                  />
                </View>
                <Text style={styles.coreAssetTitle}>最近查看</Text>
              </View>
            </Pressable>
          </MagneticLiquidContainer>
        </View>

        {/* BLOCK 2: Tools Grid (4 columns) */}
        <MagneticLiquidContainer
          damping={16}
          magneticStrength={0.15}
          stiffness={400}
          stretchFactor={0.001}
          maxScale={1.02}
          maxTranslation={10}
        >
          <ContentCard style={styles.toolsGroup}>
            <View style={styles.toolsGrid}>
              <Pressable
                onPress={() => handleEntryPress("trash")}
                style={({ pressed }) => [
                  styles.toolGridItem,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.toolIconWrap, { backgroundColor: '#FDE8E8' }]}>
                  <Ionicons
                    color={'#E57373'}
                    name="trash-outline"
                    size={22}
                  />
                </View>
                <Text style={styles.toolTitle}>回收站</Text>
              </Pressable>

              <Pressable
                onPress={() => handleEntryPress("backup")}
                style={({ pressed }) => [
                  styles.toolGridItem,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.toolIconWrap, { backgroundColor: '#FEF3E8' }]}>
                  <Ionicons
                    color={'#F4B183'}
                    name="archive-outline"
                    size={22}
                  />
                </View>
                <Text style={styles.toolTitle}>备份导出</Text>
              </Pressable>

              <Pressable
                onPress={() => handleEntryPress("duplicate-review")}
                style={({ pressed }) => [
                  styles.toolGridItem,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.toolIconWrap, { backgroundColor: '#EEF2FD' }]}>
                  <Ionicons
                    color={'#6A98F0'}
                    name="copy-outline"
                    size={22}
                  />
                </View>
                <Text style={styles.toolTitle}>重复检测</Text>
              </Pressable>

              <Pressable
                onPress={() => handleEntryPress("storage-usage")}
                style={({ pressed }) => [
                  styles.toolGridItem,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.toolIconWrap, { backgroundColor: '#E8F6F3' }]}>
                  <View style={{ transform: [{ scale: 0.85 }] }}>
                    <StorageUsageGlyph />
                  </View>
                </View>
                <Text style={styles.toolTitle}>存储占用</Text>
              </Pressable>
            </View>
          </ContentCard>
        </MagneticLiquidContainer>

        {/* BLOCK 3: System List */}
        <MagneticLiquidContainer
          damping={16}
          magneticStrength={0.15}
          stiffness={400}
          stretchFactor={0.001}
          maxScale={1.02}
          maxTranslation={10}
        >
          <ContentCard style={styles.systemGroup}>
            <Pressable
              accessibilityLabel="关于"
              accessibilityRole="button"
              onPress={() => handleEntryPress("about")}
              style={({ pressed }) => [
                styles.systemListItem,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.systemListIcon}>
                <Ionicons
                  color={colors.primary.active}
                  name="information-circle-outline"
                  size={20}
                />
              </View>
              <Text style={styles.systemListTitle}>关于</Text>
              <Ionicons
                color={colors.text.secondary}
                name="chevron-forward"
                size={18}
              />
            </Pressable>
            <View style={styles.systemListDivider} />
            <Pressable
              accessibilityLabel="设置"
              accessibilityRole="button"
              onPress={() => handleEntryPress("settings")}
              style={({ pressed }) => [
                styles.systemListItem,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.systemListIcon}>
                <Ionicons
                  color={colors.primary.active}
                  name="settings-outline"
                  size={20}
                />
              </View>
              <Text style={styles.systemListTitle}>设置</Text>
              <Ionicons
                color={colors.text.secondary}
                name="chevron-forward"
                size={18}
              />
            </Pressable>
            <View style={styles.systemListDivider} />
            <Pressable
              accessibilityLabel={`检查更新，当前版本 v${version}`}
              accessibilityRole="button"
              onPress={() => handleEntryPress("check-updates")}
              style={({ pressed }) => [
                styles.systemListItem,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.systemListIcon}>
                <Ionicons
                  color={colors.primary.active}
                  name="cloud-download-outline"
                  size={20}
                />
              </View>
              <Text style={styles.systemListTitle}>检查更新</Text>
              <View style={styles.systemListRight}>
                <Text style={styles.systemListValue}>v{version}</Text>
                <Ionicons
                  color={colors.text.secondary}
                  name="chevron-forward"
                  size={18}
                />
              </View>
            </Pressable>
          </ContentCard>
        </MagneticLiquidContainer>
      </View>
      {isLoading ? (
        <Text style={styles.loadingText}>正在刷新本地统计…</Text>
      ) : null}
      {errorMessage ? (
        <Text onPress={reload} style={styles.retryText}>
          重新加载
        </Text>
      ) : null}
            </ScrollView>
            <LinearGradient
              colors={[backdropTheme.stickyHeaderBg, topFadeEndColor]}
              pointerEvents="none"
              style={styles.scrollTopFade}
            />
          </View>
        </View>
      )}

      <LazyMountedOverlay visible={isRenameDialogVisible}>
        <ProfileRenameDialog
          currentNickname={data?.profileNickname || null}
          onClose={() => setIsRenameDialogVisible(false)}
          onRenamed={() => {
            setIsRenameDialogVisible(false);
            reload();
          }}
          space={space}
          visible={isRenameDialogVisible}
        />
      </LazyMountedOverlay>
      </ScreenScaffold>
    </View>
  );
});

function AnimatedSparklineBar({
  active,
  baseHeight,
  delay,
}: {
  active: boolean;
  baseHeight: number;
  delay: number;
}) {
  const currentHeight = useSharedValue(baseHeight);

  useEffect(() => {
    if (!active) {
      cancelAnimation(currentHeight);
      currentHeight.value = baseHeight;
      return;
    }
    const max = 13;
    const min = 3;
    const gen = () => Math.floor(Math.random() * (max - min + 1)) + min;
    const dur = () => 400 + Math.random() * 400;

    // 生成一系列随机高度，每次循环所有柱子都有机会达到最大高度 13 或最小高度 3
    currentHeight.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(gen(), { duration: dur() }),
          withTiming(gen(), { duration: dur() }),
          withTiming(gen(), { duration: dur() }),
          withTiming(gen(), { duration: dur() }),
          withTiming(gen(), { duration: dur() }),
          withTiming(gen(), { duration: dur() }),
          withTiming(baseHeight, { duration: dur() }),
        ),
        -1, // infinite
        true, // reverse
      ),
    );
    return () => cancelAnimation(currentHeight);
  }, [active, baseHeight, delay, currentHeight]);

  const style = useAnimatedStyle(() => ({
    height: currentHeight.value,
  }));

  return <Reanimated.View style={[styles.sparklineBar, style]} />;
}

function AnimatedSparkline({
  active,
  heights,
}: {
  active: boolean;
  heights: number[];
}) {
  return (
    <View style={styles.sparkline}>
      {heights.map((h, i) => (
        <AnimatedSparklineBar
          active={active}
          key={i}
          baseHeight={h}
          delay={i * 200}
        />
      ))}
    </View>
  );
}

function StatBlock({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <View style={styles.statBlock}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

function StorageUsageGlyph() {
  return (
    <View style={styles.storageGlyph}>
      <View style={styles.storageGlyphTop}>
        <View
          style={[styles.storageGlyphSlice, styles.storageGlyphSlicePrimary]}
        />
        <View
          style={[styles.storageGlyphSlice, styles.storageGlyphSliceGold]}
        />
        <View
          style={[styles.storageGlyphSlice, styles.storageGlyphSliceSoft]}
        />
      </View>
      <View style={styles.storageGlyphFace}>
        <View style={[styles.storageGlyphBar, styles.storageGlyphBarTall]} />
        <View style={[styles.storageGlyphBar, styles.storageGlyphBarMid]} />
        <View style={[styles.storageGlyphBar, styles.storageGlyphBarShort]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screenRoot: {
    flex: 1,
  },
  meScaffoldContent: {
    flex: 1,
    gap: 0,
    paddingHorizontal: 0,
  },
  fixedPageColumn: {
    flex: 1,
  },
  pinnedProfileHeader: {
    zIndex: 4,
  },
  pinnedClassicHeader: {
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: spacing[2],
    zIndex: 4,
  },
  scrollStage: {
    flex: 1,
    position: 'relative',
  },
  flexScroll: {
    flex: 1,
  },
  scrollTopFade: {
    height: 14,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 3,
  },
  classicScrollContent: {
    gap: rhythm.screenSectionGap,
    paddingHorizontal: layout.pagePaddingHorizontal,
    paddingTop: spacing[2],
  },
  heroCard: {
    backgroundColor: "#FFFFFF",
    gap: spacing[6],
    minHeight: 202,
    padding: spacing[4],
    overflow: "hidden",
    marginBottom: spacing[2],
  },
  profileRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing[4],
    paddingRight: 50,
    zIndex: 1,
  },
  personalLockButton: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderRadius: radius.pill,
    height: 42,
    justifyContent: "center",
    position: "absolute",
    right: spacing[4],
    top: spacing[4],
    width: 42,
    zIndex: 2,
  },
  personalLockButtonActive: {
    backgroundColor: "#FFFFFF",
  },
  personalLockButtonBusy: {
    opacity: 0.7,
  },
  lockCountdownBadge: {
    position: "absolute",
    right: spacing[4] + 48,
    top: spacing[4] + 9,
    backgroundColor: '#FEF2F2',
    borderRadius: radius.pill,
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#FCA5A5',
    zIndex: 2,
  },
  lockCountdownBadgeText: {
    color: colors.semantic.danger,
    fontSize: typography.size.caption,
    fontFamily: typography.family.sansMedium,
    fontWeight: '700',
  },
  personalLockIconStage: {
    alignItems: "center",
    height: 24,
    justifyContent: "center",
    width: 24,
  },
  personalLockIconLayer: {
    position: "absolute",
  },
  avatarButton: {
    position: "relative",
  },
  avatar: {
    alignItems: "center",
    backgroundColor: colors.primary.weak,
    borderColor: colors.border.default,
    borderRadius: 34,
    borderWidth: StyleSheet.hairlineWidth,
    height: 68,
    justifyContent: "center",
    overflow: "hidden",
    width: 68,
  },
  avatarImage: {
    height: "100%",
    width: "100%",
  },
  avatarEditBadge: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: colors.border.default,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    bottom: -1,
    height: 24,
    justifyContent: "center",
    position: "absolute",
    right: -2,
    width: 24,
  },
  profileCopy: {
    flex: 1,
    gap: spacing[1],
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  heroTitleContainer: {
    flexShrink: 1,
    marginRight: spacing[4],
  },
  heroTitle: {
    ...typography.textStyles.pageTitle,
    fontSize: 20,
    lineHeight: 28,
  },

  storageBlock: {
    gap: spacing[4],
    paddingTop: spacing[2],
  },
  storageVisualContainer: {
    gap: spacing[2],
  },
  storageHeader: {
    flexDirection: "row",
    gap: spacing[2],
    alignItems: "center",
    marginBottom: spacing[1],
  },
  storageTotalLabel: {
    fontFamily: typography.family.sansMedium,
    fontSize: 14,
    fontWeight: '600',
    color: colors.text.title,
  },
  storageTotalValue: {
    fontFamily: typography.family.stat,
    fontSize: 14,
    fontWeight: '400',
    color: colors.primary.active,
  },
  storageProgressBar: {
    flexDirection: "row",
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.background.empty,
    borderColor: colors.border.default,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  storageProgressSegment: {
    height: "100%",
  },
  storageLegendRow: {
    flexDirection: "row",
    gap: spacing[4],
    marginTop: spacing[1],
  },
  storageInlineRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing[1],
    justifyContent: "flex-start",
  },
  coreContainer: {
    width: 54,
    height: 54,
    justifyContent: "center",
    alignItems: "center",
    marginLeft: spacing[2],
  },
  coreDot: {
    position: "absolute",
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.text.primary,
  },
  orbitWrapper: {
    position: "absolute",
    justifyContent: "flex-start",
    alignItems: "center",
  },
  orbit1: {
    position: "absolute",
    width: 23,
    height: 23,
    borderRadius: 11.5,
    borderWidth: 1,
    borderColor: colors.text.tertiary,
    borderStyle: "dashed",
    opacity: 0.3,
    justifyContent: "center",
    alignItems: "center",
  },
  planet1: {
    position: "absolute",
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.support.mint300,
  },
  orbit2: {
    position: "absolute",
    width: 33,
    height: 33,
    borderRadius: 16.5,
    borderWidth: 1,
    borderColor: colors.text.tertiary,
    borderStyle: "dashed",
    opacity: 0.3,
    justifyContent: "center",
    alignItems: "center",
  },
  planet2: {
    position: "absolute",
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: colors.support.lilac300,
  },
  orbit3: {
    position: "absolute",
    width: 43,
    height: 43,
    borderRadius: 21.5,
    borderWidth: 1,
    borderColor: colors.text.tertiary,
    borderStyle: "dashed",
    opacity: 0.3,
    justifyContent: "center",
    alignItems: "center",
  },
  planet3: {
    position: "absolute",
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.support.sky300,
  },
  orbit4: {
    position: "absolute",
    width: 55,
    height: 55,
    borderRadius: 27.5,
    borderWidth: 1,
    borderColor: colors.text.tertiary,
    borderStyle: "dashed",
    opacity: 0.3,
    justifyContent: "center",
    alignItems: "center",
  },
  planet4: {
    position: "absolute",
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.support.coral400,
  },
  storageLegendDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  storageLegendText: {
    fontFamily: typography.family.base,
    fontSize: 11,
    color: colors.text.secondary,
  },
  storageValue: {
    ...typography.textStyles.caption,
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
    color: colors.text.primary,
    fontWeight: '400',
  },
  libraryStatsRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing[4],
  },
  statDivider: {
    backgroundColor: colors.border.strong,
    height: 14,
    width: StyleSheet.hairlineWidth,
  },
  statBlock: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing[2],
  },
  statValue: {
    fontFamily: typography.family.stat,
    fontSize: 18,
    fontWeight: '400',
    color: colors.text.title,
  },
  statLabel: {
    ...typography.textStyles.body,
    color: colors.text.secondary,
  },
  entryList: {
    gap: rhythm.entryCardGap,
  },
  coreAssetsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing[4],
  },
  coreAssetCard: {
    backgroundColor: "#FFFFFF",
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    minWidth: 140,
    padding: spacing[4],
    aspectRatio: 1.15,
    justifyContent: "space-between",
  },
  coreAssetIconWrap: {
    marginBottom: 2,
  },
  coreAssetIconBg: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coreAssetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  coreAssetBody: {
    gap: spacing[1],
  },
  coreAssetCountRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing[2],
  },
  sparkline: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 3,
    paddingBottom: 8,
  },
  sparklineBar: {
    width: 3,
    backgroundColor: colors.border.strong,
    borderRadius: radius.pill,
  },
  arrowButtonBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.background.secondary,
    alignItems: "center",
    justifyContent: "center",
  },
  coreAssetCount: {
    fontFamily: typography.family.monoBold,
    fontSize: 42,
    color: colors.text.title,
    lineHeight: 48,
  },
  coreAssetTitle: {
    fontFamily: typography.family.stat,
    fontSize: 14,
    fontWeight: "500",
    color: colors.text.secondary,
  },
  toolsGroup: {
    paddingVertical: spacing[5],
    paddingHorizontal: spacing[2],
  },
  toolsGrid: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "flex-start",
  },
  toolGridItem: {
    alignItems: "center",
    gap: spacing[3],
    flex: 1,
  },
  toolIconWrap: {
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    borderColor: colors.border.default,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 24,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  toolTitle: {
    ...typography.textStyles.micro,
    color: colors.text.title,
    fontWeight: "500",
  },
  systemGroup: {
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  systemListItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing[4],
    gap: spacing[3],
  },
  systemListDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border.subtle,
    marginLeft: 36,
  },
  systemListIcon: {
    width: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  systemListTitle: {
    ...typography.textStyles.body,
    flex: 1,
  },
  systemListRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing[2],
  },
  systemListValue: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontSize: 13,
  },

  storageGlyph: {
    alignItems: "center",
    height: 27,
    justifyContent: "center",
    transform: [{ rotateZ: "-6deg" }],
    width: 28,
  },
  storageGlyphTop: {
    alignItems: "flex-end",
    backgroundColor: "#FFFFFF",
    borderColor: colors.border.default,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 2,
    height: 13,
    justifyContent: "center",
    paddingBottom: 2,
    paddingHorizontal: 3,
    position: "absolute",
    top: 1,
    transform: [{ skewX: "-12deg" }],
    width: 23,
  },
  storageGlyphFace: {
    alignItems: "flex-end",
    backgroundColor: colors.primary.default,
    borderBottomLeftRadius: 6,
    borderBottomRightRadius: 7,
    borderColor: colors.primary.dark,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 2,
    height: 17,
    justifyContent: "center",
    paddingBottom: 3,
    paddingHorizontal: 4,
    position: "absolute",
    top: 8,
    width: 25,
  },
  storageGlyphSlice: {
    borderRadius: 2,
    width: 4,
  },
  storageGlyphSlicePrimary: {
    backgroundColor: '#5BB8A8',
    height: 8,
  },
  storageGlyphSliceGold: {
    backgroundColor: '#7DCFBF',
    height: 6,
  },
  storageGlyphSliceSoft: {
    backgroundColor: '#A8E6DA',
    height: 9,
  },
  storageGlyphBar: {
    borderRadius: 2,
    width: 4,
  },
  storageGlyphBarTall: {
    backgroundColor: '#5BB8A8',
    height: 10,
  },
  storageGlyphBarMid: {
    backgroundColor: '#7DCFBF',
    height: 7,
  },
  storageGlyphBarShort: {
    backgroundColor: '#A8E6DA',
    height: 5,
  },
  entryCopy: {
    flex: 1,
    gap: spacing[1],
  },
  entryTitle: {
    ...typography.textStyles.bodyStrong,
  },
  entryCount: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    minWidth: 32,
    textAlign: "right",
  },
  unavailableBadge: {
    ...typography.textStyles.micro,
    backgroundColor: colors.background.tag,
    borderRadius: radius.pill,
    color: colors.text.secondary,
    overflow: "hidden",
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  pressed: {
    opacity: 0.82,
  },
  disabledEntry: {
    opacity: 0.78,
  },
  loadingText: {
    ...typography.textStyles.caption,
    textAlign: "center",
  },
  retryText: {
    ...typography.textStyles.caption,
    color: colors.primary.default,
    textAlign: "center",
  },
  // ── 统一柔雾建筑感全通栏排布（藏家身份卡 + 暗房隐私锚点 + 缩进发丝线） ──
  minimalistScrollContent: {
    paddingHorizontal: 0,
    paddingTop: spacing[2],
    paddingBottom: 0,
    gap: 0,
  },
  minimalistContainer: {
    backgroundColor: 'transparent',
    paddingBottom: 28,
  },
  collectorCardOuter: {
    marginHorizontal: spacing[4],
    marginTop: spacing[3],
    marginBottom: spacing[2],
    borderRadius: 16,
    ...(Platform.OS === 'ios' ? shadows.sm : null),
  },
  collectorCardShell: {
    borderRadius: 16,
    borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
    borderColor: colors.list.borderSubtle,
    overflow: 'hidden',
  },
  collectorSpectrumStrip: {
    flexDirection: 'row',
    height: 2,
    width: '100%',
  },
  collectorSpectrumSegment: {
    flex: 1,
    height: '100%',
  },
  privacyAnchorOuter: {
    marginHorizontal: spacing[4],
    borderRadius: 14,
  },
  privacyAnchorShell: {
    borderRadius: 14,
    borderWidth: ARCHITECTURAL_HAIRLINE_WIDTH,
    overflow: 'hidden',
  },
  privacyAnchorShellLight: {
    borderColor: 'rgba(24, 24, 27, 0.09)',
  },
  privacyAnchorShellDark: {
    borderColor: colors.list.darkroomBorder,
  },
  privacyAnchorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: spacing[3],
    minHeight: 60,
  },
  privacyLockBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyLockBadgeLight: {
    backgroundColor: colors.list.inkPrimary,
  },
  privacyLockBadgeDark: {
    backgroundColor: 'rgba(244, 241, 234, 0.14)',
  },
  privacyAnchorCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  privacyAnchorTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 15,
    fontWeight: '600',
    includeFontPadding: false,
    lineHeight: 20,
    color: colors.list.inkPrimary,
  },
  privacyAnchorTitleDark: {
    color: colors.list.darkroomInk,
  },
  privacyAnchorSubtitle: {
    fontFamily: typography.family.sans,
    fontVariant: ['tabular-nums'],
    fontSize: 12,
    includeFontPadding: false,
    lineHeight: 16,
    color: colors.list.inkSecondary,
  },
  privacyAnchorSubtitleDark: {
    color: colors.list.darkroomMuted,
  },
  privacyAnchorCountdown: {
    color: colors.list.terracotta,
  },
  minimalistGroup: {
    backgroundColor: 'transparent',
  },
  minimalistProfileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 14,
    minHeight: 78,
    backgroundColor: 'transparent',
  },
  minimalistAvatarWrap: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginRight: 12,
  },
  minimalistAvatar: {
    width: 52,
    height: 52,
    backgroundColor: colors.list.paperStamp,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  minimalistAvatarInnerBorder: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
  },
  minimalistAvatarImage: {
    width: 52,
    height: 52,
  },
  minimalistProfileInfo: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  minimalistNickname: {
    fontFamily: typography.family.sansMedium,
    fontSize: 17,
    fontWeight: '600',
    includeFontPadding: false,
    lineHeight: 23,
    color: colors.list.inkPrimary,
  },
  minimalistUid: {
    fontSize: 11.5,
    lineHeight: 16,
    includeFontPadding: false,
    color: colors.list.inkMuted,
    fontFamily: typography.family.mono,
    fontWeight: '400',
    fontVariant: ['tabular-nums'],
  },
  minimalistProfileRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  minimalistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing[4],
    paddingRight: spacing[4],
    minHeight: 56,
    backgroundColor: 'transparent',
    position: 'relative',
  },
  minimalistRowDivider: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  minimalistRowIcon: {
    width: 28,
    alignItems: 'flex-start',
    marginRight: 4,
  },
  minimalistRowContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
    minHeight: 56,
  },
  minimalistRowTitle: {
    fontFamily: typography.family.sansMedium,
    fontSize: 15,
    lineHeight: 20,
    includeFontPadding: false,
    color: colors.list.inkPrimary,
    fontWeight: '500',
  },
  minimalistRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  minimalistRowValue: {
    fontFamily: typography.family.sans,
    fontSize: 13,
    lineHeight: 18,
    includeFontPadding: false,
    color: colors.list.inkSecondary,
  },
  minimalistRowValueMuted: {
    color: colors.list.inkMuted,
  },
  minimalistRowValueMono: {
    fontFamily: typography.family.mono,
    fontVariant: ['tabular-nums'],
    fontWeight: '400',
    fontSize: 12.5,
    lineHeight: 18,
    includeFontPadding: false,
  },
});

function MinimalistRow({
  icon,
  iconColor,
  title,
  valueText,
  monoValue = false,
  mutedValue = false,
  hairlineColor = colors.list.hairline,
  pressedBg = colors.list.rowPressed,
  onPress,
  showBorder = true,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  title: string;
  valueText?: string;
  monoValue?: boolean;
  mutedValue?: boolean;
  hairlineColor?: string;
  pressedBg?: string;
  onPress: () => void;
  showBorder?: boolean;
}) {
  return (
    <EditorialPressableRow
      accessibilityLabel={valueText ? `${title}，${valueText}` : title}
      onPress={onPress}
      pressedBackgroundColor={pressedBg}
      style={styles.minimalistRow}
    >
      <View style={styles.minimalistRowIcon}>
        <Ionicons color={iconColor ?? colors.list.inkPrimary} name={icon} size={19} />
      </View>
      <View style={styles.minimalistRowContent}>
        <Text style={styles.minimalistRowTitle}>{title}</Text>
        <View style={styles.minimalistRowRight}>
          {valueText ? (
            <Text
              numberOfLines={1}
              style={[
                styles.minimalistRowValue,
                mutedValue && styles.minimalistRowValueMuted,
                monoValue && styles.minimalistRowValueMono,
              ]}
            >
              {valueText}
            </Text>
          ) : null}
          <Ionicons color="rgba(24, 24, 27, 0.28)" name="chevron-forward" size={17} />
        </View>
      </View>
      {showBorder ? (
        <ArchitecturalDivider
          color={hairlineColor}
          insetLeft={ME_ROW_DIVIDER_INSET_LEFT}
          insetRight={ME_ROW_DIVIDER_INSET_RIGHT}
          style={styles.minimalistRowDivider}
        />
      ) : null}
    </EditorialPressableRow>
  );
}
