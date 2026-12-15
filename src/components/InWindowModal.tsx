import { useCallback, useEffect, useRef, type MutableRefObject, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  StyleSheet,
  useWindowDimensions,
  View,
  type ModalProps,
  type NativeSyntheticEvent,
} from 'react-native';

import { colors } from '../design/tokens';
import { RootOverlayPortal } from './RootOverlayPortal';

export interface InWindowModalProps extends ModalProps {
  /**
   * Optional stacking tier inside RootOverlayHost. Higher values stack above lower ones.
   */
  overlayOrder?: number;
}

function InWindowModalContent({
  accessibilityViewIsModal = true,
  animationType = 'none',
  children,
  onShowRef,
  testID,
  transparent = false,
}: {
  accessibilityViewIsModal?: boolean;
  animationType: NonNullable<ModalProps['animationType']>;
  children: ReactNode;
  onShowRef: MutableRefObject<ModalProps['onShow']>;
  testID?: string;
  transparent: boolean;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const progress = useRef(new Animated.Value(animationType === 'none' ? 1 : 0)).current;

  useEffect(() => {
    onShowRef.current?.({} as NativeSyntheticEvent<unknown>);
    if (animationType === 'none') {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: animationType === 'slide' ? 240 : 160,
      easing: animationType === 'slide' ? Easing.out(Easing.cubic) : Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    animation.start();
    return () => {
      animation.stop();
    };
  }, [animationType, onShowRef, progress]);

  const animatedStyle =
    animationType === 'slide'
      ? {
          transform: [
            {
              translateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [Math.max(windowHeight, 320), 0],
              }),
            },
          ],
        }
      : animationType === 'fade'
        ? { opacity: progress }
        : undefined;

  return (
    <View
      accessibilityViewIsModal={accessibilityViewIsModal}
      collapsable={false}
      pointerEvents="auto"
      style={[StyleSheet.absoluteFill, !transparent && styles.opaqueBackdrop]}
      testID={testID}
    >
      <Animated.View style={[styles.motionContainer, animatedStyle]}>{children}</Animated.View>
    </View>
  );
}

/**
 * Drop-in replacement for React Native's Modal that renders inside RootOverlayHost.
 * Eliminates Android Dialog focus switches that would falsely trigger MainActivity privacy blur.
 */
export function InWindowModal({
  accessibilityViewIsModal = true,
  animationType = 'none',
  children,
  onDismiss,
  onRequestClose,
  onShow,
  overlayOrder = 0,
  testID,
  transparent = false,
  visible = true,
}: InWindowModalProps) {
  const onShowRef = useRef(onShow);
  onShowRef.current = onShow;

  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;

  const handleRequestClose = useCallback(() => {
    onRequestCloseRef.current?.({} as NativeSyntheticEvent<unknown>);
  }, []);

  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const wasVisibleRef = useRef(false);

  useEffect(() => {
    if (wasVisibleRef.current && !visible) {
      onDismissRef.current?.();
    }
    wasVisibleRef.current = visible;
  }, [visible]);

  return (
    <RootOverlayPortal
      interceptBackPress
      onRequestClose={onRequestClose ? handleRequestClose : undefined}
      order={overlayOrder}
      visible={visible}
    >
      {visible ? (
        <InWindowModalContent
          accessibilityViewIsModal={accessibilityViewIsModal}
          animationType={animationType}
          onShowRef={onShowRef}
          testID={testID}
          transparent={transparent}
        >
          {children}
        </InWindowModalContent>
      ) : null}
    </RootOverlayPortal>
  );
}

const styles = StyleSheet.create({
  opaqueBackdrop: {
    // Mirrors React Native Modal's opaque white surface when transparent=false.
    backgroundColor: colors.text.inverse,
  },
  motionContainer: {
    flex: 1,
  },
});
