import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Switch, Text, View } from 'react-native';
import Reanimated, {
  Easing as ReanimatedEasing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { EditorialSectionHeader } from '../components/EditorialListChrome';
import {
  MiniStageHeader,
  SmoothStreamingSkeletonPreview,
  TactileOptionTile,
  TypewriterSkeletonPreview,
} from '../components/PerformanceStreamingPreviews';
import { useRouteFocus } from '../components/RootOverlayPortal';
import { SettingsScaffold } from '../components/settings/SettingsScaffold';
import type { PixorySpace } from '../database';
import { runWithDatabaseSpace } from '../database/db';
import { settingsRepository } from '../database/repositories/settingsRepository';
import { colors, radius, spacing } from '../design/tokens';
import {
  useAiHistoryLongMessageFoldingPreference,
  useAiStreamingPacingPreference,
} from '../services/aiChatPreferences';

const AI_SYSTEM_AVATAR = require('../../assets/ai_system_avatar.png');
const FILE_TRANSFER_AVATAR = require('../../assets/file_transfer_avatar.png');

interface PerformanceSettingsScreenProps {
  onBack: () => void;
  space: PixorySpace;
}

/** 智能折叠：超长消息优雅收束为紧凑预览框 + 底部渐隐罩与「展开」微胶囊循环呼吸切换 */
function FoldedLongMessageSkeletonPreview({
  active,
  reducedMotion,
}: {
  active: boolean;
  reducedMotion: boolean;
}) {
  const foldProgress = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (reducedMotion) {
      foldProgress.setValue(1);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const runLoop = () => {
      if (cancelled) return;
      // 保持折叠紧凑态 1.9s -> 展开浏览 1.35s -> 收拢折叠
      timer = setTimeout(() => {
        if (cancelled) return;
        Animated.timing(foldProgress, {
          toValue: 0,
          duration: 380,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start(() => {
          if (cancelled) return;
          timer = setTimeout(() => {
            if (cancelled) return;
            Animated.timing(foldProgress, {
              toValue: 1,
              duration: 420,
              easing: Easing.inOut(Easing.cubic),
              useNativeDriver: true,
            }).start(() => {
              if (cancelled) return;
              runLoop();
            });
          }, 1350);
        });
      }, 1900);
    };

    runLoop();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      foldProgress.stopAnimation();
    };
  }, [foldProgress, reducedMotion]);

  const lowerLinesOpacity = foldProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.08],
  });

  const pillOpacity = foldProgress.interpolate({
    inputRange: [0, 0.6, 1],
    outputRange: [0, 0.7, 1],
  });

  const pillTranslateY = foldProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [8, 0],
  });

  return (
    <View style={styles.miniScreen}>
      <MiniStageHeader active={active} badge="FOLD" />

      <View style={styles.miniCanvas}>
        <View style={[styles.avatarDot, active && styles.avatarDotActive]} />
        <View style={styles.bubbleTall}>
          <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '92%' }]} />
          <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '100%' }]} />
          <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '78%' }]} />
          <Animated.View style={[styles.lowerFoldBlock, { opacity: lowerLinesOpacity }]}>
            <View style={[styles.skeletonBarCompact, { width: '96%' }]} />
            <View style={[styles.skeletonBarCompact, { width: '88%' }]} />
            <View style={[styles.skeletonBarCompact, { width: '64%' }]} />
          </Animated.View>

          <Animated.View
            pointerEvents="none"
            style={[
              styles.foldBadgeOverlay,
              {
                opacity: pillOpacity,
                transform: [{ translateY: pillTranslateY }],
              },
            ]}
          >
            <View style={styles.foldPill}>
              <View style={styles.foldPillBar} />
            </View>
          </Animated.View>
        </View>
      </View>

      <View style={styles.mockInputBar}>
        <View style={styles.inputPill} />
        <View style={[styles.sendButton, active && styles.sendButtonActive]} />
      </View>
    </View>
  );
}

