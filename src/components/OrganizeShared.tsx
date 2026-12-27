import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { radius, typography } from '../design/tokens';
import {
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  glassTypographyShadow,
  type GallerySurfaceTone,
} from './GlassPillSurface';

export type OrganizeMode = 'groups' | 'tags' | 'assets';

export interface OrganizeInboxContextValue {
  count: number;
  onOpen?: () => void;
}

const OrganizeInboxContext = createContext<OrganizeInboxContextValue | null>(null);

export function OrganizeInboxProvider({
  count,
  onOpen,
  children,
}: OrganizeInboxContextValue & { children: ReactNode }) {
  const value = useMemo(() => ({ count, onOpen }), [count, onOpen]);
  return <OrganizeInboxContext.Provider value={value}>{children}</OrganizeInboxContext.Provider>;
}

const OrganizeInboxPill = memo(function OrganizeInboxPill({
  count,
  onPress,
  tone,
  compact,
}: {
  count: number;
  onPress: () => void;
  tone: GallerySurfaceTone;
  compact: boolean;
}) {
  const isGlass = tone === 'glass';
  const hasPending = count > 0;
  const formattedCount = count > 99 ? '99+' : String(count).padStart(2, '0');
  const iconColor = isGlass
    ? hasPending
      ? 'rgba(244, 244, 242, 0.88)'
      : 'rgba(244, 244, 242, 0.56)'
    : hasPending
      ? protoColors.primary
      : protoColors.outline;

  return (
    <Pressable
      accessibilityLabel={hasPending ? `进入待整理审片台，当前 ${count} 项未分组` : '进入待整理审片台，可继续整理无标签素材'}
      accessibilityRole="button"
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.inboxPill,
        compact && styles.inboxPillCompact,
        isGlass ? styles.inboxPillGlass : styles.inboxPillDefault,
        !hasPending && styles.inboxPillQuiet,
        pressed && styles.inboxPillPressed,
      ]}
    >
      <Ionicons color={iconColor} name="albums-outline" size={13} />
      {!compact ? (
        <Text
          numberOfLines={1}
          style={[
            styles.inboxPillLabel,
            isGlass && styles.inboxPillLabelGlass,
            !hasPending && (isGlass ? styles.inboxPillQuietTextGlass : styles.inboxPillQuietText),
          ]}
        >
          待整理
        </Text>
      ) : null}
      {hasPending ? (
        <Text
          numberOfLines={1}
          style={[
            styles.inboxPillCount,
            isGlass && styles.inboxPillCountGlass,
          ]}
        >
          {formattedCount}
        </Text>
      ) : compact ? (
        <Text
          numberOfLines={1}
          style={[
            styles.inboxPillCount,
            isGlass ? styles.inboxPillQuietTextGlass : styles.inboxPillQuietText,
          ]}
        >
          00
        </Text>
      ) : null}
    </Pressable>
  );
});

interface OrganizeTabSpec {
  mode: OrganizeMode;
  icon: ComponentProps<typeof MaterialIcons>['name'];
  label: string;
  accessibilityLabel: string;
}

const ORGANIZE_TABS: readonly OrganizeTabSpec[] = [
  { mode: 'groups', icon: 'folder-copy', label: '分组', accessibilityLabel: '分组' },
  { mode: 'tags', icon: 'label', label: '标签', accessibilityLabel: '标签' },
  { mode: 'assets', icon: 'photo-library', label: '素材', accessibilityLabel: '全部素材' },
];

