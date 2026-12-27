import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useStableTopInset } from '../hooks/useStableTopInset';
import {
  IP_HERO_FAILSAFE_TIMEOUT_MS,
  IP_HERO_FOCAL_POSITION,
  IP_HERO_SPRING_CONFIG,
  cancelIpHeroTransition,
  computeHeroCoverInnerTransform,
  isIpHeroTargetReady,
  markIpHeroFlightDissolving,
  resolveIpHeroTargetRect,
  shouldSkipOffscreenReverseHero,
  subscribeIpHeroTargetReady,
  subscribeIpHeroTransition,
  updateIpHeroCoverAspect,
  type IpHeroTransitionPayload,
} from '../navigation/ipHeroCoordinator';
import { buildImmersiveBackdropTheme } from '../services/imagePaletteService';
import { SecureImage } from './SecureImage';

/**
 * Pure-GPU continuous root-level IP cover morphing overlay (WP5):
 * - Zero Yoga layout thrash AND 0.00px scale/focal-point jump on BOTH small 4:5 cards
 *   and large 16:10 plates: renders the inner cover at its exact un-clipped natural cover
 *   dimensions and drives `computeHeroCoverInnerTransform` continuously across t in [0, 1].
 * - Zero stop-and-go pause at landing: begins seamless cross-dissolve during the final 12%
 *   of flight while simultaneously revealing the underlying Home card via SharedValue (0ms).
 * - Strict flight-ID animation guarding + synchronous `cancelAnimation()` before React mount.
 * - On `close`, mounts at `zIndex: 2` (strictly below FloatingRootFooter at `zIndex: 4`).
 */
