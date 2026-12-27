/**
 * Safe three-stage runtime probe for `@shopify/react-native-skia`.
 *
 * Android OTA Guardrail #1:
 * NEVER call `require('@shopify/react-native-skia')` directly without first checking the native
 * module registry — on older 2.9.6 APK clients receiving a JS-only OTA bundle, Metro includes the
 * JS wrapper while the native C++/JSI Skia binary is absent, so a bare `require()` can throw during
 * module evaluation or JSI initialization.
 */

export interface SkiaRuntimeEffectHandle {
  makeShader?: (uniforms: number[]) => unknown;
}

export interface SkiaParagraphHandle {
  layout: (width: number) => void;
  getHeight?: () => number;
  dispose?: () => void;
}

export interface SkiaParagraphBuilderHandle {
  pushStyle: (style: Record<string, unknown>) => SkiaParagraphBuilderHandle;
  addText: (text: string) => SkiaParagraphBuilderHandle;
  pop?: () => SkiaParagraphBuilderHandle;
  build: () => SkiaParagraphHandle;
  dispose?: () => void;
}

export interface SkiaRuntimeModule {
  Canvas: React.ComponentType<Record<string, unknown>>;
  Path: React.ComponentType<Record<string, unknown>>;
  Group?: React.ComponentType<Record<string, unknown>>;
  Paint?: React.ComponentType<Record<string, unknown>>;
  Rect?: React.ComponentType<Record<string, unknown>>;
  RoundedRect?: React.ComponentType<Record<string, unknown>>;
  Oval?: React.ComponentType<Record<string, unknown>>;
  Circle?: React.ComponentType<Record<string, unknown>>;
  Image?: React.ComponentType<Record<string, unknown>>;
  Fill?: React.ComponentType<Record<string, unknown>>;
  Shader?: React.ComponentType<Record<string, unknown>>;
  RuntimeShader?: React.ComponentType<Record<string, unknown>>;
  BackdropFilter?: React.ComponentType<Record<string, unknown>>;
  Paragraph?: React.ComponentType<Record<string, unknown>>;
  Mask?: React.ComponentType<Record<string, unknown>>;
  LinearGradient?: React.ComponentType<Record<string, unknown>>;
  RadialGradient?: React.ComponentType<Record<string, unknown>>;
  Shadow?: React.ComponentType<Record<string, unknown>>;
  Turbulence?: React.ComponentType<Record<string, unknown>>;
  FractalNoise?: React.ComponentType<Record<string, unknown>>;
  DisplacementMap?: React.ComponentType<Record<string, unknown>>;
  Blur?: React.ComponentType<Record<string, unknown>>;
  BlurMask?: React.ComponentType<Record<string, unknown>>;
  ImageShader?: React.ComponentType<Record<string, unknown>>;
  TextAlign?: { Left: number; Right: number; Center: number };
  useImage?: (source: unknown) => unknown;
  vec?: (x: number, y: number) => { x: number; y: number };
  Skia: {
    Paint?: () => {
      setShader?: (shader: unknown) => void;
      dispose?: () => void;
    };
    XYWHRect?: (x: number, y: number, w: number, h: number) => unknown;
    RRectXY?: (rect: unknown, rx: number, ry: number) => unknown;
    Color?: (color: string) => unknown;
    Path: {
      Make: () => unknown;
      MakeFromSVGString?: (svg: string) => unknown;
    };
    ParagraphBuilder?: {
      Make: (
        paragraphStyle?: Record<string, unknown>,
        typefaceProvider?: unknown,
      ) => SkiaParagraphBuilderHandle;
    };
    RuntimeEffect?: {
      Make: (sksl: string) => SkiaRuntimeEffectHandle | null;
    };
    Surface?: {
      MakeOffscreen?: (width: number, height: number) => {
        getCanvas?: () => {
          drawRect?: (rect: unknown, paint: unknown) => void;
          drawPaint?: (paint: unknown) => void;
        };
        flush?: () => void;
        makeImageSnapshot?: () => unknown;
        dispose?: () => void;
      } | null;
    };
  };
}

