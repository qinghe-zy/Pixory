import { Ionicons } from '@expo/vector-icons';
import { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { typography } from '../../design/tokens';
import type { WallpaperPreviewOverlayMode } from '../../utils/wallpaperStudioMath';

export interface WallpaperDeviceOverlayProps {
  mode: WallpaperPreviewOverlayMode;
  topInset: number;
  bottomInset: number;
}

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/**
 * Non-interactive simulated Android/iOS lockscreen & homescreen overlay (WP6)
 * so users position subjects clear of the clock, notifications, and app icons.
 */
export const WallpaperDeviceOverlay = memo(function WallpaperDeviceOverlay({
  mode,
  topInset,
  bottomInset,
}: WallpaperDeviceOverlayProps) {
  const dateLabel = useMemo(() => {
    const now = new Date();
    const m = now.getMonth() + 1;
    const d = now.getDate();
    const w = WEEKDAYS_ZH[now.getDay()] ?? '';
    return `${m}月${d}日 ${w}`;
  }, []);

  if (mode === 'clean') {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      style={[
        styles.root,
        {
          paddingTop: Math.max(topInset + 26, 46),
          paddingBottom: Math.max(bottomInset + 20, 28),
        },
      ]}
    >
      {mode === 'magazine-lock' ? (
        <>
          <View style={styles.lockTopBlock}>
            <Ionicons color="rgba(255,255,255,0.84)" name="lock-closed" size={14} />
            <Text style={styles.lockDate}>{dateLabel}</Text>
            <Text style={styles.magazineClock}>09:41</Text>
          </View>

          <View style={styles.lockBottomBlock}>
            <View style={styles.notifCard}>
              <View style={styles.notifDot} />
              <View style={styles.notifLines}>
                <View style={styles.notifLineShort} />
                <View style={styles.notifLineLong} />
              </View>
            </View>
            <View style={styles.notifCardSecondary}>
              <View style={styles.notifDotDim} />
              <View style={styles.notifLines}>
                <View style={styles.notifLineShortDim} />
              </View>
            </View>
            <View style={styles.shortcutRow}>
              <View style={styles.shortcutOrb}>
                <Ionicons color="#FFFFFF" name="flashlight" size={18} />
              </View>
              <View style={styles.shortcutOrb}>
                <Ionicons color="#FFFFFF" name="camera" size={18} />
              </View>
            </View>
            <View style={styles.homeIndicator} />
          </View>
        </>
      ) : null}

      {mode === 'minimal-clock' ? (
        <View style={styles.minimalClockWrap}>
          <Text style={styles.minimalClock}>09:41</Text>
          <Text style={styles.minimalDate}>{dateLabel}</Text>
        </View>
      ) : null}

      {mode === 'home-grid' ? (
        <>
          <View style={styles.iconGrid}>
            {Array.from({ length: 16 }).map((_, idx) => (
              <View key={`ig-${idx}`} style={styles.appSlot}>
                <View style={styles.appSquircle} />
                <View style={styles.appLabelBar} />
              </View>
            ))}
          </View>
          <View style={styles.dockWrap}>
            <View style={styles.dockGlass}>
              {Array.from({ length: 4 }).map((_, idx) => (
                <View key={`dk-${idx}`} style={styles.dockIcon} />
              ))}
            </View>
            <View style={styles.homeIndicator} />
          </View>
        </>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    zIndex: 10,
  },
  lockTopBlock: {
    alignItems: 'center',
    gap: 2,
    marginTop: 12,
  },
  lockDate: {
    color: 'rgba(255,255,255,0.9)',
    fontFamily: typography.family.base,
    fontSize: 15,
    fontWeight: '500',
    textShadowColor: 'rgba(0,0,0,0.42)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  magazineClock: {
    color: 'rgba(255,255,255,0.96)',
    fontFamily: typography.family.mono,
    fontSize: 78,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
    letterSpacing: -2,
    lineHeight: 86,
    textShadowColor: 'rgba(0,0,0,0.34)',
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 16,
  },
  lockBottomBlock: {
    alignItems: 'center',
    gap: 10,
  },
  notifCard: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderColor: 'rgba(255,255,255,0.28)',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    width: '100%',
  },
  notifCardSecondary: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderColor: 'rgba(255,255,255,0.18)',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    width: '92%',
  },
  notifDot: {
    backgroundColor: 'rgba(255,255,255,0.75)',
    borderRadius: 12,
    height: 24,
    width: 24,
  },
  notifDotDim: {
    backgroundColor: 'rgba(255,255,255,0.45)',
    borderRadius: 9,
    height: 18,
    width: 18,
  },
  notifLines: {
    flex: 1,
    gap: 5,
  },
  notifLineShort: {
    backgroundColor: 'rgba(255,255,255,0.68)',
    borderRadius: 3,
    height: 7,
    width: '42%',
  },
  notifLineLong: {
    backgroundColor: 'rgba(255,255,255,0.42)',
    borderRadius: 3,
    height: 6,
    width: '82%',
  },
  notifLineShortDim: {
    backgroundColor: 'rgba(255,255,255,0.48)',
    borderRadius: 3,
    height: 6,
    width: '55%',
  },
  shortcutRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingHorizontal: 10,
    width: '100%',
  },
  shortcutOrb: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.34)',
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  homeIndicator: {
    backgroundColor: 'rgba(255,255,255,0.8)',
    borderRadius: 3,
    height: 4,
    marginTop: 4,
    width: 120,
  },
  minimalClockWrap: {
    alignItems: 'center',
    marginTop: 18,
  },
  minimalClock: {
    color: 'rgba(255,255,255,0.95)',
    fontFamily: typography.family.mono,
    fontSize: 44,
    fontVariant: ['tabular-nums'],
    fontWeight: '400',
    letterSpacing: 1,
    textShadowColor: 'rgba(0,0,0,0.38)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 10,
  },
  minimalDate: {
    color: 'rgba(255,255,255,0.84)',
    fontFamily: typography.family.base,
    fontSize: 13,
    marginTop: 2,
    textShadowColor: 'rgba(0,0,0,0.38)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  iconGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginTop: 22,
    rowGap: 20,
  },
  appSlot: {
    alignItems: 'center',
    gap: 5,
    width: '22%',
  },
  appSquircle: {
    backgroundColor: 'rgba(255,255,255,0.24)',
    borderColor: 'rgba(255,255,255,0.34)',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    height: 52,
    width: 52,
  },
  appLabelBar: {
    backgroundColor: 'rgba(255,255,255,0.65)',
    borderRadius: 2,
    height: 5,
    width: 34,
  },
  dockWrap: {
    alignItems: 'center',
    gap: 10,
  },
  dockGlass: {
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderColor: 'rgba(255,255,255,0.3)',
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: 14,
    paddingVertical: 12,
    width: '100%',
  },
  dockIcon: {
    backgroundColor: 'rgba(255,255,255,0.42)',
    borderRadius: 12,
    height: 46,
    width: 46,
  },
});
