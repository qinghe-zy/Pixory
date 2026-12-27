import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SettingsScaffold } from '../components/settings/SettingsScaffold';
import { RegenerateIcon } from '../components/ai/AiMessageActionIcons';
import type {
  PixorySpace,
  TypographyGear,
} from '../database';
import { colors, rhythm, spacing, typography } from '../design/tokens';
import { calculateContrastingTextColor } from '../im/theme/imTheme';
import {
  AI_CHAT_FONT_SIZE_CONFIGS,
  AI_CHAT_LETTER_SPACING_CONFIGS,
  AI_CHAT_LINE_HEIGHT_CONFIGS,
  AI_CHAT_PARAGRAPH_SPACING_CONFIGS,
  useChatAppearancePreferences,
  useChatTypographyPreferences,
  useProfileInfoPreferences,
} from '../services/aiChatPreferences';

interface ChatAppearanceSettingsScreenProps {
  onBack: () => void;
  space: PixorySpace;
}

function normalizeHexColor(input: string): string | null {
  const trimmed = input.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(withHash)) {
    return withHash.toUpperCase();
  }
  return null;
}

const PRESET_COLOR_SWATCHES = [
  { label: '经典草绿', hex: '#95EC69', textHex: '#000000' },
  { label: '纯净白', hex: '#FFFFFF', textHex: '#0F172A' },
  { label: '经典浅灰', hex: '#F1F5F9', textHex: '#0F172A' },
  { label: '冰川雾蓝', hex: '#DCEBFA', textHex: '#1E3A8A' },
  { label: '薰衣草紫', hex: '#EDE9FE', textHex: '#5B21B6' },
  { label: '薄荷淡青', hex: '#D1FAE5', textHex: '#065F46' },
  { label: '暖阳淡橙', hex: '#FFEDD5', textHex: '#9A3412' },
] as const;

const PRESET_AI_COLOR_SWATCHES = [
  { label: '纯净白', hex: '#FFFFFF', textHex: '#0F172A' },
  { label: '经典浅灰', hex: '#F1F5F9', textHex: '#0F172A' },
  { label: '冰川雾蓝', hex: '#DCEBFA', textHex: '#1E3A8A' },
  { label: '薰衣草紫', hex: '#EDE9FE', textHex: '#5B21B6' },
  { label: '薄荷淡青', hex: '#D1FAE5', textHex: '#065F46' },
  { label: '暖阳淡橙', hex: '#FFEDD5', textHex: '#9A3412' },
  { label: '水墨玄黑', hex: '#26282B', textHex: '#FFFFFF' },
] as const;

const TYPOGRAPHY_GEAR_KEYS: readonly TypographyGear[] = [
  'gear_1',
  'gear_2',
  'gear_3',
  'gear_4',
  'gear_5',
] as const;

const TYPOGRAPHY_GLOBAL_GEAR_META: Record<
  TypographyGear,
  { label: string; sub: string }
> = {
  gear_1: { label: '紧致', sub: '13.5px' },
  gear_2: { label: '标准', sub: '15px·默认' },
  gear_3: { label: '适中', sub: '16px' },
  gear_4: { label: '舒适', sub: '17.5px' },
  gear_5: { label: '宽裕', sub: '19px' },
};

const GEAR_LABELS: Record<TypographyGear, string> = {
  gear_1: '1档',
  gear_2: '2档·默认',
  gear_3: '3档',
  gear_4: '4档',
  gear_5: '5档',
};

