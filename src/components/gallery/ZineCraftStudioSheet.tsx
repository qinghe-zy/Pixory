import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { memo, useId, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, Line, LinearGradient as SvgLinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { radius, spacing, typography } from '../../design/tokens';
import type { PostcardCraftBorderId } from '../../utils/postcardBorderRegistry';
import {
  DEFAULT_ZINE_PHYSICAL_CRAFT,
  matchCraftPresetId,
  resolveAvailableAmbientLights,
  resolveLayoutCraftCapabilities,
  ZINE_AMBIENT_LIGHT_OPTIONS,
  ZINE_CRAFT_PRESETS,
  ZINE_FINISH_CRAFT_OPTIONS,
  ZINE_FRAME_MOUNT_OPTIONS,
  ZINE_PAPER_TEXTURE_OPTIONS,
  type LayoutCraftContext,
  type ZineActiveFinishCraftId,
  type ZineActiveFrameMountId,
  type ZineActivePaperTextureId,
  type ZineAmbientLightId,
  type ZineCraftPresetSpec,
  type ZinePhysicalCraftConfig,
} from '../../utils/zinePhysicalCraft';
import { InWindowModal } from '../InWindowModal';
import { PersonalStealthCurtain } from '../PersonalStealthCurtain';
import type { PixorySpace } from '../../database';

export interface ZineCraftStudioSheetProps {
  visible: boolean;
  space?: PixorySpace;
  craftConfig: ZinePhysicalCraftConfig;
  /** Optional active postcard craft border for mutual-exclusion guards. */
  activeBorderId?: PostcardCraftBorderId | null;
  /** Current spread/export layout context for layout-aware mount adaptation & context-gated toggles. */
  layoutContext?: LayoutCraftContext;
  /** True only when Skia SkSL RuntimeEffect is live. */
  skiaEffectAvailable?: boolean;
  /** Shows the monograph cover vellum interleaf toggle (strictly gated to cover pages). */
  showVellumToggle?: boolean;
  /** Shows the hardcover dual-spread spine gutter toggle (strictly gated to dual spread contexts). */
  showBookGutterToggle?: boolean;
  /** Darkroom palette for Postcard modal vs paper-adaptive palette for Zine reader. */
  variant?: 'darkroom' | 'light' | 'dark';
  onChangeCraftConfig: (next: ZinePhysicalCraftConfig) => void;
  onClose: () => void;
}

type StudioTabId = 'paper' | 'mount' | 'finish';

const STUDIO_TABS: ReadonlyArray<{ id: StudioTabId; label: string }> = [
  { id: 'paper', label: '纸质' },
  { id: 'mount', label: '装裱' },
  { id: 'finish', label: '光影与装帧' },
];

const CONTROL_LABEL_11 = typography.createControlLabelStyle(11);
const CONTROL_LABEL_12 = typography.createControlLabelStyle(12);
const CONTROL_LABEL_13 = typography.createControlLabelStyle(13);

/** Miniature paper swatch preview illustrating the tactile fiber character of each of the 4 curated papers. */
const PaperMiniGlyph = memo(function PaperMiniGlyph({
  id,
  isDark,
  ink,
}: {
  id: ZineActivePaperTextureId;
  isDark: boolean;
  ink: string;
}) {
  const paperFill = isDark ? '#202228' : '#F8F5EE';
  const strokeCol = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(24,22,19,0.16)';
  return (
    <Svg height={28} viewBox="0 0 44 28" width={44}>
      <Rect fill={paperFill} height={26} rx={3} stroke={strokeCol} strokeWidth={0.8} width={42} x={1} y={1} />
      {id === 'cotton-fiber' ? (
        <>
          <Circle cx={10} cy={9} fill={ink} fillOpacity={0.28} r={0.8} />
          <Circle cx={22} cy={7} fill={ink} fillOpacity={0.22} r={0.7} />
          <Circle cx={33} cy={12} fill={ink} fillOpacity={0.28} r={0.8} />
          <Circle cx={15} cy={19} fill={ink} fillOpacity={0.24} r={0.75} />
          <Circle cx={29} cy={21} fill={ink} fillOpacity={0.26} r={0.8} />
          <Line stroke={ink} strokeOpacity={0.22} strokeWidth={0.7} x1={7} x2={16} y1={14} y2={15.2} />
          <Line stroke={ink} strokeOpacity={0.2} strokeWidth={0.7} x1={26} x2={36} y1={16.5} y2={15.4} />
        </>
      ) : null}
      {id === 'unryu-washi' ? (
        <>
          <Path d="M6 10 Q18 6 30 12 T40 9" fill="none" stroke={ink} strokeLinecap="round" strokeOpacity={0.34} strokeWidth={0.85} />
          <Path d="M8 20 Q20 24 34 18" fill="none" stroke={ink} strokeLinecap="round" strokeOpacity={0.26} strokeWidth={0.75} />
          <Path d="M25 4 Q23 14 27 24" fill="none" stroke={isDark ? '#FFFFFF' : '#FFFFFF'} strokeLinecap="round" strokeOpacity={isDark ? 0.24 : 0.72} strokeWidth={0.9} />
        </>
      ) : null}
      {id === 'baryta-silver' ? (
        <>
          <Rect fill={isDark ? '#14161B' : '#262930'} height={22} rx={2} width={38} x={3} y={3} />
          <Circle cx={11} cy={9} fill="#E6ECF2" fillOpacity={0.38} r={0.75} />
          <Circle cx={19} cy={15} fill="#E6ECF2" fillOpacity={0.28} r={0.7} />
          <Circle cx={28} cy={10} fill="#E6ECF2" fillOpacity={0.42} r={0.75} />
          <Circle cx={33} cy={19} fill="#E6ECF2" fillOpacity={0.34} r={0.75} />
          <Circle cx={15} cy={20} fill="#E6ECF2" fillOpacity={0.32} r={0.7} />
        </>
      ) : null}
    </Svg>
  );
});

/** Miniature geometric wireframe illustrating the exact physical mounting architecture of each of the 5 mounts. */
const MountMiniGlyph = memo(function MountMiniGlyph({
  id,
  isDark,
  ink,
}: {
  id: ZineActiveFrameMountId;
  isDark: boolean;
  ink: string;
}) {
  const artFill = isDark ? 'rgba(244,244,242,0.20)' : 'rgba(24,22,19,0.14)';
  const matFill = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(24,22,19,0.05)';
  return (
    <Svg height={28} viewBox="0 0 36 28" width={36}>
      {id === 'none' ? (
        <Rect fill={artFill} height={20} rx={1} width={26} x={5} y={4} />
      ) : null}
      {id === 'gallery-float' ? (
        <>
          <Rect fill="#000000" fillOpacity={isDark ? 0.45 : 0.2} height={18} rx={1.5} width={24} x={6} y={7} />
          <Rect fill={artFill} height={18} rx={1.5} stroke={ink} strokeOpacity={0.32} strokeWidth={0.7} width={24} x={6} y={3.5} />
        </>
      ) : null}
      {id === 'passe-partout' ? (
        <>
          <Rect fill={matFill} height={24} rx={1.5} stroke={ink} strokeOpacity={0.36} strokeWidth={0.8} width={30} x={3} y={2} />
          <Rect fill={artFill} height={14} stroke={ink} strokeOpacity={0.55} strokeWidth={0.9} width={18} x={9} y={7} />
        </>
      ) : null}
      {id === 'plate-mark' ? (
        <>
          <Rect fill="none" height={24} rx={1} stroke={ink} strokeOpacity={0.36} strokeWidth={0.9} width={30} x={3} y={2} />
          <Rect fill="none" height={22} rx={1} stroke={isDark ? '#FFFFFF' : '#FFFFFF'} strokeOpacity={isDark ? 0.16 : 0.65} strokeWidth={0.7} width={28} x={4} y={3} />
          <Rect fill={artFill} height={14} rx={1} width={20} x={8} y={7} />
        </>
      ) : null}
      {id === 'archival-corners' ? (
        <>
          <Rect fill={artFill} height={20} rx={1} width={26} x={5} y={4} />
          <Path d="M5 4 L11 4 L5 10 Z" fill={ink} fillOpacity={0.62} />
          <Path d="M31 4 L25 4 L31 10 Z" fill={ink} fillOpacity={0.62} />
          <Path d="M5 24 L11 24 L5 18 Z" fill={ink} fillOpacity={0.62} />
          <Path d="M31 24 L25 24 L31 18 Z" fill={ink} fillOpacity={0.62} />
        </>
      ) : null}
    </Svg>
  );
});

/** Metallic / blind-deboss circular medallion preview for the 4 in-place print finishes. */
const FinishSwatchDot = memo(function FinishSwatchDot({
  id,
  isDark,
  inkMuted,
}: {
  id: ZineActiveFinishCraftId;
  isDark: boolean;
  inkMuted: string;
}) {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9]/g, '');
  if (id === 'none') {
    return (
      <Svg height={16} viewBox="0 0 16 16" width={16}>
        <Circle cx={8} cy={8} fill="none" r={6} stroke={inkMuted} strokeWidth={1} />
        <Line stroke={inkMuted} strokeWidth={1} x1={4} x2={12} y1={12} y2={4} />
      </Svg>
    );
  }
  if (id === 'blind-deboss') {
    return (
      <Svg height={16} viewBox="0 0 16 16" width={16}>
        <Circle cx={8.4} cy={8.4} fill="none" r={5.8} stroke={isDark ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.85)'} strokeWidth={1.2} />
        <Circle cx={7.6} cy={7.6} fill="none" r={5.8} stroke={isDark ? 'rgba(0,0,0,0.68)' : 'rgba(24,22,19,0.34)'} strokeWidth={1.2} />
      </Svg>
    );
  }
  const gradId = `${id === 'foil-champagne' ? 'foilChamp' : 'foilPewter'}_${safeId}`;
  const c0 = id === 'foil-champagne' ? '#B48D44' : '#536073';
  const c1 = id === 'foil-champagne' ? '#F8E4B0' : '#DCE7F4';
  const c2 = id === 'foil-champagne' ? '#C7A056' : '#8594A8';
  return (
    <Svg height={16} viewBox="0 0 16 16" width={16}>
      <Defs>
        <SvgLinearGradient id={gradId} x1="0" x2="1" y1="0" y2="1">
          <Stop offset="0" stopColor={c0} />
          <Stop offset="0.45" stopColor={c1} />
          <Stop offset="1" stopColor={c2} />
        </SvgLinearGradient>
      </Defs>
      <Circle cx={8} cy={8} fill={`url(#${gradId})`} r={6.4} />
    </Svg>
  );
});

