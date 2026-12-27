import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import type { AiProviderVerifyStatus } from '../../ai/types';
import { colors, radius, rhythm, shadows, spacing, typography } from '../../design/tokens';

export type PipelineNodeState = 'ready' | 'pending' | 'active' | 'error';

export type PipelineOverallTone = 'ready' | 'testing' | 'needs_input' | 'changed' | 'failed' | 'untested';

export interface ProviderPipelineDerivationInput {
  providerDisplayName: string | null;
  isOtherProvider: boolean;
  baseUrlDraft: string;
  hasSavedApiKey: boolean;
  apiDraft: string;
  selectedModelName: string | null;
  lastVerifyStatus: AiProviderVerifyStatus | null;
  lastVerifyMessage: string | null;
  hasUnsavedChanges: boolean;
  isTesting: boolean;
}

export interface ProviderPipelineDerivedState {
  overallTone: PipelineOverallTone;
  badgeText: string;
  headline: string;
  guidance: string;
  nodes: {
    gateway: PipelineNodeState;
    credential: PipelineNodeState;
    model: PipelineNodeState;
    handshake: PipelineNodeState;
  };
}

function isValidHttpBaseUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

export function deriveProviderPipelineState(
  input: ProviderPipelineDerivationInput,
): ProviderPipelineDerivedState {
  const hasProvider = Boolean(input.providerDisplayName);
  const gatewayValid = hasProvider && (!input.isOtherProvider || isValidHttpBaseUrl(input.baseUrlDraft));
  const hasKey = Boolean(input.apiDraft.trim()) || input.hasSavedApiKey;
  const hasModel = Boolean(input.selectedModelName);

  if (input.isTesting) {
    return {
      overallTone: 'testing',
      badgeText: 'VERIFYING',
      headline: `${input.providerDisplayName ?? '模型服务'} · 正在握手验证`,
      guidance: '正在校验网关连通性、密钥权限与默认对话模型响应...',
      nodes: {
        gateway: gatewayValid ? 'ready' : 'active',
        credential: hasKey ? 'ready' : 'active',
        model: hasModel ? 'ready' : 'active',
        handshake: 'active',
      },
    };
  }

  if (!gatewayValid) {
    const emptyUrl = !input.baseUrlDraft.trim();
    return {
      overallTone: 'needs_input',
      badgeText: 'STEP 1/4',
      headline: input.providerDisplayName ? `${input.providerDisplayName} · 待填网关地址` : '请选择模型服务商',
      guidance: emptyUrl
        ? '请填写兼容网关 Base URL（如 https://api.example.com/v1），或粘贴连接信息速填。'
        : 'Base URL 格式有误，请仅保留纯服务地址（不含 ?参数 或 #片段）。',
      nodes: {
        gateway: emptyUrl ? 'pending' : 'error',
        credential: hasKey ? 'ready' : 'pending',
        model: hasModel ? 'ready' : 'pending',
        handshake: 'pending',
      },
    };
  }

  if (!hasKey) {
    return {
      overallTone: 'needs_input',
      badgeText: 'NEEDS KEY',
      headline: `${input.providerDisplayName ?? '当前服务'} · 待配置密钥`,
      guidance: '填入 API Key 后点击「保存并验证连接」，密钥仅加密存储于本机安全区。',
      nodes: {
        gateway: 'ready',
        credential: 'pending',
        model: hasModel ? 'ready' : 'pending',
        handshake: 'pending',
      },
    };
  }

  if (!hasModel) {
    return {
      overallTone: 'needs_input',
      badgeText: 'NO MODEL',
      headline: `${input.providerDisplayName ?? '当前服务'} · 待选择模型`,
      guidance: '点击「保存并验证连接」将自动拉取可用模型，也可在高级设置手动添加模型名。',
      nodes: {
        gateway: 'ready',
        credential: 'ready',
        model: 'pending',
        handshake: 'pending',
      },
    };
  }

  if (input.hasUnsavedChanges || input.lastVerifyStatus === 'changed') {
    return {
      overallTone: 'changed',
      badgeText: 'CHANGED',
      headline: `${input.providerDisplayName} · ${input.selectedModelName}`,
      guidance: '连接信息已变更，点击下方「保存并验证连接」即可激活最新配置。',
      nodes: {
        gateway: 'ready',
        credential: 'ready',
        model: 'ready',
        handshake: 'pending',
      },
    };
  }

  if (input.lastVerifyStatus === 'failed') {
    return {
      overallTone: 'failed',
      badgeText: 'FAILED',
      headline: `${input.providerDisplayName} · 握手未通过`,
      guidance: input.lastVerifyMessage?.trim() || '连接验证未通过，请检查 API Key、模型权限或末尾 /v1 路径。',
      nodes: {
        gateway: 'ready',
        credential: 'ready',
        model: 'ready',
        handshake: 'error',
      },
    };
  }

  if (input.lastVerifyStatus === 'ready') {
    return {
      overallTone: 'ready',
      badgeText: 'READY',
      headline: `${input.providerDisplayName} · ${input.selectedModelName}`,
      guidance: '四段钥匙链路已打通，伴聊与长聊新建会话可直接使用。',
      nodes: {
        gateway: 'ready',
        credential: 'ready',
        model: 'ready',
        handshake: 'ready',
      },
    };
  }

  return {
    overallTone: 'untested',
    badgeText: 'SAVED',
    headline: `${input.providerDisplayName} · ${input.selectedModelName}`,
    guidance: '配置已保存，建议点击「保存并验证连接」确认当前模型握手可用。',
    nodes: {
      gateway: 'ready',
      credential: 'ready',
      model: 'ready',
      handshake: 'pending',
    },
  };
}

