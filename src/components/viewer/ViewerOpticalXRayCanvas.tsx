import * as FileSystem from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PixorySpace } from '../../database';
import { registerPersonalSessionCleanup } from '../../services/personalSessionCleanup';
import {
  buildOpticalXRayUniforms,
  compileOpticalXRayEffect,
  type OpticalXRayConfig,
} from '../../utils/opticalXRayShaders';
import { getSkiaModule, isSkiaRuntimeEffectAvailable } from '../../utils/postcardSkiaRuntime';

const MAX_XRAY_TEXTURE_EDGE = 1280;
const MAX_SAFE_SKIA_SURFACE_EDGE = 4096;

export interface ViewerOpticalXRayCanvasProps {
  /** Prefer thumbnail URI; when missing (`isFallbackOriginal`), auto-caps long edge to <=1280px. */
  imageUri: string;
  isFallbackOriginal?: boolean;
  imageWidth?: number;
  imageHeight?: number;
  space?: PixorySpace;
  width: number;
  height: number;
  config: OpticalXRayConfig;
}

const SkiaXRayInner = memo(function SkiaXRayInner({
  safeTextureUri,
  width,
  height,
  config,
}: {
  safeTextureUri: string;
  width: number;
  height: number;
  config: OpticalXRayConfig;
}) {
  const skiaMod = getSkiaModule();
  const effect = useMemo(
    () => (config.mode === 'off' ? null : compileOpticalXRayEffect(config.mode)),
    [config.mode],
  );
  const uniforms = useMemo(
    () => buildOpticalXRayUniforms(config, width, height),
    [config, height, width],
  );

  // Hook must be called unconditionally when mounted inside SkiaXRayInner.
  const skImage = skiaMod?.useImage ? skiaMod.useImage(safeTextureUri) : null;

  if (
    !skiaMod?.Canvas ||
    !skiaMod.Fill ||
    !skiaMod.Shader ||
    !skiaMod.ImageShader ||
    !effect ||
    !skImage
  ) {
    return null;
  }

  const SkiaCanvas = skiaMod.Canvas;
  const SkiaFill = skiaMod.Fill;
  const SkiaShader = skiaMod.Shader;
  const SkiaImageShader = skiaMod.ImageShader;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { width, height }]}>
      <SkiaCanvas style={{ width, height }}>
        <SkiaFill>
          <SkiaShader source={effect} uniforms={uniforms}>
            <SkiaImageShader
              fit="contain"
              height={height}
              image={skImage}
              width={width}
              x={0}
              y={0}
            />
          </SkiaShader>
        </SkiaFill>
      </SkiaCanvas>
    </View>
  );
});

/**
 * GPU-accelerated SkSL Master Study X-Ray overlay mounted pixel-locked inside ZoomableImageCanvas (WP5).
 * Automatically caps fallback original long-edge to <=1280px (deleting temp PNG on cleanup/lock) and
 * no-ops cleanly on legacy OTA APK builds without Skia RuntimeEffect binary.
 */
export const ViewerOpticalXRayCanvas = memo(function ViewerOpticalXRayCanvas({
  imageUri,
  isFallbackOriginal = false,
  imageWidth,
  imageHeight,
  space = 'normal',
  width,
  height,
  config,
}: ViewerOpticalXRayCanvasProps) {
  const isXRayActive = config.mode !== 'off';
  const needsFallbackDownsample =
    isFallbackOriginal &&
    !(
      typeof imageWidth === 'number' &&
      imageWidth > 0 &&
      typeof imageHeight === 'number' &&
      imageHeight > 0 &&
      Math.max(imageWidth, imageHeight) <= MAX_XRAY_TEXTURE_EDGE
    );

  const [cappedUri, setCappedUri] = useState<string | null>(
    isXRayActive && !needsFallbackDownsample ? imageUri : null,
  );
  const activeTempUriRef = useRef<string | null>(null);

  useEffect(() => {
    if (space !== 'personal') return;
    return registerPersonalSessionCleanup('viewerOpticalXRayCanvas', () => {
      setCappedUri(null);
      const stale = activeTempUriRef.current;
      activeTempUriRef.current = null;
      if (stale) {
        void FileSystem.deleteAsync(stale, { idempotent: true }).catch(() => undefined);
      }
    });
  }, [space]);

  useEffect(() => {
    if (!imageUri || !isXRayActive) {
      setCappedUri(null);
      return;
    }
    if (!needsFallbackDownsample) {
      setCappedUri(imageUri);
      return;
    }

    // Synchronously clear previous URI before async resize so Skia never reads a deleted file.
    setCappedUri(null);
    let cancelled = false;
    let tempUri: string | null = null;

    void (async () => {
      let ctx: ReturnType<typeof ImageManipulator.manipulate> | null = null;
      let rendered: Awaited<ReturnType<ReturnType<typeof ImageManipulator.manipulate>['renderAsync']>> | null = null;
      try {
        ctx = ImageManipulator.manipulate(imageUri);
        // Resize ONLY the longer edge so tall webtoons/portraits are never upscaled.
        if (
          typeof imageWidth === 'number' &&
          imageWidth > 0 &&
          typeof imageHeight === 'number' &&
          imageHeight > 0 &&
          imageHeight > imageWidth
        ) {
          ctx.resize({ height: MAX_XRAY_TEXTURE_EDGE });
        } else {
          ctx.resize({ width: MAX_XRAY_TEXTURE_EDGE });
        }
        rendered = await ctx.renderAsync();
        const saved = await rendered.saveAsync({
          format: SaveFormat.PNG,
          compress: 1,
        });
        tempUri = saved.uri;
        if (!cancelled) {
          activeTempUriRef.current = tempUri;
          setCappedUri(saved.uri);
        } else if (tempUri) {
          await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
          tempUri = null;
        }
      } catch {
        if (!cancelled) {
          setCappedUri(null);
        }
      } finally {
        if (rendered && typeof rendered.release === 'function') {
          try {
            rendered.release();
          } catch {
            // Ignore release races
          }
        }
        if (ctx && typeof ctx.release === 'function') {
          try {
            ctx.release();
          } catch {
            // Ignore release races
          }
        }
      }
    })();

    return () => {
      cancelled = true;
      if (tempUri) {
        const toDelete = tempUri;
        tempUri = null;
        if (activeTempUriRef.current === toDelete) {
          activeTempUriRef.current = null;
        }
        void FileSystem.deleteAsync(toDelete, { idempotent: true }).catch(() => undefined);
      }
    };
  }, [imageHeight, imageUri, imageWidth, isXRayActive, needsFallbackDownsample]);

  if (
    !isXRayActive ||
    !cappedUri ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_SAFE_SKIA_SURFACE_EDGE ||
    height > MAX_SAFE_SKIA_SURFACE_EDGE ||
    !isSkiaRuntimeEffectAvailable()
  ) {
    return null;
  }

  return (
    <SkiaXRayInner
      config={config}
      height={height}
      safeTextureUri={cappedUri}
      width={width}
    />
  );
});
