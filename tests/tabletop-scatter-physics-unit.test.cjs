const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  TABLETOP_MAX_CARDS,
  clampTabletopPosition,
  computeFlingAngularVelocity,
  evaluateDualPeakShake,
  generateGatheredStackLayout,
  generateScatteredLayout,
  selectTabletopBatch,
} = loadTsModule('src/utils/tabletopScatterPhysics.ts');

const {
  computeMinimalClockLayout,
  scoreImageForTimeOfDay,
  buildExhibitionPlaylist,
} = loadTsModule('src/utils/exhibitionPlaylist.ts', {
  'expo-file-system/legacy': {},
  'expo-image-manipulator': {},
  '../services/imagePaletteService': {
    parseHexRgb(hex) {
      if (typeof hex !== 'string') return null;
      const clean = hex.trim().replace(/^#/, '');
      if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
      return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
      ];
    },
  },
});

const { KOMOREBI_SHADER_SOURCES, computeTimeOfDayMood } = loadTsModule('src/utils/komorebiShaders.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('selectTabletopBatch filters videos and caps batch at TABLETOP_MAX_CARDS (18)', () => {
  const pool = Array.from({ length: 40 }, (_, i) => ({
    id: i + 1,
    mediaType: i % 5 === 0 ? 'video' : 'image',
    isFavorite: i % 3 === 0,
  }));
  const picked = selectTabletopBatch(pool, 42);
  assert.equal(picked.length, TABLETOP_MAX_CARDS);
  assert.equal(picked.every((p) => p.mediaType !== 'video'), true);
});

test('scattered & gathered layouts stay clamped within tabletop bounds', () => {
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1,
    width: i % 2 === 0 ? 1200 : 900,
    height: i % 2 === 0 ? 900 : 1200,
  }));
  const scattered = generateScatteredLayout(items, 390, 844, 44, 24, 1234);
  assert.equal(scattered.length, 12);
  for (const c of scattered) {
    assert.ok(c.x >= 8 && c.x + c.width <= 390 - 8 + 1);
    assert.ok(c.y >= 44 && c.y + c.height <= 844 - 60);
    assert.ok(c.rotationDeg >= -9.1 && c.rotationDeg <= 9.1);
  }
  const gathered = generateGatheredStackLayout(scattered, 390, 844, 44, 24, 1234);
  assert.equal(gathered.length, 12);
  for (const c of gathered) {
    assert.ok(c.rotationDeg >= -4.6 && c.rotationDeg <= 4.6);
  }
  const clamped = clampTabletopPosition(-100, 2000, 120, 140, 390, 844, 44, 24);
  assert.equal(clamped.x, 8);
  assert.ok(clamped.y <= 844 - 140 - 76);
});

test('evaluateDualPeakShake ignores single desk-drop bump and fires only on 2 peaks within 350ms', () => {
  const state = { firstPeakAtMs: null, lastTriggerAtMs: -10000 };
  // Single peak (phone placed on desk) -> must NOT fire
  assert.equal(evaluateDualPeakShake(24.0, 1000, state), false);
  // Too close (<45ms, same bump) -> must NOT fire
  assert.equal(evaluateDualPeakShake(24.0, 1020, state), false);
  // Second distinct peak inside 350ms -> fires!
  assert.equal(evaluateDualPeakShake(24.0, 1180, state), true);
  // Immediate re-shake during 950ms cooldown -> suppressed
  assert.equal(evaluateDualPeakShake(25.0, 1400, state), false);
  assert.equal(evaluateDualPeakShake(25.0, 1520, state), false);
});

