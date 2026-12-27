const assert = require('node:assert/strict');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  XRAY_SKSL_SOURCES,
  buildOpticalXRayUniforms,
  compileOpticalXRayEffect,
  sampleRgbaBufferColor,
  computeRgbLuminanceHistogram,
  DEFAULT_OPTICAL_XRAY_CONFIG,
} = loadTsModule('src/utils/opticalXRayShaders.ts');
const {
  __setSkiaRuntimeOverrideForTest,
  isSkiaRuntimeEffectAvailable,
} = loadTsModule('src/utils/postcardSkiaRuntime.ts');
const { matchPigmentFootnote } = loadTsModule('src/utils/pigmentFootnote.ts');

test('X-Ray SkSL shaders declare required uniforms, premultiply alpha, and clamp Sobel borders', () => {
  for (const mode of ['notan-2', 'notan-3', 'hue-isolation', 'sobel-edge', 'false-color']) {
    const src = XRAY_SKSL_SOURCES[mode];
    assert.ok(typeof src === 'string' && src.includes('uniform shader image;'), `${mode} missing image uniform`);
    assert.ok(src.includes('uniform float2 u_resolution;'), `${mode} missing u_resolution uniform`);
    assert.ok(src.includes('half4 main(float2 coord)'), `${mode} missing main entrypoint`);
    assert.ok(src.includes('* c.a') || src.includes('* center.a'), `${mode} must premultiply output alpha`);
  }
  assert.ok(
    XRAY_SKSL_SOURCES['sobel-edge'].includes('clamp(p, float2(0.5)'),
    'sobel-edge must clamp sample coords to avoid false decal border',
  );
});

test('OTA no-Skia runtime fallback cleanly disables RuntimeEffect compilation', () => {
  __setSkiaRuntimeOverrideForTest(false);
  try {
    assert.equal(isSkiaRuntimeEffectAvailable(), false);
    assert.equal(compileOpticalXRayEffect('notan-2'), null);
  } finally {
    __setSkiaRuntimeOverrideForTest(null);
  }
});

test('computeRgbLuminanceHistogram produces normalized channel curves', () => {
  const rgba = new Uint8ClampedArray([
    255, 0, 0, 255,
    0, 255, 0, 255,
    0, 0, 255, 255,
    255, 255, 255, 255,
  ]);
  const hist = computeRgbLuminanceHistogram(rgba, 2, 2, 16);
  assert.equal(hist.bins, 16);
  assert.equal(hist.r.length, 16);
  assert.equal(hist.g.length, 16);
  assert.equal(hist.b.length, 16);
  assert.equal(hist.luma.length, 16);
  assert.ok(hist.r[15] > 0 && hist.b[0] > 0);
});

test('buildOpticalXRayUniforms clamps out-of-range sliders safely', () => {
  const n2 = buildOpticalXRayUniforms({ ...DEFAULT_OPTICAL_XRAY_CONFIG, mode: 'notan-2', notanThreshold: 5 }, 800, 600);
  assert.equal(n2.u_threshold, 0.92);

  const hue = buildOpticalXRayUniforms({ ...DEFAULT_OPTICAL_XRAY_CONFIG, mode: 'hue-isolation', targetHueDeg: -30, hueToleranceDeg: 2 }, 800, 600);
  assert.equal(hue.u_targetHue, 330);
  assert.equal(hue.u_hueWidth, 8);
});

test('sampleRgbaBufferColor reads normalized coordinates accurately and pairs with traditional pigment footnote', () => {
  const rgba = new Uint8ClampedArray([
    217, 59, 43, 255,   // #D93B2B 朱砂
    143, 178, 201, 255, // #8FB2C9 天青
    20, 21, 23, 255,    // #141517 玄墨
    247, 247, 245, 255, // #F7F7F5 精白
  ]);
  const tl = sampleRgbaBufferColor(rgba, 2, 2, 0.1, 0.1);
  assert.equal(tl.hex, '#D93B2B');
  assert.equal(matchPigmentFootnote(tl.hex)?.name, '朱砂');

  const tr = sampleRgbaBufferColor(rgba, 2, 2, 0.9, 0.1);
  assert.equal(tr.hex, '#8FB2C9');
  assert.equal(matchPigmentFootnote(tr.hex)?.name, '天青');

  const bl = sampleRgbaBufferColor(rgba, 2, 2, 0.1, 0.9);
  assert.equal(bl.hex, '#141517');
  assert.equal(matchPigmentFootnote(bl.hex)?.name, '玄墨');
});
