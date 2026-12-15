const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

const {
  CONSTELLATION_MAX_SCALE,
  CONSTELLATION_MAX_VISIBLE_CARDS,
  computeConstellationCardSize,
  computeNonlinearChromaRadius,
  computeConstellationLayout,
  selectVisibleConstellationCards,
  findNearestConstellationNode,
} = loadTsModule('src/utils/constellationLayout.ts');

const {
  applySheetDragRubberBand,
  buildHueEqualizer,
  computeEqualizedChromaRadii,
  computeFocalPinchTransform,
  resolveClusterFanOffsets,
  resolveSheetSnap,
  smoothstepWorklet,
} = loadTsModule('src/utils/constellationCluster.ts');

function makeConstellationPoints(count) {
  const palette = ['#C24234', '#D4933E', '#3F6A52', '#3A669C', '#8E7AA8', '#9E978B', '#242629', '#E9E2D2'];
  const out = [];
  for (let i = 1; i <= count; i += 1) {
    out.push({
      id: i,
      ipId: (i % 4) + 1,
      ipName: `IP_${(i % 4) + 1}`,
      originalFilename: `star_${i}.jpg`,
      dominantHex: palette[i % palette.length],
      originalFileUri: `file:///mock/star_${i}.jpg`,
      thumbnailFileUri: `file:///mock/thumb_${i}.jpg`,
      isFavorite: i % 15 === 0,
    });
  }
  return out;
}

test('computeNonlinearChromaRadius stretches low-saturation radii via pow(c, 0.65)', () => {
  const lowC = 0.05;
  const linearR = 0.21 + (lowC / 0.24) * 0.71;
  const nonlinearR = computeNonlinearChromaRadius(lowC, false, 0.5);
  assert.ok(
    nonlinearR > linearR + 0.08,
    `Expected nonlinear stretch (${nonlinearR}) > linear (${linearR}) for low-chroma works`,
  );
  const neutralR = computeNonlinearChromaRadius(0.01, true, 0.5);
  assert.ok(neutralR < 0.2, 'Neutral/achromatic works should sit inside the inner core');
});

test('sparse libraries (<= 28) enter macro-gallery card mode without card collisions', () => {
  const empty = computeConstellationLayout([], 360);
  assert.equal(empty.regime, 'empty');

  const points = makeConstellationPoints(12);
  points.push({
    id: 999,
    ipId: 1,
    ipName: 'Unindexed',
    originalFilename: 'none.jpg',
    dominantHex: null,
    originalFileUri: 'file:///none.jpg',
  });

  const layout = computeConstellationLayout(points, 360);
  assert.equal(layout.regime, 'macro-gallery');
  assert.equal(layout.nodes.length, 12);

  let closeCollisions = 0;
  for (let i = 0; i < layout.nodes.length; i += 1) {
    for (let j = i + 1; j < layout.nodes.length; j += 1) {
      const dx = layout.nodes[i].x - layout.nodes[j].x;
      const dy = layout.nodes[i].y - layout.nodes[j].y;
      if (Math.hypot(dx, dy) < layout.nodes[i].cardSize * 0.7) {
        closeCollisions += 1;
      }
    }
  }
  assert.equal(closeCollisions, 0, 'Macro-gallery cards should not heavily collide');
});

