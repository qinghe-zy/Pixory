import React, { createContext, useContext, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  useAnimatedSensor,
  SensorType,
  useDerivedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';

export const MagneticCardContext = createContext<{
  rotateX: SharedValue<number>;
  rotateY: SharedValue<number>;
  pitch: SharedValue<number>;
  roll: SharedValue<number>;
  gyroSensitivity: number;
} | null>(null);

export interface MagneticCardContainerProps {
  children: React.ReactNode;
  /** 最大旋转角度 (deg) */
  maxRotation?: number;
  /** 拖动距离对旋转的响应因子 */
  rotationFactor?: number;
  /** 陀螺仪敏感度 (将旋转角速度映射为物理偏转角度) */
  gyroSensitivity?: number;
}

/**
 * 磁吸卡片容器组件 (Magnetic Card Container)
 * 
 * 专为图片、海报、封面设计。
 * 提供无失真的 3D 偏转、Z轴景深悬浮反馈。
 * 并且结合了陀螺仪 (Gyroscope) 动量，在倾斜手机时会产生微妙的物理阻尼晃动。
 */
export function MagneticCardContainer({
  children,
  maxRotation = 12,
  rotationFactor = 0.08,
  gyroSensitivity = 4,
}: MagneticCardContainerProps) {
  const reducedMotion = useReducedMotion();
  const isPressed = useSharedValue(false);
  const rotateX = useSharedValue(0);
  const rotateY = useSharedValue(0);
  const scale = useSharedValue(1);

  // 优先使用 ROTATION (地磁+陀螺仪绝对旋转)，因为其物理顺滑感和体验更好。
  // 但在某些设备上如果被禁用或无传感器，会静默返回全 0。此时回退到几乎 100% 兼容的 GRAVITY (重力加速)。
  const rotation = useAnimatedSensor(SensorType.ROTATION, { interval: 16 });
  const gravity = useAnimatedSensor(SensorType.GRAVITY, { interval: 16 });

  // 记录 ROTATION 是否真实产生了数据
  const hasRotationData = useSharedValue(false);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!reducedMotion)
        .minDistance(6)
        .onBegin(() => {
          isPressed.value = true;
          // Z轴悬浮：轻微压扁阴影并缩小，模拟真实按下
          scale.value = withSpring(0.96, { damping: 15, stiffness: 300 });
        })
        .onUpdate((e) => {
          const nextRotateY = e.translationX * rotationFactor;
          const nextRotateX = -e.translationY * rotationFactor;

          rotateX.value = Math.max(-maxRotation, Math.min(maxRotation, nextRotateX));
          rotateY.value = Math.max(-maxRotation, Math.min(maxRotation, nextRotateY));
        })
        .onFinalize((e) => {
          isPressed.value = false;

          // 物理学阻尼谐振子 (Damped Harmonic Oscillator)
          // 用户要求：摆动时间长一点，慢慢衰减能量，但不要太慢（加快频率，降低阻尼）
          const springConfig = { mass: 0.8, damping: 5, stiffness: 220 };

          const velocityX = -e.velocityY * rotationFactor;
          const velocityY = e.velocityX * rotationFactor;

          rotateX.value = withSpring(0, { ...springConfig, velocity: velocityX });
          rotateY.value = withSpring(0, { ...springConfig, velocity: velocityY });

          // Z轴缩放不需要那么长时间的余振，采用独立的高阻尼配置
          scale.value = withSpring(1, { mass: 1, damping: 18, stiffness: 200 });
        }),
    [isPressed, maxRotation, reducedMotion, rotateX, rotateY, rotationFactor, scale],
  );

  // 平滑物理倾斜角度。动态判断并选择传感器数据源。
  // 优化物理手感：降低阻尼 (damping) 并微调刚度 (stiffness)，使得光效跟随手腕滑动时产生极其丝滑的“流体滞后感”和微小回弹。
  const sensorSpringConfig = { damping: 28, stiffness: 55, mass: 0.8 };

  const smoothedPitch = useDerivedValue(() => {
    if (reducedMotion) {
      return 0;
    }
    const rawPitch = rotation.sensor.value?.pitch ?? 0;
    const rawRoll = rotation.sensor.value?.roll ?? 0;
    const rawYaw = rotation.sensor.value?.yaw ?? 0;
    const rPitch = Number.isFinite(rawPitch) ? rawPitch : 0;
    const rRoll = Number.isFinite(rawRoll) ? rawRoll : 0;
    const rYaw = Number.isFinite(rawYaw) ? rawYaw : 0;

    if (!hasRotationData.value && (rPitch !== 0 || rRoll !== 0 || rYaw !== 0)) {
      hasRotationData.value = true;
    }

    if (hasRotationData.value) {
      return withSpring(rPitch * 8, sensorSpringConfig);
    } else {
      const rawGravityY = gravity.sensor.value?.y ?? 0;
      const gY = Number.isFinite(rawGravityY) ? rawGravityY : 0;
      return withSpring((gY / 9.81) * 6, sensorSpringConfig);
    }
  });

  const smoothedRoll = useDerivedValue(() => {
    if (reducedMotion) {
      return 0;
    }
    if (hasRotationData.value) {
      const rawRoll = rotation.sensor.value?.roll ?? 0;
      const rRoll = Number.isFinite(rawRoll) ? rawRoll : 0;
      return withSpring(rRoll * 8, sensorSpringConfig);
    } else {
      const rawGravityX = gravity.sensor.value?.x ?? 0;
      const gX = Number.isFinite(rawGravityX) ? rawGravityX : 0;
      return withSpring((gX / 9.81) * 6, sensorSpringConfig);
    }
  });

  const animatedStyle = useAnimatedStyle(() => {
    return {
      zIndex: isPressed.value ? 99 : 0,
      elevation: isPressed.value ? 99 : 0,
      transform: [
        { perspective: 800 }, // 创造 3D 景深
        { scale: scale.value },
        { rotateX: `${rotateX.value}deg` }, // 卡片本身只受手势翻转影响
        { rotateY: `${rotateY.value}deg` },
      ],
    };
  });

  const contextValue = useMemo(
    () => ({
      rotateX,
      rotateY,
      pitch: smoothedPitch,
      roll: smoothedRoll,
      gyroSensitivity,
    }),
    [gyroSensitivity, rotateX, rotateY, smoothedPitch, smoothedRoll],
  );

  return (
    <MagneticCardContext.Provider value={contextValue}>
      <GestureDetector gesture={panGesture}>
        <Animated.View style={[animatedStyle]} collapsable={false}>
          {children}
        </Animated.View>
      </GestureDetector>
    </MagneticCardContext.Provider>
  );
}

