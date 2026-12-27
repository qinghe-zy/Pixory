/**
 * Safe runtime probe for `react-native-view-shot`.
 * Avoids throwing `TurboModuleRegistry.getEnforcing("RNViewShot")` on older OTA APK builds.
 */

export type ViewShotCaptureRefFn = (
  viewRef: unknown,
  options?: {
    format?: 'png' | 'jpg' | 'webp';
    quality?: number;
    width?: number;
    height?: number;
    result?: 'tmpfile' | 'base64' | 'data-uri' | 'zip-base64';
  },
) => Promise<string>;

let probeDone = false;
let cachedFn: ViewShotCaptureRefFn | null = null;

export function getSafeCaptureRef(): ViewShotCaptureRefFn | null {
  if (probeDone) {
    return cachedFn;
  }
  probeDone = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      NativeModules?: Record<string, unknown>;
      TurboModuleRegistry?: { get?: (name: string) => unknown };
    };
    const nativeMod =
      (typeof rn?.TurboModuleRegistry?.get === 'function'
        ? rn.TurboModuleRegistry.get('RNViewShot')
        : null) ?? rn?.NativeModules?.RNViewShot;
    if (!nativeMod) {
      cachedFn = null;
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-view-shot') as { captureRef?: unknown };
    if (mod && typeof mod.captureRef === 'function') {
      cachedFn = mod.captureRef as ViewShotCaptureRefFn;
      return cachedFn;
    }
  } catch {
    cachedFn = null;
  }
  return null;
}

export function isNativeViewShotAvailable(): boolean {
  return getSafeCaptureRef() !== null;
}