test('dense 1200-star constellation computes fast, supports 24x zoom, and caps cards at <= 36', () => {
  const points = makeConstellationPoints(1200);
  const t0 = Date.now();
  const layout = computeConstellationLayout(points, 380);
  const elapsedMs = Date.now() - t0;

  assert.equal(layout.regime, 'starfield');
  assert.equal(layout.nodes.length, 1200);
  assert.ok(layout.clusters.length > 0, 'Dense overlapping palette stars should yield clusters');
  assert.ok(elapsedMs < 150, `Expected 1200-star layout < 150ms, took ${elapsedMs}ms`);

  const visible = selectVisibleConstellationCards(
    layout.nodes,
    {
      translateX: 0,
      translateY: 0,
      scale: 2.6,
      viewportWidth: 380,
      viewportHeight: 620,
      canvasSize: 380,
    },
    CONSTELLATION_MAX_VISIBLE_CARDS,
  );
  assert.ok(visible.length > 0 && visible.length <= CONSTELLATION_MAX_VISIBLE_CARDS);
  assert.equal(CONSTELLATION_MAX_VISIBLE_CARDS, 36);

  const sample = layout.nodes[42];
  const hit = findNearestConstellationNode(layout.nodes, sample.x + 1, sample.y - 1, 15, 1);
  assert.ok(hit !== null);

  assert.equal(CONSTELLATION_MAX_SCALE, 24.0);
  assert.equal(computeConstellationCardSize(1.5), 52);
  assert.equal(computeConstellationCardSize(8.0), 138);
  assert.equal(computeConstellationCardSize(24.0), 138);
  assert.ok(computeConstellationCardSize(5.5) > computeConstellationCardSize(2.5));
});

test('WP3 equalization, golden-spiral fan-out, focal pinch, and drawer snap physics', () => {
  // Smoothstep 4x->8x continuity
  assert.equal(smoothstepWorklet(4, 8, 3.9), 0);
  assert.equal(smoothstepWorklet(4, 8, 4), 0);
  assert.equal(smoothstepWorklet(4, 8, 8), 1);
  let prev = 0;
  for (let s = 4.1; s <= 8.0; s += 0.1) {
    const cur = smoothstepWorklet(4, 8, s);
    assert.ok(cur >= prev && cur - prev < 0.08, `Smoothstep jump detected at scale=${s}`);
    prev = cur;
  }

  // Golden-angle cluster fan offsets produce pairwise distinct displacements
  const offsets = resolveClusterFanOffsets(8, 46);
  assert.equal(offsets.length, 8);
  for (let i = 0; i < offsets.length; i += 1) {
    for (let j = i + 1; j < offsets.length; j += 1) {
      assert.ok(
        Math.hypot(offsets[i].dx - offsets[j].dx, offsets[i].dy - offsets[j].dy) > 12,
        `Cluster fan offsets ${i} and ${j} collided`,
      );
    }
  }

  // Equalized chroma & monotone hue mapping
  const chromas = [0.02, 0.04, 0.05, 0.06, 0.22];
  const bases = [0.25, 0.3, 0.33, 0.36, 0.88];
  const eq = computeEqualizedChromaRadii(chromas, bases, [false, false, false, false, false]);
  for (let i = 1; i < eq.length; i += 1) {
    assert.ok(eq[i] >= eq[i - 1], 'Equalized chroma radii must remain monotone with chroma');
  }
  const hueEq = buildHueEqualizer([20, 22, 24, 26, 28, 30, 32, 34, 210, 215]);
  for (let d = 10; d < 350; d += 10) {
    assert.ok(hueEq.mapHue(d) > hueEq.mapHue(d - 10), 'Hue equalizer must be strictly monotone');
  }

  // Focal pinch invariant even when initially panned away from center
  const focalRes = computeFocalPinchTransform({
    prevScale: 2.0,
    prevTx: -110,
    prevTy: 45,
    nextScale: 6.0,
    focalX: 290,
    focalY: 240,
    stageCenterX: 190,
    stageCenterY: 310,
  });
  const canvasDxBefore = (290 - 190 - -110) / 2.0;
  const screenAfter = 190 + canvasDxBefore * focalRes.scale + focalRes.tx;
  assert.ok(Math.abs(screenAfter - 290) < 1e-6, `Pinch anchor drifted: ${screenAfter} != 290`);

  // Sheet velocity-first snap & 0.35 top rubber-band
  const snaps = { yS0: 840, yS1: 420, yS2: 50 };
  assert.equal(resolveSheetSnap(800, -780, snaps, 'S0'), 'S1'); // fast swipe up S0->S1 with tiny displacement
  assert.equal(resolveSheetSnap(400, -780, snaps, 'S1'), 'S2'); // fast swipe up S1->S2
  assert.equal(resolveSheetSnap(80, 780, snaps, 'S2'), 'S1'); // fast swipe down S2->S1
  assert.equal(resolveSheetSnap(790, -100, snaps, 'S0'), 'S0'); // slow tiny drag rebounds to S0
  assert.equal(resolveSheetSnap(560, 40, snaps, 'S1'), 'S0'); // pull down >25% collapses S1->S0

  const r1 = applySheetDragRubberBand(30, snaps.yS2, snaps.yS0);
  const r2 = applySheetDragRubberBand(10, snaps.yS2, snaps.yS0);
  assert.ok(r1 < snaps.yS2 && r2 < r1 && snaps.yS2 - r1 < snaps.yS2 - 30);
});