/** 全量直铺：超长历史消息不折叠，连续呈现全部段落行并伴随轻缓阅读滚动 */
function UnfoldedLongMessageSkeletonPreview({
  active,
  reducedMotion,
}: {
  active: boolean;
  reducedMotion: boolean;
}) {
  const scrollDrift = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      scrollDrift.setValue(0);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(700),
        Animated.timing(scrollDrift, {
          toValue: -14,
          duration: 1300,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.delay(900),
        Animated.timing(scrollDrift, {
          toValue: 0,
          duration: 1100,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();

    return () => {
      loop.stop();
      scrollDrift.stopAnimation();
    };
  }, [reducedMotion, scrollDrift]);

  return (
    <View style={styles.miniScreen}>
      <MiniStageHeader active={active} badge="FULL" />

      <View style={styles.miniCanvas}>
        <View style={[styles.avatarDot, active && styles.avatarDotActive]} />
        <View style={styles.bubbleTall}>
          <Animated.View style={[styles.unfoldedTrack, { transform: [{ translateY: scrollDrift }] }]}>
            <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '92%' }]} />
            <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '100%' }]} />
            <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '84%' }]} />
            <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '96%' }]} />
            <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '88%' }]} />
            <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '100%' }]} />
            <View style={[styles.skeletonBarCompact, active && styles.skeletonBarCompactActive, { width: '68%' }]} />
          </Animated.View>
        </View>
      </View>

      <View style={styles.mockInputBar}>
        <View style={styles.inputPill} />
        <View style={[styles.sendButton, active && styles.sendButtonActive]} />
      </View>
    </View>
  );
}