export const IpHeroTransitionOverlay = memo(function IpHeroTransitionOverlay() {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const statusBarHeight = useStableTopInset();
  const reducedMotion = useReducedMotion();

  const [payload, setPayload] = useState<IpHeroTransitionPayload | null>(null);
  const [measuredAspect, setMeasuredAspect] = useState<number | null>(null);
  const progressSV = useSharedValue(0);
  const fadeOutSV = useSharedValue(1);
  const activeFlightIdSV = useSharedValue(0);
  const targetReadySV = useSharedValue(0);
  const dissolveTriggeredSV = useSharedValue(0);

  // Live source rect & image aspect shared values allow mid-flight corrections with zero restart
  const srcXSV = useSharedValue(0);
  const srcYSV = useSharedValue(0);
  const srcWSV = useSharedValue(100);
  const srcHSV = useSharedValue(100);
  const imgAspectSV = useSharedValue(1.35);

  const springDoneRef = useRef(false);
  const targetReadyRef = useRef(false);
  const dissolvingFlightRef = useRef<number | null>(null);
  const lastStartedFlightIdRef = useRef<number | null>(null);
  const readyGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handoffRafRef = useRef<number | null>(null);

  const clearPendingHandoffRaf = useCallback(() => {
    if (handoffRafRef.current != null) {
      cancelAnimationFrame(handoffRafRef.current);
      handoffRafRef.current = null;
    }
  }, []);

  useEffect(() => () => clearPendingHandoffRaf(), [clearPendingHandoffRaf]);

  const beginSmoothDissolve = useCallback(
    (flightId: number, durationMs = 55) => {
      if (dissolvingFlightRef.current === flightId) return;
      if (activeFlightIdSV.value !== flightId) return;
      dissolvingFlightRef.current = flightId;
      dissolveTriggeredSV.value = 1;
      if (readyGraceTimerRef.current) {
        clearTimeout(readyGraceTimerRef.current);
        readyGraceTimerRef.current = null;
      }
      clearPendingHandoffRaf();
      // Reveals real Home card synchronously on the UI thread via SharedValue (zero React flash)
      markIpHeroFlightDissolving(flightId);
      cancelAnimation(fadeOutSV);
      if (durationMs <= 0) {
        // Atomic same-frame handoff on close landing: avoid semi-transparent double-image flash
        fadeOutSV.value = 0;
        handoffRafRef.current = requestAnimationFrame(() => {
          handoffRafRef.current = null;
          if (activeFlightIdSV.value === flightId) {
            cancelIpHeroTransition(flightId);
          }
        });
        return;
      }
      fadeOutSV.value = withTiming(
        0,
        { duration: durationMs, easing: Easing.out(Easing.quad) },
        (faded) => {
          if (faded && activeFlightIdSV.value === flightId) {
            runOnJS(cancelIpHeroTransition)(flightId);
          }
        },
      );
    },
    [activeFlightIdSV, clearPendingHandoffRaf, dissolveTriggeredSV, fadeOutSV],
  );

  useEffect(() => {
    return subscribeIpHeroTransition((next) => {
      if (!next || reducedMotion) {
        clearPendingHandoffRaf();
        cancelAnimation(progressSV);
        cancelAnimation(fadeOutSV);
        activeFlightIdSV.value = 0;
        dissolveTriggeredSV.value = 0;
        targetReadySV.value = 0;
        lastStartedFlightIdRef.current = null;
        dissolvingFlightRef.current = null;
        setPayload(null);
        setMeasuredAspect(null);
        return;
      }

      if (
        next.direction === 'close' &&
        shouldSkipOffscreenReverseHero(next.sourceRect, screenHeight, statusBarHeight)
      ) {
        cancelIpHeroTransition(next.flightId);
        return;
      }

      srcXSV.value = next.sourceRect.x;
      srcYSV.value = next.sourceRect.y;
      srcWSV.value = Math.max(1, next.sourceRect.width);
      srcHSV.value = Math.max(1, next.sourceRect.height);

      if (lastStartedFlightIdRef.current === next.flightId) {
        return;
      }

      const fallbackAspect = screenWidth / Math.max(1, statusBarHeight + 244);
      const initAspect =
        next.coverAspectRatio &&
        Number.isFinite(next.coverAspectRatio) &&
        next.coverAspectRatio > 0.05 &&
        next.coverAspectRatio < 20
          ? next.coverAspectRatio
          : fallbackAspect;

      // Synchronously reset shared values BEFORE setPayload(next) so Frame 0 never renders stale state
      clearPendingHandoffRaf();
      cancelAnimation(progressSV);
      cancelAnimation(fadeOutSV);
      activeFlightIdSV.value = next.flightId;
      progressSV.value = 0;
      fadeOutSV.value = 1;
      dissolveTriggeredSV.value = 0;
      imgAspectSV.value = initAspect;

      const initiallyReady =
        next.direction === 'close' || isIpHeroTargetReady(next.space, next.ipId);
      targetReadyRef.current = initiallyReady;
      targetReadySV.value = initiallyReady ? 1 : 0;
      springDoneRef.current = false;
      dissolvingFlightRef.current = null;
      setMeasuredAspect(next.coverAspectRatio ?? null);
      setPayload(next);
    });
  }, [
    activeFlightIdSV,
    clearPendingHandoffRaf,
    dissolveTriggeredSV,
    fadeOutSV,
    imgAspectSV,
    progressSV,
    reducedMotion,
    screenHeight,
    screenWidth,
    srcHSV,
    srcWSV,
    srcXSV,
    srcYSV,
    statusBarHeight,
    targetReadySV,
  ]);

  const flightId = payload?.flightId ?? null;

  useEffect(() => {
    if (!payload || payload.direction !== 'open' || flightId == null) return;
    if (isIpHeroTargetReady(payload.space, payload.ipId)) {
      targetReadyRef.current = true;
      targetReadySV.value = 1;
      return;
    }
    return subscribeIpHeroTargetReady((readySpace, readyIpId) => {
      if (readySpace !== payload.space || readyIpId !== payload.ipId) return;
      targetReadyRef.current = true;
      targetReadySV.value = 1;
      if (springDoneRef.current || progressSV.value >= 0.975) {
        beginSmoothDissolve(flightId, 35);
      }
    });
  }, [beginSmoothDissolve, flightId, payload, progressSV, targetReadySV]);

  const isCloseDirection = payload?.direction === 'close';
  const isCloseDirectionSV = useSharedValue(false);
  isCloseDirectionSV.value = isCloseDirection;

  // Continuous seamless handoff: open dissolves at p >= 0.975; close locks all the way to p >= 0.996
  // and swaps atomically so the stationary Home card never flashes beneath a moving semi-transparent overlay.
  useAnimatedReaction(
    () => ({
      p: progressSV.value,
      fid: activeFlightIdSV.value,
      ready: targetReadySV.value,
      dissolved: dissolveTriggeredSV.value,
      closing: isCloseDirectionSV.value,
    }),
    (cur) => {
      if (cur.fid <= 0 || cur.dissolved === 1) return;
      const threshold = cur.closing ? 0.996 : 0.975;
      if (cur.p >= threshold && cur.ready === 1) {
        dissolveTriggeredSV.value = 1;
        runOnJS(beginSmoothDissolve)(cur.fid, cur.closing ? 0 : 35);
      }
    },
    [beginSmoothDissolve, isCloseDirectionSV],
  );

  // Cancel only in-flight OPEN transition on Android hardware back (never abort a freshly launched CLOSE flight)
  useEffect(() => {
    if (!payload || payload.direction !== 'open' || flightId == null) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      cancelIpHeroTransition(flightId);
      return false;
    });
    return () => sub.remove();
  }, [flightId, payload]);

  useEffect(() => {
    if (!payload || flightId == null) return;
    lastStartedFlightIdRef.current = flightId;
    activeFlightIdSV.value = flightId;

    cancelAnimation(progressSV);
    cancelAnimation(fadeOutSV);
    progressSV.value = 0;
    fadeOutSV.value = 1;

    const failsafe = setTimeout(() => {
      cancelIpHeroTransition(flightId);
    }, IP_HERO_FAILSAFE_TIMEOUT_MS);

    const onSpringSettled = () => {
      if (activeFlightIdSV.value !== flightId) return;
      springDoneRef.current = true;
      if (payload.direction === 'close') {
        beginSmoothDissolve(flightId, 0);
      } else if (targetReadyRef.current) {
        beginSmoothDissolve(flightId, 45);
      } else {
        readyGraceTimerRef.current = setTimeout(() => {
          beginSmoothDissolve(flightId, 45);
        }, 45);
      }
    };

    progressSV.value = withSpring(1, IP_HERO_SPRING_CONFIG, (finished) => {
      if (finished && activeFlightIdSV.value === flightId) {
        runOnJS(onSpringSettled)();
      }
    });

    return () => {
      clearTimeout(failsafe);
      if (readyGraceTimerRef.current) {
        clearTimeout(readyGraceTimerRef.current);
        readyGraceTimerRef.current = null;
      }
      if (activeFlightIdSV.value === flightId) {
        cancelAnimation(progressSV);
        cancelAnimation(fadeOutSV);
      }
    };
  }, [activeFlightIdSV, beginSmoothDissolve, fadeOutSV, flightId, payload, progressSV]);

  const fallbackTargetRect = resolveIpHeroTargetRect(screenWidth, statusBarHeight);
  const targetRect = useMemo(() => {
    const measured = payload?.targetRect;
    if (measured && measured.width >= 240 && measured.height >= 120) {
      return {
        x: 0,
        y: 0,
        width: screenWidth,
        height: measured.height,
      };
    }
    return fallbackTargetRect;
  }, [fallbackTargetRect, payload?.targetRect, screenWidth]);

  const backdropTheme = useMemo(
    () => buildImmersiveBackdropTheme(payload?.accentColor ?? null, null),
    [payload?.accentColor],
  );

  const sourceRadius = payload?.sourceRadius ?? 4;
  const heroOffsetY = payload?.heroOffsetY ?? 0;

  // Un-clipped natural cover dimensions for the inner image box (prevents pre-clipping black bars)
  const resolvedAspect = useMemo(() => {
    const candidate = measuredAspect ?? payload?.coverAspectRatio ?? null;
    if (candidate && Number.isFinite(candidate) && candidate > 0.05 && candidate < 20) {
      return candidate;
    }
    return targetRect.width / Math.max(1, targetRect.height);
  }, [measuredAspect, payload?.coverAspectRatio, targetRect.height, targetRect.width]);

  // Keep imgAspectSV locked identically to resolvedAspect so baseImageLayout and inner transform never diverge
  useEffect(() => {
    imgAspectSV.value = resolvedAspect;
  }, [imgAspectSV, resolvedAspect]);

  const baseImageLayout = useMemo(() => {
    const baseImgW = Math.max(targetRect.width, targetRect.height * resolvedAspect);
    const baseImgH = baseImgW / resolvedAspect;
    return {
      height: baseImgH,
      left: (targetRect.width - baseImgW) * 0.5,
      top: (targetRect.height - baseImgH) * 0.5,
      width: baseImgW,
    };
  }, [resolvedAspect, targetRect.height, targetRect.width]);

  // Pure GPU transform on locked targetRect clipping frame — ZERO Yoga re-layout during flight
  const cardAnimStyle = useAnimatedStyle(() => {
    if (!payload) {
      return { opacity: 0 };
    }
    const p = progressSV.value;
    const t = isCloseDirection ? 1 - p : p; // 0 = Home card, 1 = Detail Hero
    const invT = 1 - t;

    const destW = Math.max(1, targetRect.width);
    const destH = Math.max(1, targetRect.height);
    const srcW = srcWSV.value;
    const srcH = srcHSV.value;
    const startScaleX = srcW / destW;
    const startScaleY = srcH / destH;

    const deltaX = srcXSV.value + srcW * 0.5 - (targetRect.x + destW * 0.5);
    const deltaY = srcYSV.value + srcH * 0.5 - (targetRect.y + destH * 0.5);

    const scaleX = startScaleX + (1 - startScaleX) * t;
    const scaleY = startScaleY + (1 - startScaleY) * t;
    const translateX = deltaX * invT;
    const translateY = isCloseDirection
      ? heroOffsetY * t + deltaY * invT
      : deltaY * invT;

    const meanScale = Math.max(0.25, Math.sqrt(Math.max(0.01, scaleX * scaleY)));
    const compensatedRadius = (sourceRadius * invT) / meanScale;

    return {
      borderRadius: Math.max(0, compensatedRadius),
      opacity: fadeOutSV.value,
      transform: [{ translateX }, { translateY }, { scaleX }, { scaleY }],
    };
  }, [heroOffsetY, isCloseDirection, payload, sourceRadius, srcHSV, srcWSV, srcXSV, srcYSV, targetRect]);

  // Exact dual-endpoint cover interpolation: 0.00px zoom & 30% focal-point error on both 4:5 and 16:10 cards
  const innerCounterAspectStyle = useAnimatedStyle(() => {
    if (!payload) {
      return {};
    }
    const p = progressSV.value;
    const t = isCloseDirection ? 1 - p : p;
    const xform = computeHeroCoverInnerTransform(
      srcWSV.value,
      srcHSV.value,
      targetRect.width,
      targetRect.height,
      imgAspectSV.value,
      t,
    );
    return {
      transform: [
        { translateY: xform.innerTranslateY },
        { scaleX: xform.innerScaleX },
        { scaleY: xform.innerScaleY },
      ],
    };
  }, [imgAspectSV, isCloseDirection, payload, srcHSV, srcWSV, targetRect]);

  // Smoothly fade in the exact IpDetailScreen top scrim & atmospheric bottom dissolve during expansion
  const scrimRevealStyle = useAnimatedStyle(
    () => ({
      opacity: isCloseDirection
        ? interpolate(progressSV.value, [0.02, 0.72], [1, 0], Extrapolation.CLAMP)
        : interpolate(progressSV.value, [0.04, 0.82], [0, 1], Extrapolation.CLAMP),
    }),
    [isCloseDirection],
  );

  // Personal space smooth optical de-blur (Home blurred card <-> sharp unlocked Detail Hero)
  const blurredLayerStyle = useAnimatedStyle(
    () => ({
      opacity: isCloseDirection
        ? interpolate(progressSV.value, [0.08, 0.82], [0, 1], Extrapolation.CLAMP)
        : interpolate(progressSV.value, [0.08, 0.80], [1, 0], Extrapolation.CLAMP),
    }),
    [isCloseDirection],
  );

  // Gentle exit atmospheric wash ONLY during close so the lower screen dissolves back to Home smoothly
  const closeWashStyle = useAnimatedStyle(
    () => ({
      opacity: isCloseDirection
        ? interpolate(progressSV.value, [0, 0.62], [0.42, 0], Extrapolation.CLAMP) * fadeOutSV.value
        : 0,
    }),
    [isCloseDirection],
  );

  const handleCoverLoad = useCallback(
    (event: { source?: { width?: number; height?: number } }) => {
      const w = event?.source?.width;
      const h = event?.source?.height;
      if (w && h && w > 0 && h > 0) {
        const ratio = w / h;
        imgAspectSV.value = ratio;
        setMeasuredAspect((prev) => (prev && Math.abs(prev - ratio) < 0.002 ? prev : ratio));
        if (payload) {
          updateIpHeroCoverAspect(payload.space, payload.ipId, ratio);
        }
      }
    },
    [imgAspectSV, payload],
  );

  const hasBlurDissolve = Boolean(
    payload && typeof payload.coverBlurRadius === 'number' && payload.coverBlurRadius > 0,
  );

  // Keep lightweight root host persistently mounted so Android never tears down a full-screen
  // hardware compositor surface at the exact landing frame (prevents whole-page return flicker).
  return (
    <View
      collapsable={false}
      pointerEvents="none"
      style={[
        styles.root,
        payload ? (isCloseDirection ? styles.rootClose : styles.rootOpen) : styles.rootIdle,
      ]}
    >
      {payload && isCloseDirection ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: backdropTheme.baseSolidColor },
            closeWashStyle,
          ]}
        />
      ) : null}

      {payload ? (
      <Animated.View
        style={[
          styles.flyingFrame,
          {
            height: targetRect.height,
            left: targetRect.x,
            top: targetRect.y,
            width: targetRect.width,
          },
          cardAnimStyle,
        ]}
      >
        <Animated.View
          style={[
            styles.innerImageHost,
            baseImageLayout,
            innerCounterAspectStyle,
          ]}
        >
          {/* Bottom sharp cover image (rendered at exact un-clipped cover dimensions, matching Home decodeFormat) */}
          <SecureImage
            contentFit="cover"
            contentPosition={IP_HERO_FOCAL_POSITION}
            decodeFormat="rgb"
            onLoad={handleCoverLoad}
            priority="high"
            space={payload.space}
            style={StyleSheet.absoluteFill}
            transition={0}
            uri={payload.coverUri}
          />

          {/* Top blurred cover image for silky blur -> sharp focus pull in personal space */}
          {hasBlurDissolve ? (
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, blurredLayerStyle]}>
              <SecureImage
                blurRadius={payload.coverBlurRadius}
                contentFit="cover"
                contentPosition={IP_HERO_FOCAL_POSITION}
                decodeFormat="rgb"
                priority="high"
                space={payload.space}
                style={StyleSheet.absoluteFill}
                transition={0}
                uri={payload.coverUri}
              />
            </Animated.View>
          ) : null}
        </Animated.View>

        {/* Exact IpDetailScreen top status-bar scrim & atmospheric bottom fade synced into the flight */}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, scrimRevealStyle]}>
          <LinearGradient
            colors={['rgba(12, 16, 24, 0.44)', 'rgba(12, 16, 24, 0.14)', 'rgba(12, 16, 24, 0)']}
            locations={[0, 0.52, 1]}
            style={[styles.heroTopScrim, { height: statusBarHeight + 68 }]}
          />
          <LinearGradient
            colors={backdropTheme.heroFadeColors}
            locations={[0, 0.52, 1]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </Animated.View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
  },
  rootIdle: {
    opacity: 0,
    zIndex: -1,
  },
  rootOpen: {
    zIndex: 18,
  },
  rootClose: {
    // Strictly above Home base layer (0) and strictly below FloatingRootFooter (4)
    zIndex: 2,
  },
  flyingFrame: {
    backgroundColor: 'transparent',
    overflow: 'hidden',
    position: 'absolute',
  },
  innerImageHost: {
    position: 'absolute',
  },
  heroTopScrim: {
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
});