export interface GyroSpecularHighlightProps {
  /** 高光的最大强度 (0~1) */
  intensity?: number;
}

interface MagneticCardContextValue {
  rotateX: SharedValue<number>;
  rotateY: SharedValue<number>;
  pitch: SharedValue<number>;
  roll: SharedValue<number>;
  gyroSensitivity: number;
}

/**
 * 陀螺仪响应式微高光 (Gyro-Reactive Specular Highlight)
 * 必须放置在 MagneticCardContainer 的子节点内 (建议包裹在设置了 overflow: hidden 的内容层中)
 */
export function GyroSpecularHighlight({ intensity = 0.5 }: GyroSpecularHighlightProps) {
  const context = useContext(MagneticCardContext);
  if (!context) {
    console.warn('GyroSpecularHighlight must be used inside a MagneticCardContainer');
    return null;
  }

  return <GyroSpecularHighlightInner context={context} intensity={intensity} />;
}

function GyroSpecularHighlightInner({
  context,
  intensity,
}: {
  context: MagneticCardContextValue;
  intensity: number;
}) {
  // 前沿高光算法 1：Sheen (高光面反射)
  const animatedSheenStyle = useAnimatedStyle(() => {
    const dragTx = -context.rotateY.value * 25;
    const dragTy = -context.rotateX.value * 25;
    const sensorTx = -context.roll.value * context.gyroSensitivity * 15;
    const sensorTy = -context.pitch.value * context.gyroSensitivity * 15;

    const tx = dragTx + sensorTx;
    const ty = dragTy + sensorTy;

    const tiltMagnitude = Math.sqrt(tx * tx + ty * ty);
    const fresnelOpacity = Math.min(1, 0.4 + tiltMagnitude / 150);

    // 等比例重标高光条位置以匹配 220% 有界容器（避免 800% 超大画布触发 Android OOM/过绘）
    return {
      transform: [
        { translateX: tx * 1.6 },
        { translateY: ty * 1.6 },
        { rotate: '35deg' },
      ],
      opacity: intensity * fresnelOpacity,
    };
  });

  // 前沿高光算法 2：Ambient Glow (环境柔光光源)
  // 使用有界轻量渐变更替 800% SVG 位图，彻底规避 Android RecordingCanvas 超大 Bitmap 崩溃
  const animatedAmbientStyle = useAnimatedStyle(() => {
    const tx =
      -context.rotateY.value * 25 - context.roll.value * context.gyroSensitivity * 15;
    const ty =
      -context.rotateX.value * 25 - context.pitch.value * context.gyroSensitivity * 15;

    return {
      transform: [
        { translateX: tx * 0.5 },
        { translateY: ty * 0.5 },
      ],
      opacity: intensity * 0.7,
    };
  });

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* 底层空间：有界交叉柔光环境漫反射（零 SvgView 位图分配） */}
      <Animated.View style={[StyleSheet.absoluteFill, animatedAmbientStyle]}>
        <View style={{ position: 'absolute', width: '140%', height: '140%', top: '-20%', left: '-20%' }}>
          <LinearGradient
            colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.22)', 'rgba(255,255,255,0)']}
            locations={[0.08, 0.5, 0.92]}
            start={{ x: 0.15, y: 0.1 }}
            end={{ x: 0.85, y: 0.9 }}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.16)', 'rgba(255,255,255,0)']}
            locations={[0.12, 0.5, 0.88]}
            start={{ x: 0.85, y: 0.15 }}
            end={{ x: 0.15, y: 0.85 }}
            style={StyleSheet.absoluteFill}
          />
        </View>
      </Animated.View>

      {/* 顶层空间：Directional Sheen 镜面高光带 (融合微小色散 Chromatic Aberration) */}
      <Animated.View style={[StyleSheet.absoluteFill, animatedSheenStyle]}>
        <View style={{ position: 'absolute', width: '220%', height: '220%', top: '-60%', left: '-60%' }}>
          {/* 红橙色散边 (稍稍向左偏移) */}
          <LinearGradient
            colors={['rgba(255,100,0,0)', 'rgba(255,100,0,0)', 'rgba(255,100,0,0.15)', 'rgba(255,100,0,0)', 'rgba(255,100,0,0)']}
            locations={[0, 0.39, 0.473, 0.514, 1]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
          {/* 主白光体 */}
          <LinearGradient
            colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0)', 'rgba(255,255,255,0.05)', 'rgba(255,255,255,0.7)', 'rgba(255,255,255,0.05)', 'rgba(255,255,255,0)', 'rgba(255,255,255,0)']}
            locations={[0, 0.364, 0.46, 0.5, 0.54, 0.636, 1]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
          {/* 青蓝色散边 (稍稍向右偏移) */}
          <LinearGradient
            colors={['rgba(0,150,255,0)', 'rgba(0,150,255,0)', 'rgba(0,150,255,0.15)', 'rgba(0,150,255,0)', 'rgba(0,150,255,0)']}
            locations={[0, 0.486, 0.527, 0.61, 1]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </View>
      </Animated.View>
    </View>
  );
}