test('imageRepository & WP3 modal/sheet policies stay enforced', () => {
  const repoSrc = fs.readFileSync(
    path.join(rootDir, 'src/database/repositories/imageRepository.ts'),
    'utf8',
  );
  const start = repoSrc.indexOf('async listChromaticConstellationPoints');
  assert.ok(start >= 0, 'listChromaticConstellationPoints must exist');
  const slice = repoSrc.slice(start, start + 2600);
  assert.doesNotMatch(slice, /image_assets\.dominantC\b/);
  assert.match(slice, /image_assets\.dominantOkHue/);
  assert.match(slice, /image_assets\.dominantL/);
  assert.match(slice, /dominantHex IS NOT NULL/);

  const modalSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ChromaticConstellationModal.tsx'),
    'utf8',
  );
  const sheetSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/gallery/ConstellationListSheet.tsx'),
    'utf8',
  );
  assert.match(modalSrc, /lastCardPressAtRef\.current < 320/);
  assert.match(modalSrc, /useLayoutEffect\(\(\) => \{\s*slotAssignmentsRef\.current = slotNodes;\s*\}, \[slotNodes\]\)/);
  assert.match(modalSrc, /cancelAnimation\(scaleSV\)/);
  assert.match(modalSrc, /LinearGradient/);
  assert.match(modalSrc, /RadarVisibleDotsOverlay/);
  assert.match(modalSrc, /height:\s*0\.75/);
  assert.match(sheetSrc, /FlashList/);
  assert.match(sheetSrc, /masonry/);
  assert.match(sheetSrc, /onViewableItemsChanged/);
  assert.match(sheetSrc, /scrollToIndex/);
  // P3 Color Observatory invariants: 色彩星盘 rename, measured root height, unified sheet (zero double bottomDock),
  // 1-finger pan mutex (.maxPointers(1) + pinchActiveSV), pure native FlashList scroll, and RouteFocus back-stack preservation.
  assert.match(modalSrc, /色彩星盘/);
  assert.doesNotMatch(modalSrc, /审美星图/);
  assert.match(modalSrc, /onLayout=\{handleRootLayout\}/);
  assert.doesNotMatch(modalSrc, /styles\.bottomDock/);
  assert.match(modalSrc, /\.maxPointers\(1\)/);
  assert.match(modalSrc, /pinchActiveSV/);
  assert.match(modalSrc, /topOverlayHost/);
  assert.match(modalSrc, /stageShiftYS1/);
  assert.match(modalSrc, /onSelectNodeInHalfSheet/);
  assert.doesNotMatch(sheetSrc, /GestureScrollView/);
  assert.doesNotMatch(sheetSrc, /listPullDownGesture/);
  assert.match(sheetSrc, /paddingHorizontal:\s*listGapHalf/);
  assert.match(sheetSrc, /listViewportBottomTrim/);
  assert.match(modalSrc, /prevYS0Ref\.current !== snaps\.yS0/);
  assert.match(modalSrc, /event\.numberOfPointers < 2/);
  assert.match(modalSrc, /panArmedSV/);

  const workspaceSrc = fs.readFileSync(
    path.join(rootDir, 'src/screens/GlobalAssetWorkspaceScreen.tsx'),
    'utf8',
  );
  assert.match(workspaceSrc, /useRouteFocus\(\)/);
  assert.match(workspaceSrc, /if \(!isActive && isRouteFocused\)/);
  assert.doesNotMatch(workspaceSrc, /审美星图/);
});