// Precision geometry for the 3-layer 3D glass card deck in compact immersive header
const DECK_ITEM_WIDTH = 62;
const DECK_ITEM_HEIGHT = 28;
const DECK_ITEM_GAP = 3;
const DECK_TRACK_PADDING = 3;
const DECK_HEIGHT = DECK_ITEM_HEIGHT + DECK_TRACK_PADDING * 2;
const DECK_EXPANDED_WIDTH = DECK_ITEM_WIDTH * 3 + DECK_ITEM_GAP * 2 + DECK_TRACK_PADDING * 2;
const DECK_FOLDED_LAYERS = [
  { x: 0, y: 0, scale: 1, opacity: 1 },
  { x: 8, y: 1.5, scale: 0.93, opacity: 0.92 },
  { x: 15, y: 3, scale: 0.86, opacity: 0.78 },
] as const;
const DECK_FOLDED_WIDTH = DECK_ITEM_WIDTH + DECK_FOLDED_LAYERS[2].x + DECK_TRACK_PADDING * 2;
const DECK_SPRING_CONFIG = { damping: 18, mass: 0.72, stiffness: 280 } as const;
const FRONT_CARD_HIGHLIGHT = [
  'rgba(255, 255, 255, 0.55)',
  'rgba(255, 255, 255, 0.08)',
  'rgba(17, 24, 39, 0.05)',
] as const;

export const protoColors = {
  primary: '#000000',
  onPrimary: '#ffffff',
  surface: '#f9f9f9',
  surfaceContainerLowest: '#ffffff',
  surfaceContainerLow: '#f3f3f4',
  surfaceContainer: '#eeeeee',
  surfaceContainerHigh: '#e8e8e8',
  outlineVariant: '#c4c7c7',
  outline: '#747878',
  secondary: '#5e5e5e',
  onSurface: '#1a1c1c',
};

const StackedGlassTabCard = memo(function StackedGlassTabCard({
  tab,
  slotIndex,
  stackDepth,
  isActive,
  isInteractiveExpanded,
  effectiveOpen,
  onPressTab,
}: {
  tab: OrganizeTabSpec;
  slotIndex: number;
  stackDepth: 0 | 1 | 2;
  isActive: boolean;
  isInteractiveExpanded: boolean;
  effectiveOpen: Readonly<SharedValue<number>>;
  onPressTab: (mode: OrganizeMode) => void;
}) {
  const layer = DECK_FOLDED_LAYERS[stackDepth];
  const foldedX = DECK_TRACK_PADDING + layer.x;
  const foldedY = DECK_TRACK_PADDING + layer.y;
  const expandedX = DECK_TRACK_PADDING + slotIndex * (DECK_ITEM_WIDTH + DECK_ITEM_GAP);
  const expandedY = DECK_TRACK_PADDING;

  const cardAnimatedStyle = useAnimatedStyle(() => {
    const p = effectiveOpen.value;
    const translateX = interpolate(p, [0, 1], [foldedX, expandedX], Extrapolation.CLAMP);
    const translateY = interpolate(p, [0, 1], [foldedY, expandedY], Extrapolation.CLAMP);
    const scale = interpolate(p, [0, 1], [layer.scale, 1], Extrapolation.CLAMP);
    const opacity = interpolate(p, [0, 1], [layer.opacity, 1], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateX }, { translateY }, { scale }],
    };
  }, [expandedX, expandedY, foldedX, foldedY, layer.opacity, layer.scale]);

  // Fade folded smoked-glass shell away as cards spread into the unified expanded track
  const foldedShellStyle = useAnimatedStyle(() => ({
    opacity: interpolate(effectiveOpen.value, [0.15, 0.85], [1, 0], Extrapolation.CLAMP),
  }));

  // Hide inactive labels while tucked behind the front card so only clean glass edges peek out
  const contentAnimatedStyle = useAnimatedStyle(() => {
    if (isActive) {
      return { opacity: 1 };
    }
    return {
      opacity: interpolate(effectiveOpen.value, [0.32, 0.85], [0, 1], Extrapolation.CLAMP),
    };
  }, [isActive]);

  const cardInteractive = isInteractiveExpanded;
  const zIndex = 3 - stackDepth;

  return (
    <Animated.View
      importantForAccessibility={cardInteractive ? 'auto' : 'no-hide-descendants'}
      pointerEvents={cardInteractive ? 'auto' : 'none'}
      style={[
        styles.deckCard,
        { zIndex },
        stackDepth === 0 ? styles.deckCardFront : styles.deckCardInactive,
        cardAnimatedStyle,
      ]}
    >
      {stackDepth === 0 ? (
        <LinearGradient
          colors={FRONT_CARD_HIGHLIGHT}
          end={{ x: 0.5, y: 1 }}
          locations={[0, 0.45, 1]}
          pointerEvents="none"
          start={{ x: 0.15, y: 0 }}
          style={[StyleSheet.absoluteFill, { borderRadius: radius.pill }]}
        />
      ) : (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.deckCardFoldedShell,
            stackDepth === 1 ? styles.deckCardMiddleShell : styles.deckCardBackShell,
            foldedShellStyle,
          ]}
        >
          <GlassPillOverlay />
        </Animated.View>
      )}
      <Pressable
        accessibilityLabel={tab.accessibilityLabel}
        accessibilityRole="tab"
        accessibilityState={{ selected: isActive }}
        hitSlop={6}
        onPress={() => onPressTab(tab.mode)}
        style={styles.deckCardPressable}
      >
        <Animated.View style={[styles.deckCardInner, contentAnimatedStyle]}>
          <MaterialIcons
            color={isActive ? glassSurfaceColors.activeText : glassSurfaceColors.idleIcon}
            name={tab.icon}
            size={14}
          />
          <Text
            numberOfLines={1}
            style={[
              styles.segmentText,
              styles.segmentTextGlass,
              !isActive && glassTypographyShadow,
              isActive && styles.segmentTextActiveGlass,
            ]}
          >
            {tab.label}
          </Text>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
});