test('WP4 time-of-day OKLab mood scoring and minimal clock layout work across portrait & landscape', () => {
  assert.equal(computeTimeOfDayMood(8), 'morning');
  assert.equal(computeTimeOfDayMood(13), 'afternoon');
  assert.equal(computeTimeOfDayMood(18), 'dusk');
  assert.equal(computeTimeOfDayMood(23), 'night');

  const bright = { id: 1, mediaType: 'image', originalFileUri: 'a.jpg', dominantHex: '#F2EEE6' };
  const dark = { id: 2, mediaType: 'image', originalFileUri: 'b.jpg', dominantHex: '#121826' };
  assert.ok(scoreImageForTimeOfDay(bright, 8) > scoreImageForTimeOfDay(dark, 8));
  assert.ok(scoreImageForTimeOfDay(dark, 23) > scoreImageForTimeOfDay(bright, 23));

  const nightPlaylist = buildExhibitionPlaylist([bright, dark], {
    scopeMode: 'all',
    orderMode: 'curated',
    timeAwareHour: 23,
  });
  assert.equal(nightPlaylist.items[0].id, 2);

  // Single favorite among multiple images must NEVER trap user on 1 unchangeable image
  const singleFavPool = [
    { id: 1, mediaType: 'image', isFavorite: false, originalFileUri: 'a.jpg' },
    { id: 2, mediaType: 'image', isFavorite: true, originalFileUri: 'b.jpg' },
    { id: 3, mediaType: 'image', isFavorite: false, originalFileUri: 'c.jpg' },
  ];
  const singleFavPlaylist = buildExhibitionPlaylist(singleFavPool, {
    scopeMode: 'favorites-first',
    orderMode: 'curated',
  });
  assert.equal(singleFavPlaylist.items.length, 3);
  assert.equal(singleFavPlaylist.items[0].id, 2);
  assert.equal(singleFavPlaylist.usedFavoriteFallback, true);

  const portraitClock = computeMinimalClockLayout(390, 844, 1200, 1600, 44, 24);
  assert.equal(portraitClock.orientation, 'portrait');
  const landscapeClock = computeMinimalClockLayout(844, 390, 1600, 900, 20, 20);
  assert.equal(landscapeClock.orientation, 'landscape');
});

test('WP4 & WP5 guardrails: half-res Komorebi throttle, maxPointers(1), elevation: 0, and unmountable ShakeSensorBridge', () => {
  for (const src of Object.values(KOMOREBI_SHADER_SOURCES)) {
    assert.equal(src.includes('half4 main(float2 fragCoord)'), true);
  }
  const overlay = readFile('src/components/viewer/KomorebiLightingOverlay.tsx');
  assert.equal(overlay.includes('width * 0.5'), true, 'must render Skia canvas at 0.5x half resolution');
  assert.equal(overlay.includes('FRAME_THROTTLE_MS'), true, 'must throttle u_time frame updates');
  assert.equal(overlay.includes('frameCallback.setActive(shouldRun)'), true, 'must dynamically pause/resume Reanimated frameCallback');

  const ambient = readFile('src/components/viewer/AmbientExhibitionModal.tsx');
  assert.equal(ambient.includes('if (isMinimalClockRef.current)'), true, 'minimal-clock must commit transitions immediately without unmounted slot stall');
  const earlyReturnIdx = ambient.indexOf('if (!visible) {\n    return null;\n  }');
  assert.ok(earlyReturnIdx > 0, 'AmbientExhibitionModal early return must exist');
  const afterEarlyReturn = ambient.slice(earlyReturnIdx);
  assert.equal(
    /\buse(?:Memo|Effect|Callback|State|Ref|SharedValue|AnimatedStyle|DerivedValue)\s*\(/.test(afterEarlyReturn),
    false,
    'AmbientExhibitionModal must NEVER invoke React/Reanimated hooks after early `if (!visible) return null`',
  );

  // Off-center fling angular torque test
  const spinRightEdgeDown = computeFlingAngularVelocity(50, 0, 0, 1200, 120, 150);
  const spinLeftEdgeDown = computeFlingAngularVelocity(-50, 0, 0, 1200, 120, 150);
  assert.ok(spinRightEdgeDown > 20 && spinLeftEdgeDown < -20, 'off-center flick must produce opposing torque spin');
  assert.ok(Math.abs(computeFlingAngularVelocity(60, 0, 9000, 9000, 120, 150)) <= 240);

  const tabletop = readFile('src/components/gallery/TabletopScatterModal.tsx');
  assert.equal(tabletop.includes('.maxPointers(1)'), true, 'card Pan must restrict to single pointer');
  assert.equal(tabletop.includes('elevation: 0,'), true, 'cards must enforce elevation: 0 for Android zIndex');
  assert.equal(tabletop.includes('{shakeActive ? <ShakeSensorBridge'), true, 'shake sensor must unmount when suspended');
  assert.equal(tabletop.includes('preFocusXSV.value'), true, 'unfocusing card must restore pre-focus tabletop coordinates');
  assert.equal(tabletop.includes('rubberBandEffect: true'), true, 'tabletop fling decay must have soft rubber-band wall recoil');
});
