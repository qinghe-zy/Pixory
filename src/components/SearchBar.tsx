import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { Keyboard, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { colors, componentTokens, radius, shadows, spacing, typography } from '../design/tokens';

import {
  GlassPillOverlay,
  glassPillStyles,
  glassSurfaceColors,
  type GallerySurfaceTone,
} from './GlassPillSurface';
import { LiquidGlassBezel } from './LiquidGlassBezel';
import { MagneticLiquidContainer } from './MagneticLiquidContainer';

interface SearchBarProps {
  value: string;
  onChangeText: (value: string) => void;
  onFocus?: () => void;
  onPress?: () => void;
  onSubmitEditing?: () => void;
  placeholder: string;
  withMagnet?: boolean;
  tone?: GallerySurfaceTone;
}

export function SearchBar({
  value,
  onChangeText,
  onFocus,
  onPress,
  onSubmitEditing,
  placeholder,
  withMagnet = false,
  tone = 'default',
}: SearchBarProps) {
  const isGlass = tone === 'glass';
  const content = (
    <>
      <Ionicons
        color={isGlass ? glassSurfaceColors.idleIcon : colors.overlay.iconMuted}
        name="search-outline"
        size={componentTokens.searchBar.iconSize}
      />
      <TextInput
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        editable={!onPress}
        multiline={false}
        numberOfLines={1}
        pointerEvents={onPress ? 'none' : 'auto'}
        onChangeText={onChangeText}
        onFocus={onFocus}
        onSubmitEditing={() => {
          Keyboard.dismiss();
          onSubmitEditing?.();
        }}
        placeholder={placeholder}
        placeholderTextColor={isGlass ? 'rgba(255, 255, 255, 0.68)' : colors.text.placeholder}
        returnKeyType="search"
        selectionColor={isGlass ? glassSurfaceColors.idleText : colors.primary.default}
        style={[styles.input, isGlass && styles.inputGlass]}
        textAlignVertical="center"
        value={value}
      />
      {value && !onPress ? (
        <Pressable accessibilityLabel="清空搜索内容" accessibilityRole="button" hitSlop={8} onPress={() => onChangeText('')}>
          <Ionicons
            color={isGlass ? 'rgba(255, 255, 255, 0.78)' : colors.text.placeholder}
            name="close-circle"
            size={16}
          />
        </Pressable>
      ) : null}
    </>
  );

  const innerStyle = [styles.inner];

  if (isGlass) {
    const glassInner = onPress ? (
      <Pressable
        accessibilityLabel={placeholder}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.glassBase, glassPillStyles.idlePill, pressed && styles.pressed]}
      >
        <GlassPillOverlay />
        <View style={innerStyle}>{content}</View>
      </Pressable>
    ) : (
      <View style={[styles.glassBase, glassPillStyles.idlePill]}>
        <GlassPillOverlay />
        <View style={innerStyle}>{content}</View>
      </View>
    );
    return <View style={styles.glassWrapper}>{glassInner}</View>;
  }

  if (onPress) {
    const inner = (
      <Pressable
        accessibilityLabel={placeholder}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.base, pressed && styles.pressed]}
      >
        <BlurView intensity={50} style={styles.blurBg} tint="light">
          <LiquidGlassBezel radius={componentTokens.searchBar.radius} />
          <View style={innerStyle}>
            {content}
          </View>
        </BlurView>
      </Pressable>
    );

    return withMagnet ? (
      <MagneticLiquidContainer magneticStrength={0.35} stretchFactor={0.02} damping={14} style={styles.wrapper}>
        {inner}
      </MagneticLiquidContainer>
    ) : (
      <View style={styles.wrapper}>
        {inner}
      </View>
    );
  }

  const inner = (
    <View style={styles.base}>
      <BlurView intensity={50} style={styles.blurBg} tint="light">
        <View style={innerStyle}>
          {content}
        </View>
        <LiquidGlassBezel radius={componentTokens.searchBar.radius} />
      </BlurView>
    </View>
  );

  return withMagnet ? (
    <MagneticLiquidContainer magneticStrength={0.35} stretchFactor={0.02} damping={14} style={styles.wrapper}>
      {inner}
    </MagneticLiquidContainer>
  ) : (
    <View style={styles.wrapper}>
      {inner}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    ...(Platform.OS === 'ios' ? shadows.sm : { elevation: 0 }),
    borderRadius: componentTokens.searchBar.radius,
  },
  base: {
    borderRadius: componentTokens.searchBar.radius,
  },
  blurBg: {
    borderRadius: componentTokens.searchBar.radius,
    overflow: 'hidden',
  },
  inner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    height: componentTokens.searchBar.height,
    paddingHorizontal: componentTokens.searchBar.horizontalPadding,
  },
  input: {
    ...typography.createSingleLineInputStyle(14),
    color: colors.text.body,
    flex: 1,
    height: '100%',
    zIndex: 1,
  },
  inputGlass: {
    color: glassSurfaceColors.idleText,
  },
  glassWrapper: {
    width: '100%',
  },
  glassBase: {
    borderRadius: radius.pill,
    height: 44,
    justifyContent: 'center',
    width: '100%',
  },
  pressed: {
    opacity: 0.82,
  },
});
