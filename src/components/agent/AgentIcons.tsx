/**
 * Agent 极简矢量图标与动态状态指示器（src/components/agent/AgentIcons.tsx）
 *
 * 采用与 DeepSeek Harness 一致的 16×16 细线几何轮廓美学与双圆旋转加载弧：
 * - 运行态：22% 柔和轨道圆 + 240° 旋转高亮弧（尊重系统 Reduce Motion 无障碍开关）；
 * - 静态图元：全部基于 react-native-svg 渲染，零文字/emoji 伪造图标。
 */
import React, { memo, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { colors } from '../../design/tokens';
import { resolveStatusTheme } from '../unified/statusTheme';
import type { AgentIconName } from './agentStepPresentation';

export type { AgentIconName };

export interface AgentIconProps {
  name: AgentIconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}

function AgentIconComponent({
  name,
  size = 16,
  color = colors.text.secondary,
  strokeWidth = 1.25,
}: AgentIconProps) {
  switch (name) {
    case 'globe':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M7.99986 14.0887C11.3626 14.0887 14.0886 11.3627 14.0886 7.99998C14.0886 4.63727 11.3626 1.91125 7.99986 1.91125C4.63715 1.91125 1.91113 4.63727 1.91113 7.99998C1.91113 11.3627 4.63715 14.0887 7.99986 14.0887Z"
            stroke={color}
            strokeWidth={strokeWidth}
          />
          <Path
            d="M2.34619 8H13.6538"
            stroke={color}
            strokeLinecap="square"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M7.99976 14.0889C9.23509 14.0889 10.1743 11.3629 10.1743 8.00006C10.1743 4.63739 9.23509 1.91138 7.99976 1.91138"
            stroke={color}
            strokeWidth={strokeWidth}
          />
          <Path
            d="M7.99973 14.0889C6.76445 14.0889 5.8252 11.3629 5.8252 8.00006C5.8252 4.63739 6.76445 1.91138 7.99973 1.91138"
            stroke={color}
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'search':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M6.58727 11.8586C9.55061 11.8586 11.9529 9.45637 11.9529 6.49304C11.9529 3.5297 9.55061 1.12744 6.58727 1.12744C3.62394 1.12744 1.22168 3.5297 1.22168 6.49304C1.22168 9.45637 3.62394 11.8586 6.58727 11.8586Z"
            stroke={color}
            strokeWidth={strokeWidth}
          />
          <Path
            d="M10.2991 10.3933L14.7783 14.8725"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'browse':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M4.9375 5.90295H11.0625"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M4.9375 9.02991H8.27841"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M12.5 1.32617C13.3039 1.32617 14 1.95171 14 2.77637V13.2246C13.9996 14.0489 13.3036 14.6738 12.5 14.6738H3.5C2.69637 14.6738 2.00042 14.0489 2 13.2246V2.77637C2 1.95171 2.69613 1.32617 3.5 1.32617H12.5ZM3.5 2.32617C3.1993 2.32617 3 2.55186 3 2.77637V13.2246C3.00044 13.4489 3.19963 13.6738 3.5 13.6738H12.5C12.8004 13.6738 12.9996 13.4489 13 13.2246V2.77637C13 2.55186 12.8007 2.32617 12.5 2.32617H3.5Z"
            fill={color}
          />
        </Svg>
      );

    case 'edit':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M8.85596 2.19971H4.19971C3.09514 2.19971 2.19971 3.09514 2.19971 4.19971V11.8003C2.19971 12.9049 3.09514 13.8003 4.19971 13.8003H11.8003C12.9049 13.8003 13.8003 12.9049 13.8003 11.8003V7.89893"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M7.7849 8.23878L13.888 2.13574"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'code':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M4.67398 4.25061L1.36094 7.86484C1.29085 7.9413 1.29085 8.05866 1.36094 8.13513L4.67398 11.7494"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M11.3262 4.25061L14.6392 7.86484C14.7093 7.9413 14.7093 8.05866 14.6392 8.13513L11.3262 11.7494"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M9.56222 3.62573L6.43774 12.3743"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'terminal':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M2.5 3.5L7 8L2.5 12.5"
            stroke={color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M8.5 12.5H13.5"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'plugin':
      return (
        <Svg fill="none" height={size} viewBox="-0.5 -0.5 17 17" width={size}>
          <Path
            d="M3.16143 6.59068L1.75205 8.00006L3.10619 9.35419L2.39908 10.0613L0.832948 8.49517C0.559581 8.2218 0.559582 7.77831 0.832948 7.50494L2.45432 5.88357L3.16143 6.59068ZM8.49511 15.1671C8.22176 15.4405 7.77826 15.4404 7.50489 15.1671L5.93461 13.5968L6.64172 12.8897L8 14.248L9.40938 12.8386L10.1165 13.5457L8.49511 15.1671ZM15.1671 7.50494C15.4403 7.7782 15.4401 8.22179 15.1671 8.49517L13.652 10.0102L12.9449 9.30309L14.248 8.00006L12.8897 6.64178L13.5968 5.93467L15.1671 7.50494ZM9.35414 3.10624L8 1.7521L6.69696 3.05514L5.98986 2.34803L7.50489 0.833003C7.77828 0.559981 8.22186 0.559752 8.49511 0.833003L10.0612 2.39913L9.35414 3.10624Z"
            fill={color}
          />
          <Circle cx={8} cy={8} r={1.85} stroke={color} strokeWidth={strokeWidth} />
        </Svg>
      );

    case 'memory':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M13.1967 5.1869C13.7232 4.77378 14.0003 4.30517 14.0001 3.82819C14.0003 3.3512 13.7232 2.88259 13.1967 2.46947C12.6702 2.05635 11.9128 1.71328 11.0006 1.47475C10.0885 1.23621 9.05371 1.11062 8.00039 1.1106C6.94707 1.11057 5.9123 1.23612 5.00009 1.47461C4.08742 1.71301 3.32948 2.05604 2.80249 2.46919C2.2755 2.88235 1.99805 3.35106 1.99805 3.82819C1.99805 4.30531 2.2755 4.77402 2.80249 5.18718C3.32948 5.60033 4.08742 5.94336 5.00009 6.18176C5.9123 6.42025 6.94707 6.5458 8.00039 6.54578C9.05371 6.54575 10.0885 6.42016 11.0006 6.18163C11.9128 5.94309 12.6702 5.60002 13.1967 5.1869Z"
            stroke={color}
            strokeWidth={strokeWidth}
          />
          <Path d="M2 3.80371V11.7848" stroke={color} strokeWidth={strokeWidth} />
          <Path d="M14 3.80371V11.7848" stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M2 7.81396C2 8.60524 2.63214 9.36411 3.75736 9.92363C4.88258 10.4832 6.4087 10.7975 8 10.7975C9.5913 10.7975 11.1174 10.4832 12.2426 9.92363C13.3679 9.36411 14 8.60524 14 7.81396"
            stroke={color}
            strokeWidth={strokeWidth}
          />
          <Path
            d="M2 11.7847C2 12.6081 2.63214 13.3977 3.75736 13.98C4.88258 14.5622 6.4087 14.8893 8 14.8893C9.5913 14.8893 11.1174 14.5622 12.2426 13.98C13.3679 13.3977 14 12.6081 14 11.7847"
            stroke={color}
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'context':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M5 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V13.5C2.5 14.0523 2.94772 14.5 3.5 14.5H12.5C13.0523 14.5 13.5 14.0523 13.5 13.5V3.5C13.5 2.94772 13.0523 2.5 12.5 2.5H11"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
          <Path d="M8 0.5V7.5" stroke={color} strokeLinecap="round" strokeWidth={strokeWidth} />
          <Path
            d="M5.5 5L8 7.5L10.5 5"
            stroke={color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
          <Path d="M5.5 11H10.5" stroke={color} strokeLinecap="round" strokeWidth={strokeWidth} />
        </Svg>
      );

    case 'sparkle':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M5.875 3C5.875 6.33333 7.54167 8 10.875 8C7.54167 8 5.875 9.66667 5.875 13C5.875 9.66667 4.20833 8 0.875 8C4.20833 8 5.875 6.33333 5.875 3Z"
            stroke={color}
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M12.375 1.55823C12.375 3.39156 13.2917 4.30823 15.125 4.30823C13.2917 4.30823 12.375 5.22489 12.375 7.05823C12.375 5.22489 11.4583 4.30823 9.625 4.30823C11.4583 4.30823 12.375 3.39156 12.375 1.55823Z"
            stroke={color}
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'shield':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M6.80132 2.14853C7.70663 1.80917 8.70422 1.80919 9.60952 2.14859L14.1296 3.84317V7.11961C14.1296 11.6089 10.7615 13.5975 8.20543 14.5779C5.64931 13.5975 2.28052 11.6089 2.28052 7.11961V3.84317L6.80132 2.14853Z"
            stroke={color}
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'check':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M2.5 8.5L5.7 11.7C6.1 12.1 6.75 12.08 7.12 11.65L13.75 4"
            stroke={color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'check-circle':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Circle cx={8} cy={8} r={6.25} stroke={color} strokeWidth={strokeWidth} />
          <Path
            d="M4.75 8.1L7 10.35L11.25 5.9"
            stroke={color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'warning':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M8 14.5C11.5899 14.5 14.5 11.5899 14.5 8C14.5 4.41015 11.5899 1.5 8 1.5C4.41015 1.5 1.5 4.41015 1.5 8C1.5 11.5899 4.41015 14.5 8 14.5Z"
            stroke={color}
            strokeWidth={strokeWidth}
          />
          <Path d="M8 4.4V9.3" stroke={color} strokeLinecap="round" strokeWidth={strokeWidth} />
          <Path d="M8 11.1V11.6" stroke={color} strokeLinecap="round" strokeWidth={strokeWidth + 0.3} />
        </Svg>
      );

    case 'refresh':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M14.2 8C14.2 11.4242 11.4242 14.2 8 14.2C4.57583 14.2 1.8 11.4242 1.8 8C1.8 4.57583 4.57583 1.8 8 1.8C9.85 1.8 11.55 2.58 12.8 3.85L14.2 5.2"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M14.2 2V5.2H11"
            stroke={color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'stop':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M12 3H4C3.44772 3 3 3.44772 3 4V12C3 12.5523 3.44772 13 4 13H12C12.5523 13 13 12.5523 13 12V4C13 3.44772 12.5523 3 12 3Z"
            fill={color}
          />
        </Svg>
      );

    case 'chevron-down':
      return (
        <Svg fill="none" height={size} viewBox="1 1 14 14" width={size}>
          <Path
            d="M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'chevron-up':
      return (
        <Svg fill="none" height={size} viewBox="1 1 14 14" width={size}>
          <Path
            d="M12 10L8.70711 6.70711C8.31658 6.31658 7.68342 6.31658 7.29289 6.70711L4 10"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'chevron-right':
      return (
        <Svg fill="none" height={size} viewBox="1 1 14 14" width={size}>
          <Path
            d="M6 12L9.29289 8.70711C9.68342 8.31658 9.68342 7.68342 9.29289 7.29289L6 4"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'tree-corner':
      return (
        <Svg fill="none" height={size} viewBox="0 0 9 11" width={Math.max(8, Math.round(size * 0.8))}>
          <Path
            d="M0.5 0V7C0.5 7.79565 0.81607 8.55871 1.37868 9.12132C1.94129 9.68393 2.70435 10 3.5 10H8.5"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'external-link':
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M11.7256 2.77441C12.5538 2.77469 13.2256 3.44616 13.2256 4.27441V10.1416H12.2256V4.27441C12.2256 3.99844 12.0015 3.77469 11.7256 3.77441H5.7207V2.77441H11.7256Z"
            fill={color}
          />
          <Path
            d="M2.77441 13.2255L12.3756 3.62427"
            stroke={color}
            strokeLinecap="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );

    case 'layers':
    default:
      return (
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Path
            d="M8.481371 2.304371 a1.159971 1.159971 0 0 0-.962742 0 L2.547971 4.566371 a.580029 .580029 0 0 0 0 1.0614 l4.9764 2.267829 a1.159971 1.159971 0 0 0 .962829 0 l4.9764-2.262 a.580029 .580029 0 0 0 0-1.0614Z"
            stroke={color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
          <Path
            d="M2.199971 8 a.580029 .580029 0 0 0 .336429 .527829 l4.987971 2.267742 a1.159971 1.159971 0 0 0 .957 0 l4.9764-2.262 A.580029 .580029 0 0 0 13.800029 8"
            stroke={color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={strokeWidth}
          />
        </Svg>
      );
  }
}

export const AgentIcon = memo(AgentIconComponent);

export type AgentIndicatorState =
  | 'running'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'aborted'
  | 'pending';

export interface AgentStateIndicatorProps {
  state: AgentIndicatorState;
  size?: number;
}

function AgentStateIndicatorComponent({ state, size = 14 }: AgentStateIndicatorProps) {
  const spinValue = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(enabled);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (state !== 'running' || reduceMotion) {
      spinValue.stopAnimation();
      spinValue.setValue(0);
      return;
    }
    const anim = Animated.loop(
      Animated.timing(spinValue, {
        toValue: 1,
        duration: 1350,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    anim.start();
    return () => {
      anim.stop();
    };
  }, [state, reduceMotion, spinValue]);

  const runningTheme = resolveStatusTheme('running');
  const waitingTheme = resolveStatusTheme('waiting');
  const successTheme = resolveStatusTheme('success');
  const errorTheme = resolveStatusTheme('error');
  const neutralTheme = resolveStatusTheme('neutral');

  if (state === 'running') {
    const rotate = spinValue.interpolate({
      inputRange: [0, 1],
      outputRange: ['0deg', '360deg'],
    });

    return (
      <View style={[styles.indicatorBox, { width: size, height: size }]}>
        <Svg fill="none" height={size} style={StyleSheet.absoluteFill} viewBox="0 0 16 16" width={size}>
          <Circle
            cx={8}
            cy={8}
            r={5.75}
            stroke={runningTheme.dot}
            strokeOpacity={0.22}
            strokeWidth={1.6}
          />
        </Svg>
        <Animated.View
          style={[
            styles.indicatorBox,
            { width: size, height: size, transform: reduceMotion ? [] : [{ rotate }] },
          ]}
        >
          <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
            <Path
              d="M8 2.25A5.75 5.75 0 0 1 13.75 8"
              stroke={runningTheme.dot}
              strokeLinecap="round"
              strokeWidth={1.75}
            />
          </Svg>
        </Animated.View>
      </View>
    );
  }

  if (state === 'waiting') {
    return (
      <View style={[styles.indicatorBox, { width: size, height: size }]}>
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Circle
            cx={8}
            cy={8}
            r={5.75}
            stroke={waitingTheme.dot}
            strokeOpacity={0.35}
            strokeWidth={1.4}
          />
          <Circle cx={8} cy={8} fill={waitingTheme.dot} r={2.5} />
        </Svg>
      </View>
    );
  }

  if (state === 'completed') {
    return <AgentIcon color={successTheme.dot} name="check-circle" size={size} strokeWidth={1.35} />;
  }

  if (state === 'failed') {
    return <AgentIcon color={errorTheme.dot} name="warning" size={size} strokeWidth={1.35} />;
  }

  if (state === 'aborted') {
    return (
      <View style={[styles.indicatorBox, { width: size, height: size }]}>
        <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
          <Circle cx={8} cy={8} r={5.75} stroke={neutralTheme.dot} strokeOpacity={0.45} strokeWidth={1.25} />
          <Circle cx={8} cy={8} fill={neutralTheme.dot} r={2.1} />
        </Svg>
      </View>
    );
  }

  return (
    <View style={[styles.indicatorBox, { width: size, height: size }]}>
      <Svg fill="none" height={size} viewBox="0 0 16 16" width={size}>
        <Circle cx={8} cy={8} r={5.5} stroke={colors.border.strong} strokeWidth={1.25} />
      </Svg>
    </View>
  );
}

export const AgentStateIndicator = memo(AgentStateIndicatorComponent);

const styles = StyleSheet.create({
  indicatorBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