const ImmersiveStackedOrganizeControl = memo(function ImmersiveStackedOrganizeControl({
  mode,
  onSelect,
  scrollY,
}: {
  mode: OrganizeMode;
  onSelect: (mode: OrganizeMode) => void;
  scrollY?: SharedValue<number>;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isFoldedByScroll, setIsFoldedByScroll] = useState(true);
  const manualOpenProgress = useSharedValue(0);
  const isExpandedShared = useSharedValue(0);
  const openAnchorScrollY = useSharedValue(0);

  useEffect(() => {
    isExpandedShared.value = isExpanded ? 1 : 0;
    manualOpenProgress.value = withSpring(isExpanded ? 1 : 0, DECK_SPRING_CONFIG);
  }, [isExpanded, isExpandedShared, manualOpenProgress]);

  useEffect(() => {
    setIsExpanded(false);
  }, [mode]);

  useAnimatedReaction(
    () => (scrollY ? scrollY.value : -1),
    (currentY, prevY) => {
      if (currentY < 0) return;
      const nextFolded = currentY >= 36;
      const prevFolded = prevY !== null && prevY >= 0 ? prevY >= 36 : null;
      if (prevFolded !== nextFolded) {
        runOnJS(setIsFoldedByScroll)(nextFolded);
      }
      if (isExpandedShared.value === 1) {
        if (currentY < 18 || Math.abs(currentY - openAnchorScrollY.value) > 24) {
          isExpandedShared.value = 0;
          runOnJS(setIsExpanded)(false);
        }
      }
    },
    [scrollY],
  );

  const effectiveOpen = useDerivedValue(() => {
    const scrollFold = scrollY
      ? interpolate(scrollY.value, [18, 58], [0, 1], Extrapolation.CLAMP)
      : 1;
    return Math.max(1 - scrollFold, manualOpenProgress.value);
  });

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    width: interpolate(effectiveOpen.value, [0, 1], [DECK_FOLDED_WIDTH, DECK_EXPANDED_WIDTH], Extrapolation.CLAMP),
  }));

  const trackBgAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(effectiveOpen.value, [0.22, 0.92], [0, 1], Extrapolation.CLAMP),
  }));

  const handlePressTab = useCallback(
    (targetMode: OrganizeMode) => {
      const currentlyOpen = isExpanded || !isFoldedByScroll;
      if (!currentlyOpen) {
        openAnchorScrollY.value = scrollY ? scrollY.value : 0;
        isExpandedShared.value = 1;
        setIsExpanded(true);
        return;
      }
      isExpandedShared.value = 0;
      setIsExpanded(false);
      if (targetMode !== mode) {
        onSelect(targetMode);
      }
    },
    [isExpanded, isExpandedShared, isFoldedByScroll, mode, onSelect, openAnchorScrollY, scrollY],
  );

  const depthByMode = useMemo<Record<OrganizeMode, 0 | 1 | 2>>(() => {
    const others = ORGANIZE_TABS.filter((t) => t.mode !== mode);
    return {
      [mode]: 0,
      [others[0].mode]: 1,
      [others[1].mode]: 2,
    } as Record<OrganizeMode, 0 | 1 | 2>;
  }, [mode]);

  const activeTabLabel = useMemo(
    () => ORGANIZE_TABS.find((tab) => tab.mode === mode)?.label ?? '分组',
    [mode],
  );

  const isInteractiveExpanded = isExpanded || !isFoldedByScroll;

  return (
    <Animated.View
      accessibilityRole="tablist"
      style={[styles.deckHost, containerAnimatedStyle]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.deckExpandedTrack,
          glassPillStyles.idlePill,
          trackBgAnimatedStyle,
        ]}
      >
        <GlassPillOverlay />
      </Animated.View>
      {ORGANIZE_TABS.map((tab, slotIndex) => (
        <StackedGlassTabCard
          key={tab.mode}
          effectiveOpen={effectiveOpen}
          isActive={tab.mode === mode}
          isInteractiveExpanded={isInteractiveExpanded}
          onPressTab={handlePressTab}
          slotIndex={slotIndex}
          stackDepth={depthByMode[tab.mode]}
          tab={tab}
        />
      ))}
      {!isInteractiveExpanded ? (
        <Pressable
          accessibilityLabel={`${activeTabLabel}，点击展开切换分组、标签、素材`}
          accessibilityRole="button"
          accessibilityState={{ expanded: false }}
          hitSlop={8}
          onPress={() => handlePressTab(mode)}
          style={styles.deckExpandHitOverlay}
        />
      ) : null}
    </Animated.View>
  );
});