/**
 * Compact, translucent live-preview Craft Studio Drawer (<= 34% screen height):
 * - Zero blackout scrim blocking the live artwork above.
 * - Top 4-preset quick recipe bar + 3 focused Tabs (`纸质` / `装裱` / `光影与装帧`).
 * - Equal-width visual mini-card grids (zero jagged flexWrap pill clouds).
 * - Context-aware: disables incompatible mounts with a 1-line whisper and only displays
 *   `封面硫酸纸` on cover pages & `精装书脊` in dual-spread contexts.
 */
export const ZineCraftStudioSheet = memo(function ZineCraftStudioSheet({
  visible,
  space = 'normal',
  craftConfig,
  activeBorderId = null,
  layoutContext,
  skiaEffectAvailable = false,
  showVellumToggle = false,
  showBookGutterToggle = false,
  variant = 'darkroom',
  onChangeCraftConfig,
  onClose,
}: ZineCraftStudioSheetProps) {
  const insets = useSafeAreaInsets();
  const [activeTab, setActiveTab] = useState<StudioTabId>('paper');

  const mergedContext = useMemo<LayoutCraftContext>(
    () => ({
      ...layoutContext,
      borderId: layoutContext?.borderId ?? activeBorderId,
    }),
    [activeBorderId, layoutContext],
  );

  const craftCaps = useMemo(
    () => resolveLayoutCraftCapabilities(craftConfig.frameMount, mergedContext),
    [craftConfig.frameMount, mergedContext],
  );

  const activePresetId = useMemo(() => matchCraftPresetId(craftConfig), [craftConfig]);

  if (!visible) return null;

  const isDarkUi = variant !== 'light';
  const sheetBg = variant === 'light' ? 'rgba(250, 247, 241, 0.98)' : 'rgba(22, 23, 27, 0.97)';
  const borderCol = isDarkUi ? 'rgba(255, 255, 255, 0.13)' : 'rgba(23, 22, 20, 0.11)';
  const inkPrimary = isDarkUi ? '#F4F4F2' : '#171614';
  const inkMuted = isDarkUi ? 'rgba(244, 244, 242, 0.56)' : '#77726A';
  const cardBg = isDarkUi ? 'rgba(255, 255, 255, 0.055)' : 'rgba(23, 22, 20, 0.038)';
  const cardActiveBg = isDarkUi ? 'rgba(244, 244, 242, 0.14)' : 'rgba(23, 22, 20, 0.085)';
  const activeBorder = isDarkUi ? '#F4F4F2' : '#171614';
  const pillActiveBg = isDarkUi ? '#F4F4F2' : '#171614';
  const pillActiveInk = isDarkUi ? '#141517' : '#F8F5EE';

  const allowedAmbientIds = resolveAvailableAmbientLights(skiaEffectAvailable);
  const visibleAmbientOptions = ZINE_AMBIENT_LIGHT_OPTIONS.filter((opt) =>
    allowedAmbientIds.includes(opt.id),
  );

  const canShowVellum = showVellumToggle && (mergedContext.isCoverPage ?? false);
  const canShowBookGutter = showBookGutterToggle || Boolean(mergedContext.isDualSpread);

  const hasCustomCraft =
    craftConfig.paperTexture !== DEFAULT_ZINE_PHYSICAL_CRAFT.paperTexture ||
    craftConfig.frameMount !== DEFAULT_ZINE_PHYSICAL_CRAFT.frameMount ||
    craftConfig.finishCraft !== DEFAULT_ZINE_PHYSICAL_CRAFT.finishCraft ||
    craftConfig.ambientLight !== DEFAULT_ZINE_PHYSICAL_CRAFT.ambientLight ||
    (canShowBookGutter && craftConfig.bookGutter !== DEFAULT_ZINE_PHYSICAL_CRAFT.bookGutter) ||
    (canShowVellum && craftConfig.vellumInterleaf !== DEFAULT_ZINE_PHYSICAL_CRAFT.vellumInterleaf);

  const tabHasActive: Record<StudioTabId, boolean> = {
    paper: craftConfig.paperTexture !== 'none',
    mount: craftConfig.frameMount !== 'none',
    finish:
      craftConfig.finishCraft !== 'none' ||
      craftConfig.ambientLight !== 'none' ||
      (canShowVellum && craftConfig.vellumInterleaf) ||
      (canShowBookGutter && craftConfig.bookGutter),
  };

  const handleApplyPreset = (preset: ZineCraftPresetSpec) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onChangeCraftConfig({
      ...craftConfig,
      ...preset.patch,
    });
  };

  const handleSelectTexture = (paperTexture: ZineActivePaperTextureId) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onChangeCraftConfig({ ...craftConfig, paperTexture });
  };

  const handleSelectMount = (frameMount: ZineActiveFrameMountId) => {
    if (craftCaps.mountModes[frameMount] === 'unsupported') {
      return;
    }
    void Haptics.selectionAsync().catch(() => undefined);
    onChangeCraftConfig({ ...craftConfig, frameMount });
  };

  const handleSelectFinish = (finishCraft: ZineActiveFinishCraftId) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onChangeCraftConfig({ ...craftConfig, finishCraft });
  };

  const handleSelectAmbient = (ambientLight: ZineAmbientLightId) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onChangeCraftConfig({ ...craftConfig, ambientLight });
  };

  const handleToggleVellum = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    onChangeCraftConfig({ ...craftConfig, vellumInterleaf: !craftConfig.vellumInterleaf });
  };

  const handleToggleBookGutter = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    onChangeCraftConfig({ ...craftConfig, bookGutter: !craftConfig.bookGutter });
  };

  const handleReset = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    onChangeCraftConfig({ ...DEFAULT_ZINE_PHYSICAL_CRAFT });
  };

  return (
    <InWindowModal animationType="fade" onRequestClose={onClose} overlayOrder={54} transparent visible={visible}>
      <View pointerEvents="box-none" style={styles.backdropHost}>
        <PersonalStealthCurtain space={space} />
        {/* Pure transparent upper tap zone so the live lifted monograph stays 100% crisp & unobscured */}
        <Pressable
          accessibilityLabel="收起纸艺工坊"
          onPress={onClose}
          style={styles.transparentDismissArea}
        />

        <View
          style={[
            styles.studioDrawer,
            {
              backgroundColor: sheetBg,
              borderColor: borderCol,
              paddingBottom: Math.max(14, insets.bottom + 10),
            },
          ]}
        >
          {/* Row 1: Compact minimalist studio header */}
          <View style={styles.headerRow}>
            <Text style={[styles.studioTitle, { color: inkPrimary }]}>纸艺工坊</Text>
            <View style={styles.headerActions}>
              {hasCustomCraft ? (
                <Pressable
                  accessibilityLabel="还原纯净无纹无框"
                  hitSlop={8}
                  onPress={handleReset}
                  style={({ pressed }) => [
                    styles.headerPillBtn,
                    { borderColor: borderCol },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.headerPillText, { color: inkMuted }]}>还原纯净</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityLabel="完成并收起纸艺工坊"
                hitSlop={8}
                onPress={onClose}
                style={({ pressed }) => [
                  styles.headerPillBtn,
                  { backgroundColor: pillActiveBg, borderColor: pillActiveBg },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.headerPillText, { color: pillActiveInk }]}>完成</Text>
              </Pressable>
            </View>
          </View>

          {/* Row 2: 4 equal-width curated one-tap studio recipes */}
          <View style={styles.presetRow}>
            {ZINE_CRAFT_PRESETS.map((preset) => {
              const selected = activePresetId === preset.id;
              return (
                <Pressable
                  accessibilityLabel={`预设：${preset.label}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={preset.id}
                  onPress={() => handleApplyPreset(preset)}
                  style={({ pressed }) => [
                    styles.presetBtn,
                    {
                      backgroundColor: selected ? pillActiveBg : cardBg,
                      borderColor: selected ? pillActiveBg : borderCol,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.presetText, { color: selected ? pillActiveInk : inkPrimary }]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Contextual adaptation whisper ONLY when current page layout adapts/skips selected mount */}
          {craftCaps.contextHint ? (
            <View style={[styles.contextNoticeRow, { backgroundColor: cardBg }]}>
              <Ionicons color={inkMuted} name="information-circle-outline" size={12} />
              <Text numberOfLines={1} style={[styles.contextNoticeText, { color: inkMuted }]}>
                {craftCaps.contextHint}
              </Text>
            </View>
          ) : null}

          {/* Row 3: 3-Tab fine-rule segmented control */}
          <View style={[styles.tabBar, { borderBottomColor: borderCol }]}>
            {STUDIO_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  key={tab.id}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setActiveTab(tab.id);
                  }}
                  style={styles.tabBtn}
                >
                  <View style={styles.tabLabelWrap}>
                    <Text
                      style={[
                        styles.tabText,
                        { color: active ? inkPrimary : inkMuted },
                        active && styles.tabTextActive,
                      ]}
                    >
                      {tab.label}
                    </Text>
                    {tabHasActive[tab.id] ? (
                      <View style={[styles.tabActiveDot, { backgroundColor: active ? inkPrimary : inkMuted }]} />
                    ) : null}
                  </View>
                  <View
                    style={[
                      styles.tabUnderline,
                      { backgroundColor: active ? activeBorder : 'transparent' },
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>

          {/* Row 4: Focused single-dimension visual card grid */}
          {activeTab === 'paper' ? (
            <View style={styles.visualGrid}>
              {ZINE_PAPER_TEXTURE_OPTIONS.map((opt) => {
                const selected = craftConfig.paperTexture === opt.id;
                return (
                  <Pressable
                    accessibilityLabel={`特种纸纹：${opt.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={opt.id}
                    onPress={() => handleSelectTexture(opt.id)}
                    style={({ pressed }) => [
                      styles.visualCard,
                      {
                        backgroundColor: selected ? cardActiveBg : cardBg,
                        borderColor: selected ? activeBorder : borderCol,
                      },
                      pressed && styles.pressed,
                    ]}
                  >
                    <PaperMiniGlyph id={opt.id} ink={inkPrimary} isDark={isDarkUi} />
                    <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.visualCardLabel, { color: inkPrimary }]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : activeTab === 'mount' ? (
            <View style={styles.visualGrid}>
              {ZINE_FRAME_MOUNT_OPTIONS.map((opt) => {
                const supported = craftCaps.mountModes[opt.id] !== 'unsupported';
                const selected = craftConfig.frameMount === opt.id && supported;
                return (
                  <Pressable
                    accessibilityLabel={`装裱框型：${opt.label}`}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !supported, selected }}
                    disabled={!supported}
                    key={opt.id}
                    onPress={() => handleSelectMount(opt.id)}
                    style={({ pressed }) => [
                      styles.visualCardCompact,
                      {
                        backgroundColor: selected ? cardActiveBg : cardBg,
                        borderColor: selected ? activeBorder : borderCol,
                        opacity: supported ? 1 : 0.34,
                      },
                      pressed && supported && styles.pressed,
                    ]}
                  >
                    <MountMiniGlyph id={opt.id} ink={inkPrimary} isDark={isDarkUi} />
                    <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.visualCardLabelCompact, { color: inkPrimary }]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <View style={styles.finishStack}>
              {/* 3 equal-width ambient light cards */}
              <View style={styles.equalRow}>
                {visibleAmbientOptions.map((opt) => {
                  const selected = craftConfig.ambientLight === opt.id;
                  const iconName =
                    opt.id === 'gallery-spot'
                      ? 'flashlight-outline'
                      : opt.id === 'komorebi'
                        ? 'partly-sunny-outline'
                        : 'sunny-outline';
                  return (
                    <Pressable
                      accessibilityLabel={`展厅光线：${opt.label}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      key={opt.id}
                      onPress={() => handleSelectAmbient(opt.id)}
                      style={({ pressed }) => [
                        styles.compactOptionCard,
                        {
                          backgroundColor: selected ? cardActiveBg : cardBg,
                          borderColor: selected ? activeBorder : borderCol,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Ionicons color={selected ? inkPrimary : inkMuted} name={iconName} size={14} />
                      <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.compactOptionText, { color: inkPrimary }]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* 4 equal-width in-place typographic foil / blind-deboss cards */}
              <View style={styles.equalRow}>
                {ZINE_FINISH_CRAFT_OPTIONS.map((opt) => {
                  const selected = craftConfig.finishCraft === opt.id;
                  return (
                    <Pressable
                      accessibilityLabel={`典藏印艺：${opt.label}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      key={opt.id}
                      onPress={() => handleSelectFinish(opt.id)}
                      style={({ pressed }) => [
                        styles.compactOptionCard,
                        {
                          backgroundColor: selected ? cardActiveBg : cardBg,
                          borderColor: selected ? activeBorder : borderCol,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <FinishSwatchDot id={opt.id} inkMuted={inkMuted} isDark={isDarkUi} />
                      <Text allowFontScaling={false} maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.compactOptionText, { color: inkPrimary }]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Context-gated binding switches (strictly shown ONLY where physically applicable!) */}
              {canShowVellum || canShowBookGutter ? (
                <View style={styles.equalRow}>
                  {canShowVellum ? (
                    <Pressable
                      accessibilityLabel="封面硫酸纸覆页开关"
                      accessibilityRole="switch"
                      accessibilityState={{ checked: craftConfig.vellumInterleaf }}
                      onPress={handleToggleVellum}
                      style={({ pressed }) => [
                        styles.contextSwitchRow,
                        {
                          backgroundColor: craftConfig.vellumInterleaf ? cardActiveBg : cardBg,
                          borderColor: craftConfig.vellumInterleaf ? activeBorder : borderCol,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.compactOptionText, { color: inkPrimary }]}>封面硫酸纸</Text>
                      <Text style={[styles.switchStateText, { color: craftConfig.vellumInterleaf ? inkPrimary : inkMuted }]}>
                        {craftConfig.vellumInterleaf ? '开启' : '关闭'}
                      </Text>
                    </Pressable>
                  ) : null}
                  {canShowBookGutter ? (
                    <Pressable
                      accessibilityLabel="精装书脊折痕开关"
                      accessibilityRole="switch"
                      accessibilityState={{ checked: craftConfig.bookGutter }}
                      onPress={handleToggleBookGutter}
                      style={({ pressed }) => [
                        styles.contextSwitchRow,
                        {
                          backgroundColor: craftConfig.bookGutter ? cardActiveBg : cardBg,
                          borderColor: craftConfig.bookGutter ? activeBorder : borderCol,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.compactOptionText, { color: inkPrimary }]}>精装书脊</Text>
                      <Text style={[styles.switchStateText, { color: craftConfig.bookGutter ? inkPrimary : inkMuted }]}>
                        {craftConfig.bookGutter ? '开启' : '关闭'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          )}
        </View>
      </View>
    </InWindowModal>
  );
});

const styles = StyleSheet.create({
  backdropHost: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  transparentDismissArea: {
    flex: 1,
  },
  studioDrawer: {
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 30,
  },
  studioTitle: {
    ...CONTROL_LABEL_13,
    fontWeight: '600',
  },
  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
  },
  headerPillBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 26,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  headerPillText: {
    ...CONTROL_LABEL_11,
  },
  presetRow: {
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  presetBtn: {
    alignItems: 'center',
    borderRadius: radius.sm + 2,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 30,
    justifyContent: 'center',
    paddingHorizontal: spacing[1],
  },
  presetText: {
    ...CONTROL_LABEL_11,
  },
  contextNoticeRow: {
    alignItems: 'center',
    borderRadius: radius.xs + 2,
    flexDirection: 'row',
    gap: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: 5,
  },
  contextNoticeText: {
    ...CONTROL_LABEL_11,
    flex: 1,
    fontWeight: '400',
  },
  tabBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
  },
  tabBtn: {
    alignItems: 'center',
    flex: 1,
    paddingTop: spacing[1],
  },
  tabLabelWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    paddingBottom: spacing[1.5],
  },
  tabText: {
    ...CONTROL_LABEL_12,
    fontWeight: '400',
  },
  tabTextActive: {
    fontWeight: '600',
  },
  tabActiveDot: {
    borderRadius: 99,
    height: 4,
    width: 4,
  },
  tabUnderline: {
    height: 1.5,
    width: 24,
  },
  visualGrid: {
    flexDirection: 'row',
    gap: spacing[1.5],
    paddingTop: spacing[1],
  },
  visualCard: {
    alignItems: 'center',
    borderRadius: radius.sm + 2,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: spacing[1.5],
    paddingHorizontal: spacing[1],
    paddingVertical: spacing[2],
  },
  visualCardCompact: {
    alignItems: 'center',
    borderRadius: radius.sm + 2,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: spacing[1.5],
    paddingHorizontal: 3, // Tight 5-column horizontal budget so labels stay single-line on 360dp phones
    paddingVertical: spacing[2],
  },
  visualCardLabel: {
    ...CONTROL_LABEL_11,
  },
  visualCardLabelCompact: {
    ...typography.createControlLabelStyle(10.5),
  },
  finishStack: {
    gap: spacing[2],
    paddingTop: spacing[1],
  },
  equalRow: {
    flexDirection: 'row',
    gap: spacing[1.5],
  },
  compactOptionCard: {
    alignItems: 'center',
    borderRadius: radius.sm + 2,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: spacing[1],
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: spacing[1],
    paddingVertical: spacing[1.5],
  },
  compactOptionText: {
    ...CONTROL_LABEL_11,
  },
  contextSwitchRow: {
    alignItems: 'center',
    borderRadius: radius.sm + 2,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 36,
    paddingHorizontal: spacing[3],
  },
  switchStateText: {
    ...CONTROL_LABEL_11,
  },
  pressed: {
    opacity: 0.72,
  },
});