let cachedProbeDone = false;
let cachedSkiaModule: SkiaRuntimeModule | null = null;
let testOverrideAvailable: boolean | null = null;

function hasNativeSkiaBinding(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      NativeModules?: Record<string, unknown>;
      TurboModuleRegistry?: { get?: (name: string) => unknown };
    };
    const turboHit =
      typeof rn?.TurboModuleRegistry?.get === 'function'
        ? Boolean(
            rn.TurboModuleRegistry.get('RNSkiaModule') ??
              rn.TurboModuleRegistry.get('RNSkia'),
          )
        : false;
    if (turboHit) return true;
    const legacyModules = rn?.NativeModules;
    return Boolean(legacyModules?.RNSkiaModule ?? legacyModules?.RNSkia);
  } catch {
    return false;
  }
}

function probeSkiaOnce(): SkiaRuntimeModule | null {
  if (cachedProbeDone) {
    return cachedSkiaModule;
  }
  cachedProbeDone = true;

  // Stage 1: Verify native binary registration BEFORE touching Skia's JS bundle
  if (!hasNativeSkiaBinding()) {
    cachedSkiaModule = null;
    return null;
  }

  // Stage 2: Lazy require only when native module is confirmed present
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@shopify/react-native-skia') as Partial<SkiaRuntimeModule> | null;
    // Stage 3: Verify JSI SkiaApi + Path.Make + Canvas are live
    const globalObj = globalThis as Record<string, unknown>;
    const hasJsi = globalObj.SkiaApi != null;
    if (
      hasJsi &&
      mod &&
      typeof mod.Canvas === 'function' &&
      typeof mod.Path === 'function' &&
      typeof mod.Skia?.Path?.Make === 'function'
    ) {
      cachedSkiaModule = mod as SkiaRuntimeModule;
      return cachedSkiaModule;
    }
  } catch {
    // Fall through cleanly to null
  }

  cachedSkiaModule = null;
  return null;
}

export function getSkiaModule(): SkiaRuntimeModule | null {
  if (testOverrideAvailable === false) return null;
  return probeSkiaOnce();
}

export function isSkiaRuntimeAvailable(): boolean {
  if (testOverrideAvailable !== null) {
    return testOverrideAvailable;
  }
  return probeSkiaOnce() !== null;
}

/**
 * Checks whether Skia SkSL RuntimeEffect shaders + Fill/Shader components are safely available
 * on the current native runtime (returns false on legacy 2.9.6 OTA clients without Skia binary).
 */
export function isSkiaRuntimeEffectAvailable(): boolean {
  if (testOverrideAvailable === false) {
    return false;
  }
  const mod = probeSkiaOnce();
  if (!mod) {
    return false;
  }
  return (
    typeof mod.Skia?.RuntimeEffect?.Make === 'function' &&
    typeof mod.Fill === 'function' &&
    typeof mod.Shader === 'function'
  );
}

/**
 * Checks whether Skia Liquid Glass local `<Group layer={<Paint><RuntimeShader /></Paint>}>`
 * plus native CJK `<Paragraph>` rendering are safely available on the current native runtime.
 */
export function isSkiaLiquidGlassAvailable(): boolean {
  if (!isSkiaRuntimeEffectAvailable()) {
    return false;
  }
  const mod = probeSkiaOnce();
  if (!mod) {
    return false;
  }
  return (
    typeof mod.Group === 'function' &&
    typeof mod.Paint === 'function' &&
    typeof mod.RuntimeShader === 'function' &&
    typeof mod.Paragraph === 'function' &&
    typeof mod.RoundedRect === 'function' &&
    typeof mod.Skia?.ParagraphBuilder?.Make === 'function'
  );
}

/** Unit-test-only override so Node tests can exercise both OTA (false) and APK (true) branches. */
export function __setSkiaRuntimeOverrideForTest(value: boolean | null): void {
  testOverrideAvailable = value;
}