export const OrganizeSegmentedControl = memo(function OrganizeSegmentedControl({
  mode,
  onSelect,
  rightAction,
  collapsed = false,
  tone = 'default',
  scrollY,
}: {
  mode: OrganizeMode;
  onSelect: (mode: OrganizeMode) => void;
  rightAction?: ReactNode;
  collapsed?: boolean;
  tone?: GallerySurfaceTone;
  scrollY?: SharedValue<number>;
}) {
  const isGlass = tone === 'glass';
  const { width: screenWidth } = useWindowDimensions();
  const inboxCtx = useContext(OrganizeInboxContext);

  if (collapsed && isGlass) {
    return (
      <View style={[styles.segmentContainer, styles.segmentContainerCollapsed]}>
        <ImmersiveStackedOrganizeControl mode={mode} onSelect={onSelect} scrollY={scrollY} />
      </View>
    );
  }

  const activeIconColor = isGlass ? glassSurfaceColors.activeText : protoColors.primary;
  const idleIconColor = isGlass ? glassSurfaceColors.idleIcon : protoColors.secondary;
  const compactInbox = screenWidth < 380 || Boolean(rightAction);
  const tightNarrowHeader = !collapsed && screenWidth < 400 && Boolean(rightAction);
  const showInboxPill = !collapsed && Boolean(inboxCtx?.onOpen);

  return (
    <View
      style={[
        styles.segmentContainer,
        tightNarrowHeader && styles.segmentContainerTight,
        collapsed && styles.segmentContainerCollapsed,
      ]}
    >
      <View
        accessibilityRole="tablist"
        style={[
          styles.segmentGroup,
          isGlass && styles.segmentGroupGlass,
          isGlass && glassPillStyles.idlePill,
        ]}
      >
        {isGlass ? <GlassPillOverlay /> : null}
        <Pressable
          accessibilityLabel="分组"
          accessibilityRole="tab"
          accessibilityState={{ selected: mode === 'groups' }}
          hitSlop={8}
          onPress={() => onSelect('groups')}
          style={[
            styles.segmentBtn,
            isGlass && styles.segmentBtnGlass,
            tightNarrowHeader && styles.segmentBtnTight,
            collapsed && styles.segmentBtnCollapsed,
            mode === 'groups' && (isGlass ? styles.segmentBtnActiveGlass : styles.segmentBtnActive),
          ]}
        >
          <MaterialIcons name="folder-copy" size={tightNarrowHeader ? 13 : 14} color={mode === 'groups' ? activeIconColor : idleIconColor} />
          <Text
            numberOfLines={1}
            style={[
              styles.segmentText,
              isGlass && styles.segmentTextGlass,
              isGlass && mode !== 'groups' && glassTypographyShadow,
              mode === 'groups' && (isGlass ? styles.segmentTextActiveGlass : styles.segmentTextActive),
            ]}
          >
            分组
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel="标签"
          accessibilityRole="tab"
          accessibilityState={{ selected: mode === 'tags' }}
          hitSlop={8}
          onPress={() => onSelect('tags')}
          style={[
            styles.segmentBtn,
            isGlass && styles.segmentBtnGlass,
            tightNarrowHeader && styles.segmentBtnTight,
            collapsed && styles.segmentBtnCollapsed,
            mode === 'tags' && (isGlass ? styles.segmentBtnActiveGlass : styles.segmentBtnActive),
          ]}
        >
          <MaterialIcons name="label" size={tightNarrowHeader ? 13 : 14} color={mode === 'tags' ? activeIconColor : idleIconColor} />
          <Text
            numberOfLines={1}
            style={[
              styles.segmentText,
              isGlass && styles.segmentTextGlass,
              isGlass && mode !== 'tags' && glassTypographyShadow,
              mode === 'tags' && (isGlass ? styles.segmentTextActiveGlass : styles.segmentTextActive),
            ]}
          >
            标签
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel="全部素材"
          accessibilityRole="tab"
          accessibilityState={{ selected: mode === 'assets' }}
          hitSlop={8}
          onPress={() => onSelect('assets')}
          style={[
            styles.segmentBtn,
            isGlass && styles.segmentBtnGlass,
            tightNarrowHeader && styles.segmentBtnTight,
            collapsed && styles.segmentBtnCollapsed,
            mode === 'assets' && (isGlass ? styles.segmentBtnActiveGlass : styles.segmentBtnActive),
          ]}
        >
          <MaterialIcons name="photo-library" size={tightNarrowHeader ? 13 : 14} color={mode === 'assets' ? activeIconColor : idleIconColor} />
          <Text
            numberOfLines={1}
            style={[
              styles.segmentText,
              isGlass && styles.segmentTextGlass,
              isGlass && mode !== 'assets' && glassTypographyShadow,
              mode === 'assets' && (isGlass ? styles.segmentTextActiveGlass : styles.segmentTextActive),
            ]}
          >
            素材
          </Text>
        </Pressable>
      </View>
      {(showInboxPill || (rightAction && !collapsed)) && (
        <View style={[styles.segmentRight, tightNarrowHeader && styles.segmentRightTight]}>
          {showInboxPill && inboxCtx?.onOpen ? (
            <OrganizeInboxPill
              compact={compactInbox}
              count={inboxCtx.count}
              onPress={inboxCtx.onOpen}
              tone={tone}
            />
          ) : null}
          {rightAction && !collapsed ? rightAction : null}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  segmentContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    width: '100%',
  },
  segmentContainerTight: {
    gap: 5,
  },
  segmentContainerCollapsed: {
    width: 'auto',
  },
  deckHost: {
    height: DECK_HEIGHT,
    justifyContent: 'center',
    position: 'relative',
  },
  deckExpandedTrack: {
    borderRadius: radius.pill,
  },
  deckCard: {
    borderRadius: radius.pill,
    height: DECK_ITEM_HEIGHT,
    left: 0,
    overflow: 'hidden',
    position: 'absolute',
    top: 0,
    width: DECK_ITEM_WIDTH,
  },
  deckCardFront: {
    backgroundColor: glassSurfaceColors.activeFill,
    borderColor: 'rgba(255, 255, 255, 0.96)',
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    elevation: 5,
    ...(Platform.OS === 'ios'
      ? {
          shadowColor: '#0B1018',
          shadowOffset: { width: 2, height: 2 },
          shadowOpacity: 0.24,
          shadowRadius: 4,
        }
      : null),
  },
  deckCardInactive: {
    backgroundColor: 'transparent',
    elevation: 0,
  },
  deckCardFoldedShell: {
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth * 1.5,
    overflow: 'hidden',
  },
  deckCardMiddleShell: {
    backgroundColor: 'rgba(26, 33, 46, 0.78)',
    borderColor: 'rgba(255, 255, 255, 0.42)',
  },
  deckCardBackShell: {
    backgroundColor: 'rgba(14, 18, 28, 0.66)',
    borderColor: 'rgba(255, 255, 255, 0.26)',
  },
  deckExpandHitOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 4,
  },
  deckCardPressable: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  deckCardInner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4, // Tight pill spacing inside 62dp compact glass card
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  segmentGroup: {
    flexDirection: 'row',
    flexShrink: 0,
    alignItems: 'center',
    backgroundColor: protoColors.surfaceContainerLow,
    padding: 2,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(196,199,199,0.25)', // outline-variant/25
  },
  segmentGroupGlass: {
    borderRadius: radius.pill,
    padding: 3, // Optical padding inside smoked glass capsule track
  },
  segmentBtn: {
    flexDirection: 'row',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 6,
    gap: 5,
  },
  segmentBtnGlass: {
    borderRadius: radius.pill,
    height: 28,
    paddingHorizontal: 9.5, // Balances pill curvature with compact 3-tab width on 360dp screens
  },
  segmentBtnTight: {
    gap: 3, // Keeps all 3 Chinese segment titles untruncated alongside inbox pill + rightAction on 360dp phones
    paddingHorizontal: 7,
  },
  segmentBtnCollapsed: {
    paddingHorizontal: 8,
  },
  segmentBtnActive: {
    backgroundColor: protoColors.surfaceContainerLowest,
  },
  segmentBtnActiveGlass: {
    backgroundColor: glassSurfaceColors.activeFill,
  },
  segmentText: {
    fontFamily: typography.family.base,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.66,
    color: protoColors.secondary,
    fontWeight: '600',
  },
  segmentTextGlass: {
    color: glassSurfaceColors.idleText,
  },
  segmentTextActive: {
    color: protoColors.primary,
  },
  segmentTextActiveGlass: {
    color: glassSurfaceColors.activeText,
  },
  segmentRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    gap: 6,
  },
  segmentRightTight: {
    gap: 4,
  },
  inboxPill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 28,
    justifyContent: 'center',
    paddingHorizontal: 9,
  },
  inboxPillCompact: {
    gap: 2.5,
    paddingHorizontal: 6,
  },
  inboxPillDefault: {
    backgroundColor: 'rgba(24, 24, 27, 0.04)',
    borderColor: 'rgba(24, 24, 27, 0.14)',
  },
  inboxPillGlass: {
    backgroundColor: 'rgba(18, 20, 26, 0.42)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  inboxPillQuiet: {
    opacity: 0.72,
  },
  inboxPillPressed: {
    opacity: 0.58,
  },
  inboxPillLabel: {
    ...typography.createControlLabelStyle(11),
    color: protoColors.onSurface,
    fontFamily: typography.family.sansMedium,
  },
  inboxPillLabelGlass: {
    color: 'rgba(244, 244, 242, 0.88)',
  },
  inboxPillCount: {
    color: protoColors.primary,
    fontFamily: typography.family.mono,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  inboxPillCountGlass: {
    color: 'rgba(244, 244, 242, 0.92)',
  },
  inboxPillQuietText: {
    color: protoColors.outline,
  },
  inboxPillQuietTextGlass: {
    color: 'rgba(244, 244, 242, 0.54)',
  },
});

