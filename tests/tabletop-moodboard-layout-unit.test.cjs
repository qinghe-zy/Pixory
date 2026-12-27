const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  computeMoodboardProjection,
  computeRotatedCardBounds,
  evaluateTrayDwellState,
  extractMoodboardColorDna,
  hitTestScatterTray,
  INITIAL_SCATTER_TRAY_DWELL_STATE,
  MOODBOARD_MAX_ZOOM,
  MOODBOARD_MIN_ZOOM,
  MOODBOARD_SUBSTRATE_SPECS,
  SCATTER_TRAY_DWELL_MS,
} = loadTsModule('src/utils/tabletopMoodboardLayout.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('WP6 Moodboard projection honors 10%-14% breathing margins and rotated AABB bounds', () => {
  const poses = [
    { imageId: 1, x: 20, y: 40, width: 140, height: 180, rotationDeg: -12, zIndex: 1, variant: 'polaroid', index: 0 },
    { imageId: 2, x: 180, y: 120, width: 150, height: 110, rotationDeg: 18, zIndex: 2, variant: 'warm-proof', index: 1 },
  ];

  const proj = computeMoodboardProjection(poses, {
    canvasWidth: 1080,
    canvasHeight: 1440,
    showSignature: true,
    zoom: 1,
  });

  assert.equal(proj.cards.length, 2);
  assert.ok(proj.marginX >= 1080 * 0.1 && proj.marginX <= 1080 * 0.14);
  assert.ok(proj.marginBottom > proj.marginTop, 'Signature strip requires extra bottom breathing margin');

  for (const card of proj.cards) {
    const b = computeRotatedCardBounds({
      x: card.left,
      y: card.top,
      width: card.width,
      height: card.height,
      rotationDeg: card.rotationDeg,
    });
    assert.ok(b.minX >= proj.marginX - 1, 'Rotated left corner stays inside breathing margin');
    assert.ok(b.maxX <= 1080 - proj.marginX + 1, 'Rotated right corner stays inside breathing margin');
    assert.ok(b.minY >= proj.marginTop - 1, 'Rotated top corner stays inside top margin');
    assert.ok(b.maxY <= 1440 - proj.marginBottom + 1, 'Rotated bottom corner clears signature reserve');
  }
});

test('WP6 Moodboard single-card safety, zoom clamp, and warm gray-brown light substrate shadows', () => {
  const single = computeMoodboardProjection(
    [{ imageId: 7, x: 0, y: 0, width: 120, height: 160, rotationDeg: 0, zIndex: 1, variant: 'fine-border', index: 0 }],
    { canvasWidth: 1200, canvasHeight: 1200, zoom: 5 },
  );
  assert.equal(single.cards.length, 1);
  assert.ok(single.cards[0].width < 1200, 'Zoom is strictly clamped');
  assert.equal(MOODBOARD_MIN_ZOOM, 0.85);
  assert.equal(MOODBOARD_MAX_ZOOM, 1.45);

  // Light paper substrates must use warm gray-brown shadows, never muddy pure black
  assert.equal(MOODBOARD_SUBSTRATE_SPECS.cotton.cardShadowColor.includes('0, 0, 0'), false);
  assert.equal(MOODBOARD_SUBSTRATE_SPECS['gallery-white'].cardShadowColor.includes('0, 0, 0'), false);

  const dna = extractMoodboardColorDna([
    { dominantColorHex: '#a1b2c3' },
    { dominantColorHex: '#A1B2C3' },
    { dominantColorHex: '#334455' },
  ]);
  assert.deepEqual(dna, ['#A1B2C3', '#334455']);
});

test('WP6 Hidden corner trays require continuous 200ms hover dwell (anti-mis-trigger)', () => {
  assert.equal(SCATTER_TRAY_DWELL_MS, 200);
  const leftHit = hitTestScatterTray(40, 750, 390, 800, 16, true);
  assert.equal(leftHit, 'favorite');
  const rightHit = hitTestScatterTray(350, 750, 390, 800, 16, true);
  assert.equal(rightHit, 'group');
  const rightDisabled = hitTestScatterTray(350, 750, 390, 800, 16, false);
  assert.equal(rightDisabled, null);
  const centerMiss = hitTestScatterTray(195, 400, 390, 800, 16, true);
  assert.equal(centerMiss, null);

  // t=1000 enter hotzone
  const s1 = evaluateTrayDwellState(INITIAL_SCATTER_TRAY_DWELL_STATE, 'favorite', 1000);
  assert.equal(s1.state.candidateTray, 'favorite');
  assert.equal(s1.state.lockedTray, null);
  assert.equal(s1.didJustLock, false);

  // t=1150 fast pass-through (<200ms): still NOT locked
  const s2 = evaluateTrayDwellState(s1.state, 'favorite', 1150);
  assert.equal(s2.state.lockedTray, null);
  assert.equal(s2.didJustLock, false);

  // t=1200 (>=200ms dwell): locks once with didJustLock=true
  const s3 = evaluateTrayDwellState(s2.state, 'favorite', 1200);
  assert.equal(s3.state.lockedTray, 'favorite');
  assert.equal(s3.didJustLock, true);

  // t=1260 already locked: didJustLock=false
  const s4 = evaluateTrayDwellState(s3.state, 'favorite', 1260);
  assert.equal(s4.state.lockedTray, 'favorite');
  assert.equal(s4.didJustLock, false);

  // Leaving hotzone immediately resets lock
  const s5 = evaluateTrayDwellState(s4.state, null, 1300);
  assert.equal(s5.state.lockedTray, null);
  assert.equal(s5.state.candidateTray, null);
});

test('WP6 UI guardrails: card bounces back on tray commit, personal album confirmation, cover readability notice', () => {
  const scatterSrc = readFile('src/components/gallery/TabletopScatterModal.tsx');
  assert.equal(scatterSrc.includes('lockedTraySV.value !== 0'), true);
  assert.equal(scatterSrc.includes('withSpring(startXSV.value, DECK_SPRING)'), true);
  assert.equal(scatterSrc.includes('hasCompletedScatterTrayHint'), true);

  const exportSrc = readFile('src/components/gallery/TabletopMoodboardExportModal.tsx');
  assert.equal(exportSrc.includes('隐私空间导出确认'), true);
  assert.equal(exportSrc.includes('coverReadabilityHint'), true);
  assert.equal(exportSrc.includes('FileSystem.deleteAsync(tmpUri'), true);
  assert.equal(exportSrc.includes('isCapturingOffscreen ?'), true, 'High-res offscreen canvas must mount strictly on-demand');
});