/** 触控滑杆组件 */
function TouchSlider({
  min,
  max,
  value,
  onChange,
  landmarks,
}: {
  min: number;
  max: number;
  value: number;
  onChange: (val: number) => void;
  landmarks: { value: number; label: string }[];
}) {
  const [trackWidth, setTrackWidth] = useState(240);
  const trackRef = useRef<View>(null);

  const calculateValueFromPageX = useCallback(
    (pageX: number) => {
      trackRef.current?.measure((_x, _y, width, _height, pageXOffset) => {
        if (width <= 0) return;
        const relativeX = Math.max(0, Math.min(width, pageX - pageXOffset));
        const ratio = relativeX / width;
        const nextVal = Math.round(min + ratio * (max - min));
        onChange(nextVal);
      });
    },
    [min, max, onChange]
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          calculateValueFromPageX(evt.nativeEvent.pageX);
        },
        onPanResponderMove: (evt) => {
          calculateValueFromPageX(evt.nativeEvent.pageX);
        },
      }),
    [calculateValueFromPageX]
  );

  const fillPercentage = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));

  return (
    <View style={styles.sliderContainer}>
      <View
        accessibilityLabel="滑杆调节"
        accessibilityRole="adjustable"
        accessibilityValue={{ min, max, now: value }}
        ref={trackRef}
        style={styles.sliderTrack}
        onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
        {...panResponder.panHandlers}
      >
        <View style={[styles.sliderFill, { width: `${fillPercentage}%` }]} />
        <View
          style={[
            styles.sliderThumb,
            { left: Math.max(0, Math.min(trackWidth - 24, (fillPercentage / 100) * trackWidth - 12)) },
          ]}
        />
      </View>

      {/* 地标快捷选择 */}
      <View style={styles.landmarkRow}>
        {landmarks.map((mark) => {
          const isSelected = value === mark.value;
          return (
            <Pressable
              accessibilityLabel={`${mark.label}快捷选择`}
              accessibilityRole="button"
              hitSlop={6}
              key={mark.value}
              onPress={() => onChange(mark.value)}
              style={[
                styles.landmarkPill,
                isSelected ? styles.landmarkPillActive : styles.landmarkPillInactive,
              ]}
            >
              <Text
                style={[
                  styles.landmarkPillText,
                  isSelected && styles.landmarkPillTextActive,
                ]}
              >
                {mark.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ChatAppearanceSettingsScreen({
  onBack,
  space,
}: ChatAppearanceSettingsScreenProps) {
  const insets = useSafeAreaInsets();
  const { avatarUri: profileAvatarUri } = useProfileInfoPreferences(space);
  const {
    avatarRadius,
    bubbleRadius,
    userBubbleColor,
    assistantBubbleColor,
    setChatAvatarRadius,
    setChatBubbleRadius,
    setChatUserBubbleColor,
    setChatAssistantBubbleColor,
  } = useChatAppearancePreferences(space);

  const {
    fontSizeGear,
    letterSpacingGear,
    lineHeightGear,
    paragraphSpacingGear,
    fontSize,
    letterSpacing,
    lineHeight,
    paragraphSpacing,
    updateTypographyGear,
    applyMasterTypographyGear,
  } = useChatTypographyPreferences(space);

  const [customHexInput, setCustomHexInput] = useState(userBubbleColor);
  const [customAiHexInput, setCustomAiHexInput] = useState(assistantBubbleColor || '#FFFFFF');
  const [isAppearanceExpanded, setIsAppearanceExpanded] = useState(true);
  const [isFineTuneExpanded, setIsFineTuneExpanded] = useState(false);
  const [previewStageMode, setPreviewStageMode] = useState<'companion' | 'workbench'>('companion');

  useEffect(() => {
    setCustomHexInput(userBubbleColor);
  }, [userBubbleColor]);

  useEffect(() => {
    setCustomAiHexInput(assistantBubbleColor || '#FFFFFF');
  }, [assistantBubbleColor]);

  // 判定当前是否所有排版项处于同一全局档位
  const currentGlobalGear: TypographyGear | null = useMemo(() => {
    if (
      fontSizeGear === lineHeightGear &&
      fontSizeGear === letterSpacingGear &&
      fontSizeGear === paragraphSpacingGear
    ) {
      return fontSizeGear;
    }
    return null;
  }, [fontSizeGear, letterSpacingGear, lineHeightGear, paragraphSpacingGear]);

  const handleApplyGlobalGear = (gear: TypographyGear) => {
    applyMasterTypographyGear(gear);
  };

  const handleResetTypography = () => {
    applyMasterTypographyGear('gear_2');
  };

  // 气泡圆角地标提示
  const getBubbleRadiusHint = (r: number) => {
    if (r === 0) return '0dp · 方角硬朗';
    if (r === 4) return '4dp · 经典微弧';
    if (r === 8) return '8dp · 利落微弧';
    if (r === 12) return '12dp · 微圆 (箭头临界)';
    if (r === 18) return '18dp · 饱满圆润 (隐藏箭头)';
    if (r === 24) return '24dp · 胶囊曲率 (隐藏箭头)';
    if (r > 12) return `${r}dp · (隐藏箭头)`;
    return `${r}dp`;
  };

  // 头像圆角地标提示
  const getAvatarRadiusHint = (r: number) => {
    if (r === 0) return '0dp · 方形硬朗';
    if (r === 6) return '6dp · 经典微圆';
    if (r === 12) return '12dp · 柔和圆角';
    if (r === 20) return '20dp · 纯圆';
    return `${r}dp`;
  };

  return (
    <SettingsScaffold
      alwaysShowHeaderSurface
      backgroundColor={colors.list.paperCanvas}
      bodyStyle={styles.scrollContent}
      onBack={onBack}
      scrollable={false}
      space={space}
      title="对话气泡与排版"
    >
      {/* 吸顶实时双模预览舞台：滚动下方滑块时始终可见，实时响应圆角、配色与段间距 */}
      <View style={styles.stickyPreviewHost}>
        <View style={styles.previewSection}>
          <View style={styles.previewHeaderRow}>
            <Text style={styles.sectionHeader}>拟真聊天预览视口</Text>
            <View style={styles.previewModeSwitch}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setPreviewStageMode('companion')}
                style={[
                  styles.previewModePill,
                  previewStageMode === 'companion' && styles.previewModePillActive,
                ]}
              >
                <Text
                  style={[
                    styles.previewModePillText,
                    previewStageMode === 'companion' && styles.previewModePillTextActive,
                  ]}
                >
                  伴聊气泡
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setPreviewStageMode('workbench')}
                style={[
                  styles.previewModePill,
                  previewStageMode === 'workbench' && styles.previewModePillActive,
                ]}
              >
                <Text
                  style={[
                    styles.previewModePillText,
                    previewStageMode === 'workbench' && styles.previewModePillTextActive,
                  ]}
                >
                  长聊工作台
                </Text>
              </Pressable>
            </View>
          </View>

          {previewStageMode === 'companion' ? (
            <View style={styles.previewCard}>
              {/* 消息 1：用户在上（右侧展示用户真实头像） */}
              <View style={styles.previewUserRow}>
                <View style={styles.previewBubbleWrap}>
                  {bubbleRadius <= 12 ? (
                    <View
                      style={[
                        styles.previewRightBeak,
                        {
                          borderLeftColor: userBubbleColor,
                        },
                      ]}
                    />
                  ) : null}
                  <View
                    style={[
                      styles.previewUserBubble,
                      {
                        backgroundColor: userBubbleColor,
                        borderRadius: bubbleRadius,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.previewUserText,
                        {
                          fontSize,
                          lineHeight,
                          letterSpacing,
                          color: calculateContrastingTextColor(userBubbleColor),
                        },
                      ]}
                    >
                      帮我整理今天新导入的照片素材。
                    </Text>
                  </View>
                </View>
                <View style={[styles.previewUserAvatar, { borderRadius: avatarRadius }]}>
                  {profileAvatarUri ? (
                    <Image
                      source={{ uri: profileAvatarUri }}
                      style={[styles.previewAvatarImage, { borderRadius: avatarRadius }]}
                    />
                  ) : (
                    <Ionicons color="#FFFFFF" name="person" size={17} />
                  )}
                </View>
              </View>

              {/* 消息 2：伴聊AI在下（回复 2 行，展示伴聊气泡颜色与圆角） */}
              <View style={styles.previewAssistantRow}>
                <Image
                  source={require('../../assets/ai_system_avatar.png')}
                  style={[
                    styles.previewAvatar,
                    { borderRadius: avatarRadius },
                  ]}
                />
                <View style={styles.previewAssistantBody}>
                  <Text style={styles.previewSenderName}>伴聊小依 (伴聊演示)</Text>
                  <View style={styles.previewBubbleWrapLeft}>
                    {bubbleRadius <= 12 ? (
                      <View
                        style={[
                          styles.previewLeftBeak,
                          {
                            borderRightColor: assistantBubbleColor || '#FFFFFF',
                          },
                        ]}
                      />
                    ) : null}
                    <View
                      style={[
                        styles.previewAssistantBubble,
                        {
                          backgroundColor: assistantBubbleColor || '#FFFFFF',
                          borderRadius: bubbleRadius,
                          borderColor:
                            (assistantBubbleColor || '#FFFFFF').toLowerCase() === '#ffffff'
                              ? colors.list.borderSubtle
                              : 'transparent',
                        },
                      ]}
                    >
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.previewAssistantText,
                          {
                            fontSize,
                            lineHeight,
                            letterSpacing,
                            color: calculateContrastingTextColor(assistantBubbleColor || '#FFFFFF'),
                          },
                        ]}
                      >
                        {"已为你按拍摄时间整理完毕，\n你可以随时在画板中查看或引用。"}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            </View>
          ) : (
            <View style={styles.previewCard}>
              <View style={styles.workbenchPreviewPromptPill}>
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: Math.max(12, fontSize - 1),
                    letterSpacing,
                    color: colors.list.inkBody,
                  }}
                >
                  提炼这组设定图的核心色彩层次与叙事线索
                </Text>
              </View>
              <View style={styles.workbenchPreviewDocBody}>
                <Text
                  numberOfLines={2}
                  style={{
                    fontSize,
                    lineHeight,
                    letterSpacing,
                    color: colors.list.inkPrimary,
                  }}
                >
                  第一段：画面以低饱和暖石灰铺底，局部暖陶色形成明确视觉焦点。
                </Text>
                <Text
                  numberOfLines={2}
                  style={{
                    fontSize,
                    lineHeight,
                    letterSpacing,
                    marginTop: paragraphSpacing,
                    color: colors.list.inkPrimary,
                  }}
                >
                  第二段：调节下方段间距、行高与字距时，此处双段排版将实时同步伸缩。
                </Text>
              </View>
            </View>
          )}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.controlsScrollContent,
          { paddingBottom: Math.max(32, insets.bottom + 24) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.controlsScroll}
      >
      <View style={styles.container}>
        {/* 气泡与头像风格定制（支持一键整体收起/展开） */}
        <View style={styles.categorySection}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionHeader}>气泡与头像外观定制</Text>
            <Pressable
              hitSlop={8}
              onPress={() => setIsAppearanceExpanded((prev) => !prev)}
              style={styles.expandToggleBtn}
            >
              <Text style={styles.expandToggleText}>
                {isAppearanceExpanded ? '收起外观' : '展开外观'}
              </Text>
              <Ionicons
                color={colors.list.inkPrimary}
                name={isAppearanceExpanded ? 'chevron-up' : 'chevron-down'}
                size={14}
              />
            </Pressable>
          </View>

          {isAppearanceExpanded ? (
            <View style={styles.insetCard}>
              {/* 1. 用户气泡颜色 */}
              <Text style={styles.subItemTitle}>用户气泡颜色</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.swatchesScroll}
              >
                {PRESET_COLOR_SWATCHES.map((swatch) => {
                  const isSelected =
                    userBubbleColor.toLowerCase() === swatch.hex.toLowerCase();
                  return (
                    <Pressable
                      key={swatch.hex}
                      onPress={() => {
                        setChatUserBubbleColor(swatch.hex);
                        setCustomHexInput(swatch.hex);
                      }}
                      style={[
                        styles.swatchItem,
                        isSelected && styles.swatchItemActive,
                      ]}
                    >
                      <View
                        style={[
                          styles.swatchCircle,
                          { backgroundColor: swatch.hex },
                          swatch.hex === '#FFFFFF' && styles.swatchCircleBorder,
                        ]}
                      >
                        {isSelected ? (
                          <Ionicons
                            color={swatch.textHex}
                            name="checkmark"
                            size={18}
                          />
                        ) : null}
                      </View>
                      <Text style={styles.swatchLabel}>{swatch.label}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <View style={styles.customColorRow}>
                <Text style={styles.customColorLabel}>自定义 Hex 色值：</Text>
                <TextInput
                  autoCapitalize="characters"
                  maxLength={9}
                  onChangeText={(text) => {
                    setCustomHexInput(text);
                    const valid = normalizeHexColor(text);
                    if (valid) {
                      setChatUserBubbleColor(valid);
                    }
                  }}
                  placeholder="#95EC69"
                  style={[
                    styles.customColorInput,
                    !normalizeHexColor(customHexInput) && customHexInput.length > 0 && styles.customColorInputError,
                  ]}
                  textAlignVertical="center"
                  value={customHexInput}
                />
                <View
                  style={[
                    styles.customColorPreviewDot,
                    { backgroundColor: normalizeHexColor(customHexInput) || 'transparent' },
                    normalizeHexColor(customHexInput) === '#FFFFFF' && styles.swatchCircleBorder,
                  ]}
                />
              </View>

              <View style={styles.innerDivider} />

              {/* 1b. AI伴聊气泡颜色 (仅对伴聊有效) */}
              <View style={styles.subHeaderRow}>
                <Text style={styles.subItemTitle}>AI气泡颜色</Text>
                <Text style={styles.subItemNotice}>仅伴聊有效</Text>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.swatchesScroll}
              >
                {PRESET_AI_COLOR_SWATCHES.map((swatch) => {
                  const isSelected =
                    (assistantBubbleColor || '#FFFFFF').toLowerCase() === swatch.hex.toLowerCase();
                  return (
                    <Pressable
                      key={swatch.hex}
                      onPress={() => {
                        setChatAssistantBubbleColor(swatch.hex);
                        setCustomAiHexInput(swatch.hex);
                      }}
                      style={[
                        styles.swatchItem,
                        isSelected && styles.swatchItemActive,
                      ]}
                    >
                      <View
                        style={[
                          styles.swatchCircle,
                          { backgroundColor: swatch.hex },
                          swatch.hex === '#FFFFFF' && styles.swatchCircleBorder,
                        ]}
                      >
                        {isSelected ? (
                          <Ionicons
                            color={swatch.textHex}
                            name="checkmark"
                            size={18}
                          />
                        ) : null}
                      </View>
                      <Text style={styles.swatchLabel}>{swatch.label}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <View style={styles.customColorRow}>
                <Text style={styles.customColorLabel}>自定义 Hex 色值：</Text>
                <TextInput
                  autoCapitalize="characters"
                  maxLength={9}
                  onChangeText={(text) => {
                    setCustomAiHexInput(text);
                    const valid = normalizeHexColor(text);
                    if (valid) {
                      setChatAssistantBubbleColor(valid);
                    }
                  }}
                  placeholder="#FFFFFF"
                  style={[
                    styles.customColorInput,
                    !normalizeHexColor(customAiHexInput) && customAiHexInput.length > 0 && styles.customColorInputError,
                  ]}
                  textAlignVertical="center"
                  value={customAiHexInput}
                />
                <View
                  style={[
                    styles.customColorPreviewDot,
                    { backgroundColor: normalizeHexColor(customAiHexInput) || 'transparent' },
                    normalizeHexColor(customAiHexInput) === '#FFFFFF' && styles.swatchCircleBorder,
                  ]}
                />
              </View>

              <View style={styles.innerDivider} />

              {/* 2. 气泡圆角 */}
              <View style={styles.subHeaderRow}>
                <Text style={styles.subItemTitle}>气泡圆角</Text>
                <Text style={styles.currentSpecValue}>
                  {getBubbleRadiusHint(bubbleRadius)}
                </Text>
              </View>
              <TouchSlider
                landmarks={[
                  { value: 0, label: '直角 0dp' },
                  { value: 4, label: '经典 4dp' },
                  { value: 8, label: '利落 8dp' },
                  { value: 12, label: '微圆 12dp' },
                  { value: 24, label: '胶囊 24dp' },
                ]}
                max={28}
                min={0}
                onChange={(val) => setChatBubbleRadius(val)}
                value={bubbleRadius}
              />

              <View style={styles.innerDivider} />

              {/* 3. 聊天头像圆角 */}
              <View style={styles.subHeaderRow}>
                <Text style={styles.subItemTitle}>聊天头像圆角</Text>
                <Text style={styles.currentSpecValue}>
                  {getAvatarRadiusHint(avatarRadius)}
                </Text>
              </View>
              <TouchSlider
                landmarks={[
                  { value: 0, label: '方形 0dp' },
                  { value: 6, label: '经典 6dp' },
                  { value: 12, label: '柔和 12dp' },
                  { value: 20, label: '纯圆 20dp' },
                ]}
                max={20}
                min={0}
                onChange={(val) => setChatAvatarRadius(val)}
                value={avatarRadius}
              />
            </View>
          ) : (
            <Pressable
              onPress={() => setIsAppearanceExpanded(true)}
              style={[styles.insetCard, styles.collapsedBar]}
            >
              <View style={styles.collapsedBarLeft}>
                <View style={[styles.miniColorDot, { backgroundColor: userBubbleColor }]} />
                <View
                  style={[
                    styles.miniColorDot,
                    { backgroundColor: assistantBubbleColor || '#FFFFFF' },
                    (assistantBubbleColor || '#FFFFFF').toUpperCase() === '#FFFFFF' && styles.swatchCircleBorder,
                  ]}
                />
                <Text style={styles.collapsedBarText}>
                  气泡 {bubbleRadius}dp · 头像 {avatarRadius}dp
                </Text>
              </View>
              <View style={styles.collapsedBarRight}>
                <Text style={styles.collapsedBarHint}>轻触展开微调</Text>
                <Ionicons color="#64748B" name="chevron-down" size={14} />
              </View>
            </Pressable>
          )}
        </View>

        {/* 模块 4：文本排版定制 (默认第 2 档标准) */}
        <View style={styles.categorySection}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionHeader}>聊天正文排版（5档切换）</Text>
            <Pressable
              hitSlop={8}
              onPress={handleResetTypography}
              style={styles.resetButton}
            >
              <RegenerateIcon color="#3B82F6" size={13} />
              <Text style={styles.resetButtonText}>恢复默认标准</Text>
            </Pressable>
          </View>

          {/* 一键全局档位选择器 */}
          <View style={styles.insetCard}>
            <View style={styles.globalGearRow}>
              {TYPOGRAPHY_GEAR_KEYS.map((gearKey) => {
                const isSelected = currentGlobalGear === gearKey;
                const meta = TYPOGRAPHY_GLOBAL_GEAR_META[gearKey];
                return (
                  <Pressable
                    key={gearKey}
                    onPress={() => handleApplyGlobalGear(gearKey)}
                    style={[
                      styles.globalGearTile,
                      isSelected
                        ? styles.globalGearTileActive
                        : styles.globalGearTileInactive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.globalGearLabel,
                        isSelected && styles.globalGearTextActive,
                      ]}
                    >
                      {meta.label}
                    </Text>
                    <Text
                      style={[
                        styles.globalGearSub,
                        isSelected && styles.globalGearTextActive,
                      ]}
                    >
                      {meta.sub}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* 展开独立微调 */}
            <Pressable
              onPress={() => setIsFineTuneExpanded((prev) => !prev)}
              style={styles.fineTuneExpandRow}
            >
              <Text style={styles.fineTuneExpandTitle}>字号、行距、字距与段间距单项微调</Text>
              <Ionicons
                color="#64748B"
                name={isFineTuneExpanded ? 'chevron-up' : 'chevron-down'}
                size={16}
              />
            </Pressable>

            {isFineTuneExpanded ? (
              <View style={styles.fineTuneDetails}>
                {/* 1. 字号 */}
                <View style={styles.dimensionSection}>
                  <View style={styles.dimensionHeader}>
                    <Text style={styles.dimensionTitle}>正文字号 (Font Size)</Text>
                    <Text style={styles.dimensionCurrent}>
                      {`${AI_CHAT_FONT_SIZE_CONFIGS[fontSizeGear]}px`}
                    </Text>
                  </View>
                  <View style={styles.gearPillRow}>
                    {TYPOGRAPHY_GEAR_KEYS.map((k) => {
                      const active = fontSizeGear === k;
                      return (
                        <Pressable
                          key={k}
                          onPress={() => updateTypographyGear('fontSizeGear', k)}
                          style={[
                            styles.subGearPill,
                            active && styles.subGearPillActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subGearPillText,
                              active && styles.subGearPillTextActive,
                            ]}
                          >
                            {GEAR_LABELS[k]}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* 2. 行距 */}
                <View style={styles.dimensionSection}>
                  <View style={styles.dimensionHeader}>
                    <Text style={styles.dimensionTitle}>正文行距 (Line Height)</Text>
                    <Text style={styles.dimensionCurrent}>
                      {`${AI_CHAT_LINE_HEIGHT_CONFIGS[lineHeightGear]}px`}
                    </Text>
                  </View>
                  <View style={styles.gearPillRow}>
                    {TYPOGRAPHY_GEAR_KEYS.map((k) => {
                      const active = lineHeightGear === k;
                      return (
                        <Pressable
                          key={k}
                          onPress={() => updateTypographyGear('lineHeightGear', k)}
                          style={[
                            styles.subGearPill,
                            active && styles.subGearPillActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subGearPillText,
                              active && styles.subGearPillTextActive,
                            ]}
                          >
                            {GEAR_LABELS[k]}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* 3. 字距 */}
                <View style={styles.dimensionSection}>
                  <View style={styles.dimensionHeader}>
                    <Text style={styles.dimensionTitle}>字符间距 (Letter Spacing)</Text>
                    <Text style={styles.dimensionCurrent}>
                      {`${AI_CHAT_LETTER_SPACING_CONFIGS[letterSpacingGear]}px`}
                    </Text>
                  </View>
                  <View style={styles.gearPillRow}>
                    {TYPOGRAPHY_GEAR_KEYS.map((k) => {
                      const active = letterSpacingGear === k;
                      return (
                        <Pressable
                          key={k}
                          onPress={() => updateTypographyGear('letterSpacingGear', k)}
                          style={[
                            styles.subGearPill,
                            active && styles.subGearPillActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subGearPillText,
                              active && styles.subGearPillTextActive,
                            ]}
                          >
                            {GEAR_LABELS[k]}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* 4. 段间距 */}
                <View style={styles.dimensionSection}>
                  <View style={styles.dimensionHeader}>
                    <Text style={styles.dimensionTitle}>段落间距 (Paragraph Gap)</Text>
                    <Text style={styles.dimensionCurrent}>
                      {`${AI_CHAT_PARAGRAPH_SPACING_CONFIGS[paragraphSpacingGear]}dp`}
                    </Text>
                  </View>
                  <View style={styles.gearPillRow}>
                    {TYPOGRAPHY_GEAR_KEYS.map((k) => {
                      const active = paragraphSpacingGear === k;
                      return (
                        <Pressable
                          key={k}
                          onPress={() => updateTypographyGear('paragraphSpacingGear', k)}
                          style={[
                            styles.subGearPill,
                            active && styles.subGearPillActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subGearPillText,
                              active && styles.subGearPillTextActive,
                            ]}
                          >
                            {GEAR_LABELS[k]}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>
            ) : null}
          </View>
        </View>
      </View>
      </ScrollView>
    </SettingsScaffold>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flex: 1,
    paddingHorizontal: 0,
  },
  stickyPreviewHost: {
    backgroundColor: colors.list.paperCanvas,
    borderBottomColor: colors.list.hairline,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 10,
    paddingTop: 8,
  },
  controlsScroll: {
    flex: 1,
  },
  controlsScrollContent: {
    paddingBottom: 32,
  },
  container: {
    paddingVertical: 10,
    backgroundColor: colors.list.paperCanvas,
    gap: rhythm.listCardGap,
  },
  sectionHeader: {
    ...typography.textStyles.caption,
    fontWeight: '600',
    color: colors.list.inkSecondary,
    paddingHorizontal: spacing[3],
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: spacing[3],
  },
  expandToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  expandToggleText: {
    fontSize: 12,
    color: colors.list.inkPrimary,
    fontWeight: '600',
  },
  currentSpecValue: {
    ...typography.textStyles.caption,
    fontSize: 12,
    fontWeight: '600',
    color: colors.list.inkPrimary,
    fontFamily: typography.family.mono,
    includeFontPadding: false,
  },
  categorySection: {
    gap: 6,
  },
  insetCard: {
    backgroundColor: '#FCFBF8',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
    marginHorizontal: 8,
    padding: spacing[3],
    gap: spacing[2],
  },
  // ── 顶部纯白拟真聊天视口（用户在上、AI在下） ──
  previewSection: {
    gap: 6,
  },
  previewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: spacing[3],
  },
  previewModeSwitch: {
    flexDirection: 'row',
    backgroundColor: colors.list.paperPlate,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
    padding: 2,
    gap: 2,
  },
  previewModePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 5,
  },
  previewModePillActive: {
    backgroundColor: '#FFFFFF',
  },
  previewModePillText: {
    fontSize: 11,
    color: colors.list.inkSecondary,
    fontWeight: '500',
  },
  previewModePillTextActive: {
    color: colors.list.inkPrimary,
    fontWeight: '600',
  },
  previewSubtitle: {
    ...typography.textStyles.micro,
    fontSize: 11,
    color: colors.text.tertiary,
  },
  previewCard: {
    backgroundColor: '#FCFBF8',
    borderRadius: 12,
    marginHorizontal: 8,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
    overflow: 'hidden',
  },
  workbenchPreviewPromptPill: {
    alignSelf: 'flex-end',
    backgroundColor: colors.list.paperPlate,
    borderColor: colors.list.borderSubtle,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 10,
    maxWidth: '86%',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  workbenchPreviewDocBody: {
    paddingHorizontal: 2,
  },
  previewUserRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'flex-end',
    gap: 8,
    marginBottom: 10,
  },
  previewBubbleWrap: {
    position: 'relative',
    maxWidth: '78%',
  },
  previewBubbleWrapLeft: {
    position: 'relative',
    alignSelf: 'flex-start',
    maxWidth: '92%',
  },
  previewRightBeak: {
    position: 'absolute',
    right: -5,
    top: 9,
    width: 0,
    height: 0,
    borderTopWidth: 5,
    borderBottomWidth: 5,
    borderLeftWidth: 6,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    zIndex: 1,
  },
  previewLeftBeak: {
    position: 'absolute',
    left: -5,
    top: 9,
    width: 0,
    height: 0,
    borderTopWidth: 5,
    borderBottomWidth: 5,
    borderRightWidth: 6,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    zIndex: 1,
  },
  previewUserBubble: {
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  previewUserText: {
    fontFamily: typography.family.base,
    fontWeight: '400',
  },
  previewUserAvatar: {
    width: 34,
    height: 34,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  previewAvatarImage: {
    width: 34,
    height: 34,
  },
  previewAssistantRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  previewAvatar: {
    width: 34,
    height: 34,
    backgroundColor: '#F1F5F9',
  },
  previewAssistantBody: {
    flex: 1,
  },
  previewSenderName: {
    ...typography.textStyles.micro,
    fontSize: 11,
    color: '#64748B',
    marginBottom: 3,
  },
  previewAssistantBubble: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E2E8F0',
  },
  previewAssistantText: {
    color: '#1E293B',
    fontFamily: typography.family.base,
  },
  // ── 外观子项样式 ──
  subItemTitle: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.text.primary,
    marginBottom: 2,
  },
  subItemNotice: {
    ...typography.textStyles.micro,
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  subHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  innerDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: '#F1F5F9',
    marginVertical: 4,
  },
  collapsedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  collapsedBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniColorDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  collapsedBarText: {
    fontSize: 13,
    color: colors.text.primary,
    fontWeight: '500',
  },
  collapsedBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  collapsedBarHint: {
    fontSize: 12,
    color: '#64748B',
  },
  // ── 色卡滚动区 ──
  swatchesScroll: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 4,
  },
  swatchItem: {
    alignItems: 'center',
    gap: 4,
    padding: 6,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  swatchItemActive: {
    borderColor: '#3B82F6',
    backgroundColor: '#F0F9FF',
  },
  swatchCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  swatchCircleBorder: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  swatchLabel: {
    ...typography.textStyles.micro,
    fontSize: 11,
    color: colors.text.primary,
  },
  customColorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#F1F5F9',
  },
  customColorLabel: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    fontSize: 12.5,
  },
  customColorInput: {
    width: 96,
    height: 32,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 0,
    includeFontPadding: false,
    textAlignVertical: 'center',
    fontSize: 12,
    fontFamily: typography.family.mono,
    color: colors.text.primary,
  },
  customColorInputError: {
    borderColor: '#EF4444',
  },
  customColorPreviewDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 0, 0, 0.12)',
  },
  // ── 滑杆组件 ──
  sliderContainer: {
    gap: 10,
    paddingVertical: 4,
  },
  sliderTrack: {
    height: 28,
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    position: 'relative',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  sliderFill: {
    height: 28,
    backgroundColor: colors.list.paperStamp,
    borderRadius: 14,
    position: 'absolute',
    left: 0,
    top: 0,
  },
  sliderThumb: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.list.inkPrimary,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 3,
    elevation: 2,
  },
  landmarkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  landmarkPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  landmarkPillActive: {
    backgroundColor: colors.list.inkPrimary,
    borderColor: colors.list.inkPrimary,
  },
  landmarkPillInactive: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
  },
  landmarkPillText: {
    ...typography.textStyles.micro,
    fontSize: 10.5,
    color: colors.list.inkSecondary,
  },
  landmarkPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  // ── 排版 5 档与联动 ──
  resetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  resetButtonText: {
    ...typography.textStyles.caption,
    fontSize: 12,
    color: colors.list.inkSecondary,
    fontWeight: '500',
  },
  globalGearRow: {
    flexDirection: 'row',
    gap: 6,
  },
  globalGearTile: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    gap: 2,
  },
  globalGearTileActive: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.inkPrimary,
    borderWidth: 1.5,
  },
  globalGearTileInactive: {
    backgroundColor: colors.list.paperPlate,
    borderColor: colors.list.borderSubtle,
  },
  globalGearLabel: {
    ...typography.textStyles.body,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.list.inkPrimary,
  },
  globalGearSub: {
    ...typography.textStyles.micro,
    fontSize: 9.5,
    color: colors.list.inkMuted,
  },
  globalGearTextActive: {
    color: colors.list.inkPrimary,
  },
  fineTuneExpandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.list.hairline,
    marginTop: 4,
  },
  fineTuneExpandTitle: {
    ...typography.textStyles.caption,
    fontSize: 12,
    color: colors.list.inkSecondary,
  },
  fineTuneDetails: {
    gap: 12,
    paddingTop: 8,
  },
  dimensionSection: {
    gap: 6,
  },
  dimensionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dimensionTitle: {
    ...typography.textStyles.caption,
    fontSize: 12,
    color: colors.list.inkPrimary,
    fontWeight: '500',
  },
  dimensionCurrent: {
    ...typography.textStyles.caption,
    fontSize: 12,
    color: colors.list.inkPrimary,
    fontFamily: typography.family.mono,
    includeFontPadding: false,
    fontWeight: '600',
  },
  gearPillRow: {
    flexDirection: 'row',
    gap: 6,
  },
  subGearPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
  },
  subGearPillActive: {
    backgroundColor: colors.list.inkPrimary,
    borderColor: colors.list.inkPrimary,
  },
  subGearPillText: {
    fontSize: 10.5,
    color: colors.list.inkSecondary,
  },
  subGearPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