interface ProviderKeyPipelinePreviewProps extends ProviderPipelineDerivationInput {}

const PIPELINE_STEPS: ReadonlyArray<{
  key: keyof ProviderPipelineDerivedState['nodes'];
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: 'gateway', label: '网关', icon: 'globe-outline' },
  { key: 'credential', label: '密钥', icon: 'key-outline' },
  { key: 'model', label: '模型', icon: 'cube-outline' },
  { key: 'handshake', label: '握手', icon: 'flash-outline' },
];

export const ProviderKeyPipelinePreview = memo(function ProviderKeyPipelinePreview(
  props: ProviderKeyPipelinePreviewProps,
) {
  const reducedMotion = useReducedMotion();
  const state = deriveProviderPipelineState(props);
  const [railWidth, setRailWidth] = useState(220);
  const pulse = useSharedValue(0);
  const shuttle = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(pulse);
    cancelAnimation(shuttle);

    if (reducedMotion) {
      pulse.value = 0.5;
      shuttle.value = 0.5;
      return;
    }

    if (state.overallTone === 'testing') {
      shuttle.value = 0;
      shuttle.value = withRepeat(
        withTiming(1, { duration: 1150, easing: Easing.inOut(Easing.cubic) }),
        -1,
        false,
      );
      pulse.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 480, easing: Easing.out(Easing.quad) }),
          withTiming(0.25, { duration: 480, easing: Easing.in(Easing.quad) }),
        ),
        -1,
        false,
      );
    } else if (state.overallTone === 'needs_input' || state.overallTone === 'changed') {
      shuttle.value = 0;
      pulse.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
          withTiming(0.35, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      );
    } else {
      pulse.value = withTiming(1, { duration: 220 });
      shuttle.value = withTiming(state.overallTone === 'ready' ? 1 : 0, { duration: 260 });
    }

    return () => {
      cancelAnimation(pulse);
      cancelAnimation(shuttle);
    };
  }, [pulse, reducedMotion, shuttle, state.overallTone]);

  const pulseDotStyle = useAnimatedStyle(() => ({
    opacity: interpolate(pulse.value, [0, 1], [0.42, 1]),
    transform: [{ scale: interpolate(pulse.value, [0, 1], [0.94, 1.05]) }],
  }));

  const shuttleBarStyle = useAnimatedStyle(() => ({
    opacity: state.overallTone === 'testing' ? interpolate(shuttle.value, [0, 0.15, 0.85, 1], [0, 1, 1, 0]) : 0,
    transform: [{ translateX: interpolate(shuttle.value, [0, 1], [-24, Math.max(120, railWidth + 12)]) }],
  }), [railWidth, state.overallTone]);

  const badgeToneStyle =
    state.overallTone === 'ready'
      ? styles.badgeReady
      : state.overallTone === 'failed'
        ? styles.badgeFailed
        : state.overallTone === 'testing'
          ? styles.badgeTesting
          : styles.badgeNeutral;

  const badgeTextToneStyle =
    state.overallTone === 'ready'
      ? styles.badgeTextReady
      : state.overallTone === 'failed'
        ? styles.badgeTextFailed
        : state.overallTone === 'testing'
          ? styles.badgeTextTesting
          : styles.badgeTextNeutral;

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headlineWrap}>
          <Text numberOfLines={1} style={styles.headline}>
            {state.headline}
          </Text>
        </View>
        <View style={[styles.badge, badgeToneStyle]}>
          <View
            style={[
              styles.badgeDot,
              state.overallTone === 'ready'
                ? styles.dotReady
                : state.overallTone === 'failed'
                  ? styles.dotFailed
                  : state.overallTone === 'testing'
                    ? styles.dotTesting
                    : styles.dotNeutral,
            ]}
          />
          <Text style={[styles.badgeText, badgeTextToneStyle]}>{state.badgeText}</Text>
        </View>
      </View>

      {/* Live 4-node miniature connection skeleton */}
      <View style={styles.stageShell}>
        <View
          onLayout={(event) => {
            const nextWidth = Math.round(event.nativeEvent.layout.width);
            if (nextWidth > 0 && nextWidth !== railWidth) {
              setRailWidth(nextWidth);
            }
          }}
          style={styles.trackRailWrap}
        >
          <View style={styles.trackRailBase} />
          {state.overallTone === 'ready' ? <View style={styles.trackRailReadyFill} /> : null}
          <Animated.View pointerEvents="none" style={[styles.trackShuttle, shuttleBarStyle]} />
        </View>

        <View style={styles.nodesRow}>
          {PIPELINE_STEPS.map((step, index) => {
            const nodeState = state.nodes[step.key];
            const isAnimatedTarget =
              nodeState === 'active' ||
              (nodeState === 'pending' &&
                index === PIPELINE_STEPS.findIndex((candidate) => state.nodes[candidate.key] === 'pending'));

            return (
              <View key={step.key} style={styles.nodeCol}>
                <Animated.View
                  style={[
                    styles.nodeCircle,
                    nodeState === 'ready' && styles.nodeCircleReady,
                    nodeState === 'active' && styles.nodeCircleActive,
                    nodeState === 'error' && styles.nodeCircleError,
                    nodeState === 'pending' && styles.nodeCirclePending,
                    isAnimatedTarget && pulseDotStyle,
                  ]}
                >
                  <Ionicons
                    color={
                      nodeState === 'ready'
                        ? '#FFFFFF'
                        : nodeState === 'error'
                          ? colors.list.terracotta
                          : nodeState === 'active'
                            ? colors.list.inkPrimary
                            : colors.list.inkMuted
                    }
                    name={nodeState === 'ready' ? 'checkmark' : nodeState === 'error' ? 'alert' : step.icon}
                    size={13}
                  />
                </Animated.View>
                <Text
                  style={[
                    styles.nodeLabel,
                    nodeState === 'ready' && styles.nodeLabelReady,
                    nodeState === 'error' && styles.nodeLabelError,
                  ]}
                >
                  {step.label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      <Text numberOfLines={2} style={[styles.guidance, state.overallTone === 'failed' && styles.guidanceError]}>
        {state.guidance}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    // Pure opaque warm-paper surface prevents Android elevation inner halo artifacts
    backgroundColor: '#FCFBF8',
    borderColor: colors.list.borderSubtle,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: rhythm.cardContentGap,
    padding: spacing[4],
    ...shadows.xs,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing[2],
    justifyContent: 'space-between',
  },
  headlineWrap: {
    flex: 1,
    minWidth: 0,
  },
  headline: {
    ...typography.textStyles.bodyStrong,
    color: colors.list.inkPrimary,
    fontSize: 14,
  },
  badge: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: spacing[2],
    paddingVertical: 3,
  },
  badgeReady: {
    backgroundColor: 'rgba(54, 131, 103, 0.12)',
  },
  badgeFailed: {
    backgroundColor: colors.list.terracottaSoft,
  },
  badgeTesting: {
    backgroundColor: 'rgba(24, 24, 27, 0.08)',
  },
  badgeNeutral: {
    backgroundColor: colors.list.paperStamp,
  },
  badgeDot: {
    borderRadius: 3,
    height: 6,
    width: 6,
  },
  dotReady: {
    backgroundColor: colors.semantic.taskSuccess,
  },
  dotFailed: {
    backgroundColor: colors.list.terracotta,
  },
  dotTesting: {
    backgroundColor: colors.list.inkPrimary,
  },
  dotNeutral: {
    backgroundColor: colors.list.inkMuted,
  },
  badgeText: {
    fontFamily: typography.family.monoBold,
    fontSize: 10,
    includeFontPadding: false,
    letterSpacing: 0.4,
  },
  badgeTextReady: {
    color: colors.semantic.taskSuccess,
  },
  badgeTextFailed: {
    color: colors.list.terracotta,
  },
  badgeTextTesting: {
    color: colors.list.inkPrimary,
  },
  badgeTextNeutral: {
    color: colors.list.inkSecondary,
  },
  stageShell: {
    backgroundColor: colors.list.paperPlate,
    borderColor: colors.list.hairline,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    position: 'relative',
  },
  trackRailWrap: {
    height: 2,
    left: 40,
    overflow: 'hidden',
    position: 'absolute',
    right: 40,
    top: 25,
  },
  trackRailBase: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.list.borderMedium,
  },
  trackRailReadyFill: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.list.inkPrimary,
  },
  trackShuttle: {
    backgroundColor: colors.list.inkPrimary,
    borderRadius: 2,
    height: 2,
    width: 36,
  },
  nodesRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  nodeCol: {
    alignItems: 'center',
    gap: 6,
    minWidth: 48,
  },
  nodeCircle: {
    alignItems: 'center',
    backgroundColor: '#FCFBF8',
    borderRadius: 14,
    borderWidth: 1,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  nodeCircleReady: {
    backgroundColor: colors.list.inkPrimary,
    borderColor: colors.list.inkPrimary,
  },
  nodeCircleActive: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.list.inkPrimary,
    borderWidth: 1.5,
  },
  nodeCircleError: {
    backgroundColor: '#FFF5F2',
    borderColor: colors.list.terracotta,
  },
  nodeCirclePending: {
    backgroundColor: '#FCFBF8',
    borderColor: colors.list.borderMedium,
    borderStyle: 'dashed',
  },
  nodeLabel: {
    ...typography.textStyles.caption,
    color: colors.list.inkMuted,
    fontSize: 11,
  },
  nodeLabelReady: {
    color: colors.list.inkPrimary,
    fontWeight: '600',
  },
  nodeLabelError: {
    color: colors.list.terracotta,
    fontWeight: '600',
  },
  guidance: {
    ...typography.textStyles.caption,
    color: colors.list.inkSecondary,
    lineHeight: 17,
  },
  guidanceError: {
    color: colors.list.terracotta,
  },
});