export function PerformanceSettingsScreen({ onBack, space }: PerformanceSettingsScreenProps) {
  const isFocused = useRouteFocus();
  const reducedMotion = useReducedMotion();
  const [foldingEnabled, setFoldingEnabled] = useAiHistoryLongMessageFoldingPreference(space);
  const [pacingMode, setPacingMode] = useAiStreamingPacingPreference(space);
  const [systemAssistantEnabled, setSystemAssistantEnabled] = useState(true);
  const [fileTransferEnabled, setFileTransferEnabled] = useState(false);
  const [systemSessionsLoading, setSystemSessionsLoading] = useState(true);
  const isContinuousStreaming = pacingMode === 'continuous';

  useEffect(() => {
    setSystemSessionsLoading(true);
  }, [space]);

  useEffect(() => {
    if (!isFocused) return;
    let isMounted = true;
    void runWithDatabaseSpace(space, async (db) => {
      const [sysEnabled, ftEnabled] = await Promise.all([
        settingsRepository.getSystemAssistantEnabled(db),
        settingsRepository.getFileTransferEnabled(db),
      ]);
      if (isMounted) {
        setSystemAssistantEnabled(sysEnabled);
        setFileTransferEnabled(ftEnabled);
        setSystemSessionsLoading(false);
      }
    }).catch(() => {
      if (isMounted) {
        setSystemSessionsLoading(false);
      }
    });
    return () => {
      isMounted = false;
    };
  }, [isFocused, space]);

  const handleToggleSystemAssistant = async (value: boolean) => {
    setSystemAssistantEnabled(value);
    try {
      await runWithDatabaseSpace(space, async (db) => {
        await settingsRepository.setSystemAssistantEnabled(db, value);
      });
    } catch {
      setSystemAssistantEnabled(!value);
    }
  };

  const handleToggleFileTransfer = async (value: boolean) => {
    setFileTransferEnabled(value);
    try {
      await runWithDatabaseSpace(space, async (db) => {
        await settingsRepository.setFileTransferEnabled(db, value);
      });
    } catch {
      setFileTransferEnabled(!value);
    }
  };

  const summaryPulse = useSharedValue(1);
  const hasMountedRef = useRef(false);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    cancelAnimation(summaryPulse);
    if (reducedMotion) {
      summaryPulse.value = 1;
      return;
    }
    summaryPulse.value = withSequence(
      withTiming(0.45, { duration: 90, easing: ReanimatedEasing.out(ReanimatedEasing.quad) }),
      withTiming(1, { duration: 220, easing: ReanimatedEasing.out(ReanimatedEasing.cubic) }),
    );
    return () => {
      cancelAnimation(summaryPulse);
    };
  }, [foldingEnabled, pacingMode, reducedMotion, summaryPulse]);

  const summaryValueStyle = useAnimatedStyle(() => ({
    opacity: summaryPulse.value,
    transform: [{ translateY: (1 - summaryPulse.value) * 2.5 }],
  }));

  return (
    <SettingsScaffold
      contentContainerStyle={styles.scrollContent}
      onBack={onBack}
      space={space}
      title="长聊设置"
    >
      {({ theme: backdropTheme }) => (
        <View style={styles.container}>
          <EditorialSectionHeader
            eyebrowColor={backdropTheme.eyebrowColor}
            first
            hairlineColor={backdropTheme.hairlineColor}
            showBottomHairline={false}
            title="流式输出呈现"
          />

          <View style={styles.sectionBody}>
            <View style={styles.selectorRow}>
              <TactileOptionTile
                accessibilityLabel="连续平滑推流模式"
                active={isContinuousStreaming}
                onPress={() => setPacingMode('continuous')}
                reducedMotion={reducedMotion}
                subtitle="羽化光幕匀速铺开 · 视线稳定不跳动"
                title="连续平滑推流"
              >
                <SmoothStreamingSkeletonPreview
                  active={isContinuousStreaming}
                  reducedMotion={reducedMotion}
                />
              </TactileOptionTile>

              <TactileOptionTile
                accessibilityLabel="机械打字机模式"
                active={!isContinuousStreaming}
                onPress={() => setPacingMode('typewriter')}
                reducedMotion={reducedMotion}
                subtitle="离散字块配光标 · 即时敲击节奏感"
                title="经典机械打字机"
              >
                <TypewriterSkeletonPreview
                  active={!isContinuousStreaming}
                  reducedMotion={reducedMotion}
                />
              </TactileOptionTile>
            </View>
          </View>

          <EditorialSectionHeader
            eyebrowColor={backdropTheme.eyebrowColor}
            hairlineColor={backdropTheme.hairlineColor}
            showBottomHairline={false}
            title="历史长消息智能折叠"
          />

          <View style={styles.sectionBody}>
            <View style={styles.selectorRow}>
              <TactileOptionTile
                accessibilityLabel="历史长消息智能折叠"
                active={foldingEnabled}
                onPress={() => setFoldingEnabled(true)}
                reducedMotion={reducedMotion}
                subtitle="超长富文本自动收拢 · 长列表极速顺滑"
                title="智能折叠收束"
              >
                <FoldedLongMessageSkeletonPreview
                  active={foldingEnabled}
                  reducedMotion={reducedMotion}
                />
              </TactileOptionTile>

              <TactileOptionTile
                accessibilityLabel="历史长消息全量直铺"
                active={!foldingEnabled}
                onPress={() => setFoldingEnabled(false)}
                reducedMotion={reducedMotion}
                subtitle="不折叠历史长文 · 适合连续沉浸通读"
                title="全量长文直铺"
              >
                <UnfoldedLongMessageSkeletonPreview
                  active={!foldingEnabled}
                  reducedMotion={reducedMotion}
                />
              </TactileOptionTile>
            </View>

            <View style={styles.fullWidthListGroup}>
              <View style={styles.fullWidthRow}>
                <View style={styles.statusLabelWrap}>
                  <View style={styles.statusDot} />
                  <Text style={styles.statusSummaryLabel}>当前生效组合</Text>
                </View>
                <Reanimated.Text style={[styles.statusSummaryValue, summaryValueStyle]}>
                  {`${isContinuousStreaming ? '连续平滑推流' : '经典机械打字机'} · ${foldingEnabled ? '长消息智能折叠' : '全量长文直铺'}`}
                </Reanimated.Text>
              </View>
            </View>
          </View>

          <EditorialSectionHeader
            eyebrowColor={backdropTheme.eyebrowColor}
            hairlineColor={backdropTheme.hairlineColor}
            showBottomHairline={false}
            title="长聊内置会话"
          />

          <View style={styles.sectionBody}>
            <View style={styles.fullWidthListGroup}>
              <View style={[styles.fullWidthRow, styles.sessionSwitchRow]}>
                <ExpoImage
                  contentFit="cover"
                  source={AI_SYSTEM_AVATAR}
                  style={styles.systemAvatar}
                />
                <View style={styles.sessionCopy}>
                  <Text style={styles.sessionTitle}>Pixory 系统管家</Text>
                  <Text style={styles.sessionSubtitle}>系统指令、角色卡共创与设置控制</Text>
                </View>
                <Switch
                  accessibilityLabel="切换 Pixory 系统管家开启状态"
                  disabled={systemSessionsLoading}
                  onValueChange={(val) => void handleToggleSystemAssistant(val)}
                  thumbColor={colors.background.surface}
                  trackColor={{ false: colors.border.default, true: colors.text.title }}
                  value={systemAssistantEnabled}
                />
              </View>

              <View style={[styles.sessionDivider, { backgroundColor: backdropTheme.hairlineColor }]} />

              <View style={[styles.fullWidthRow, styles.sessionSwitchRow]}>
                <ExpoImage
                  contentFit="cover"
                  source={FILE_TRANSFER_AVATAR}
                  style={styles.systemAvatar}
                />
                <View style={styles.sessionCopy}>
                  <Text style={styles.sessionTitle}>文件传输助手</Text>
                  <Text style={styles.sessionSubtitle}>本地图片、音视频与文本中转</Text>
                </View>
                <Switch
                  accessibilityLabel="切换文件传输助手开启状态"
                  disabled={systemSessionsLoading}
                  onValueChange={(val) => void handleToggleFileTransfer(val)}
                  thumbColor={colors.background.surface}
                  trackColor={{ false: colors.border.default, true: colors.text.title }}
                  value={fileTransferEnabled}
                />
              </View>
            </View>
          </View>
        </View>
      )}
    </SettingsScaffold>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 0,
    paddingBottom: spacing[8],
  },
  container: {
    gap: spacing[2],
    paddingTop: spacing[1],
  },
  sectionBody: {
    paddingHorizontal: spacing[4],
    gap: spacing[2],
  },
  selectorRow: {
    flexDirection: 'row',
    gap: 10,
  },
  miniScreen: {
    backgroundColor: colors.list.paperPlate,
    borderColor: colors.list.hairline,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    height: 120,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  miniCanvas: {
    alignItems: 'flex-start',
    flex: 1,
    flexDirection: 'row',
    paddingBottom: 4,
    paddingHorizontal: 6,
    paddingTop: 6,
  },
  avatarDot: {
    backgroundColor: colors.list.inkMuted,
    borderRadius: 6.5,
    height: 13,
    marginRight: 5,
    marginTop: 2,
    opacity: 0.55,
    width: 13,
  },
  avatarDotActive: {
    backgroundColor: colors.list.inkPrimary,
    opacity: 0.85,
  },
  bubbleTall: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.borderSubtle,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    gap: 4,
    height: 62,
    justifyContent: 'flex-start',
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 6,
    position: 'relative',
  },
  unfoldedTrack: {
    gap: 4.5,
  },
  lowerFoldBlock: {
    gap: 4,
  },
  skeletonBarCompact: {
    backgroundColor: colors.list.inkSecondary,
    borderRadius: 2.5,
    height: 5,
    opacity: 0.54,
  },
  skeletonBarCompactActive: {
    backgroundColor: colors.list.inkPrimary,
    opacity: 0.7,
  },
  foldBadgeOverlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    bottom: 0,
    justifyContent: 'flex-end',
    left: 0,
    paddingBottom: 4,
    paddingTop: 8,
    position: 'absolute',
    right: 0,
  },
  foldPill: {
    alignItems: 'center',
    backgroundColor: colors.list.paperStamp,
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 12,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  foldPillBar: {
    backgroundColor: colors.list.inkPrimary,
    borderRadius: 2,
    height: 3.5,
    opacity: 0.72,
    width: 22,
  },
  mockInputBar: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderTopColor: colors.list.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    height: 21,
    paddingHorizontal: 5,
  },
  inputPill: {
    backgroundColor: colors.list.paperCanvas,
    borderColor: colors.list.borderSubtle,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    height: 11,
  },
  sendButton: {
    alignItems: 'center',
    backgroundColor: colors.list.inkMuted,
    borderRadius: 6,
    height: 12,
    justifyContent: 'center',
    width: 12,
  },
  sendButtonActive: {
    backgroundColor: colors.list.inkPrimary,
  },
  fullWidthListGroup: {
    width: '100%',
    backgroundColor: '#FCFBF8',
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.list.borderSubtle,
    marginTop: spacing[2],
    overflow: 'hidden',
  },
  fullWidthRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
    paddingVertical: 11,
  },
  statusLabelWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  statusDot: {
    backgroundColor: colors.list.terracotta,
    borderRadius: 3,
    height: 6,
    width: 6,
  },
  statusSummaryLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.list.inkSecondary,
  },
  statusSummaryValue: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.list.inkPrimary,
  },
  sessionSwitchRow: {
    paddingVertical: 13,
    gap: spacing[3],
  },
  systemAvatar: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
  },
  sessionCopy: {
    flex: 1,
    gap: 2,
  },
  sessionTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.list.inkPrimary,
  },
  sessionSubtitle: {
    fontSize: 12,
    color: colors.list.inkMuted,
  },
  sessionDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 68,
  },
});
