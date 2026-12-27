const assert = require('node:assert/strict');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  computeWallpaperTargetDimensions,
  computeOutpaintBackdropStops,
  extractSecondaryPaletteHex,
  resolveWallpaperBaseScale,
  requiresWallpaperPrivacyWarning,
} = loadTsModule('src/utils/wallpaperStudioMath.ts');

test('computeWallpaperTargetDimensions clamps extreme DPR safely within GPU bitmap limits', () => {
  const normal = computeWallpaperTargetDimensions(390, 844, 3);
  assert.ok(normal.widthPx <= 1440 && normal.heightPx <= 3200);
  assert.equal(normal.widthPx, 1170);
  assert.equal(normal.heightPx, 2532);

  const clamped = computeWallpaperTargetDimensions(500, 1200, 4);
  assert.ok(clamped.widthPx <= 1440);
  assert.ok(clamped.heightPx <= 3200);
});

test('computeOutpaintBackdropStops returns valid 3-stop hex gradients for all modes', () => {
  for (const mode of ['oklab-gradient', 'mirror-frost', 'obsidian-vignette']) {
    const spec = computeOutpaintBackdropStops('#4B79A1', '#283E51', mode);
    assert.equal(spec.colors.length, 3);
    assert.equal(spec.locations.length, 3);
    for (const hex of spec.colors) {
      assert.match(hex, /^#[0-9A-F]{6}$/);
    }
  }
});

test('resolveWallpaperBaseScale covers landscape art inside portrait phone screen cleanly', () => {
  const fit = resolveWallpaperBaseScale(1920, 1080, 390, 844);
  assert.equal(fit.containWidth, 390);
  assert.ok(fit.containHeight < 300);
  assert.ok(fit.coverScale > 3);
});

test('requiresWallpaperPrivacyWarning enforces explicit confirmation in Personal space', () => {
  assert.equal(requiresWallpaperPrivacyWarning('personal'), true);
  assert.equal(requiresWallpaperPrivacyWarning('normal'), false);
});

test('extractSecondaryPaletteHex picks distinct second swatch and handles bad JSON safely', () => {
  const raw = JSON.stringify([{ hex: '#4B79A1' }, { hex: '#D48A42' }]);
  assert.equal(extractSecondaryPaletteHex(raw, '#4B79A1'), '#D48A42');
  assert.equal(extractSecondaryPaletteHex('not-json', '#4B79A1'), null);
});
