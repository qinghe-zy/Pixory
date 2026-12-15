import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import type { PixorySpace } from '../database';
import { colors, radius, shadows, spacing, typography } from '../design/tokens';

export interface PersonalStealthCurtainProps {
  space: PixorySpace;
  enabled?: boolean;
}

/**
 * Privacy anti-peeking curtain for Personal space:
 * - Never obscures foreground UI (including modals, context menus, or active viewing).
 * - Engages an opaque full-screen shield strictly when the app moves to the background
 *   so Android Recents / task switcher previews cannot expose private content, and
 *   automatically clears immediately upon returning to active foreground.
 */
export function PersonalStealthCurtain({ space, enabled = true }: PersonalStealthCurtainProps) {
  const [veiled, setVeiled] = useState(
    () => space === 'personal' && enabled && AppState.currentState === 'background'
  );

  useEffect(() => {
    if (space !== 'personal' || !enabled) {
      setVeiled(false);
      return;
    }

    setVeiled(AppState.currentState === 'background');

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background') {
        setVeiled(true);
      } else if (nextState === 'active') {
        setVeiled(false);
      }
    });

    return () => {
      subscription.remove();
    };
  }, [enabled, space]);

  if (space !== 'personal' || !enabled || !veiled) {
    return null;
  }

  return (
    <View
      accessibilityLabel="隐私空间后台防窥保护已开启"
      pointerEvents="auto"
      style={[StyleSheet.absoluteFill, styles.container]}
    >
      <View style={styles.card}>
        <View style={styles.iconCircle}>
          <Ionicons color={colors.text.heading} name="lock-closed-outline" size={24} />
        </View>
        <Text style={styles.title}>Pixory 隐私空间已保护</Text>
        <Text style={styles.subtitle}>后台预览已自动隐藏</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    backgroundColor: '#F6F7F9',
    elevation: 999,
    justifyContent: 'center',
    zIndex: 999,
  },
  card: {
    ...shadows.sm,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: colors.border.subtle,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    gap: spacing[2],
    maxWidth: 268,
    paddingHorizontal: spacing[6],
    paddingVertical: spacing[6],
  },
  iconCircle: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    borderRadius: radius.pill,
    height: 48,
    justifyContent: 'center',
    marginBottom: spacing[1],
    width: 48,
  },
  title: {
    ...typography.textStyles.sectionTitle,
    color: colors.text.heading,
    textAlign: 'center',
  },
  subtitle: {
    ...typography.textStyles.caption,
    color: colors.text.secondary,
    textAlign: 'center',
  },
});
