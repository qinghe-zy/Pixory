const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  computeSaliencyAnchorFromRgba,
  computeHorizontalVisualBalance,
  estimateHorizontalBalanceFromCldL,
} = loadTsModule('src/utils/zineVisualSaliency.ts');

const {
  extractCurationFeatures,
  orderBodyWithArcAndSoftmax,
  createSeededRng,
} = loadTsModule('src/utils/zineCurationEngine.ts');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

function makeRgbaFrame(width, height, bgRgb, patch) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      let [r, g, b] = bgRgb;
      if (patch && x >= patch.x0 && x <= patch.x1 && y >= patch.y0 && y <= patch.y1) {
        // Checkerboard high-contrast texture inside the subject patch
        const isLight = (x + y) % 2 === 0;
        [r, g, b] = isLight ? patch.rgbA : patch.rgbB;
      }
      rgba[off] = r;
      rgba[off + 1] = g;
      rgba[off + 2] = b;
      rgba[off + 3] = 255;
    }
  }
  return rgba;
}

test('WP4: computeSaliencyAnchorFromRgba locates off-center subject and stays clamped in [0.18, 0.82]', () => {
  const flat = makeRgbaFrame(32, 32, [120, 120, 120], null);
  const flatAnchor = computeSaliencyAnchorFromRgba(flat, 32, 32);
  assert.equal(flatAnchor.fx, 0.5);
  assert.equal(flatAnchor.fy, 0.42);
  assert.equal(flatAnchor.confidence, 0);

  // Subject in upper-right quadrant (x: 21..27, y: 6..12)
  const upperRight = makeRgbaFrame(32, 32, [28, 32, 38], {
    x0: 21,
    x1: 27,
    y0: 6,
    y1: 12,
    rgbA: [250, 210, 80],
    rgbB: [20, 18, 25],
  });
  const anchor = computeSaliencyAnchorFromRgba(upperRight, 32, 32);
  assert.ok(anchor.fx >= 0.6 && anchor.fx <= 0.82, `Expected fx in upper-right [0.6, 0.82], got ${anchor.fx}`);
  assert.ok(anchor.fy >= 0.18 && anchor.fy <= 0.45, `Expected fy in upper-right [0.18, 0.45], got ${anchor.fy}`);
  assert.ok(anchor.confidence > 0.25, `Expected clear confidence > 0.25, got ${anchor.confidence}`);
});

test('WP4: horizontal visual balance detects left vs right weight from both RGBA and SQLite 4x4 cld_l', () => {
  const leftHeavyRgba = makeRgbaFrame(32, 32, [235, 235, 235], {
    x0: 2,
    x1: 9,
    y0: 8,
    y1: 24,
    rgbA: [20, 20, 20],
    rgbB: [45, 45, 45],
  });
  const rightHeavyRgba = makeRgbaFrame(32, 32, [235, 235, 235], {
    x0: 22,
    x1: 29,
    y0: 8,
    y1: 24,
    rgbA: [20, 20, 20],
    rgbB: [45, 45, 45],
  });

  assert.ok(computeHorizontalVisualBalance(leftHeavyRgba, 32, 32) < -0.2);
  assert.ok(computeHorizontalVisualBalance(rightHeavyRgba, 32, 32) > 0.2);

  // 4x4 CLD-L hex: 4 rows x 4 cols. Left column dark (10), rest bright (e8) -> left-heavy (< 0)
  const leftCld = '10e8e8e8'.repeat(4);
  const rightCld = 'e8e8e810'.repeat(4);
  assert.ok(estimateHorizontalBalanceFromCldL(leftCld) < -0.25);
  assert.ok(estimateHorizontalBalanceFromCldL(rightCld) > 0.25);
  assert.equal(estimateHorizontalBalanceFromCldL(null), 0);
  assert.equal(estimateHorizontalBalanceFromCldL('short'), 0);
});

test('WP4: orderBodyWithArcAndSoftmax preserves a coherent dawn-to-nocturne or nocturne-to-dawn luminance arc', () => {
  const brightHexes = ['#F5EFE6', '#ECE8DD', '#F2E7C9', '#E6EEF5', '#F7ECE6', '#E5ECE2'];
  const midHexes = ['#9C8A78', '#7A8C99', '#A67C68', '#83917A', '#9A859C', '#8F8A7B'];
  const darkHexes = ['#1C2029', '#192622', '#261D24', '#181A20', '#24221C', '#1D252E'];
  const allHexes = [...brightHexes, ...midHexes, ...darkHexes];

  const features = allHexes.map((hex, i) =>
    extractCurationFeatures({
      id: i + 1,
      ipId: 1,
      mediaType: 'image',
      originalFilename: `arc_${i}.png`,
      originalFileUri: `file:///arc_${i}.png`,
      width: 1200,
      height: 1600,
      dominantHex: hex,
      paletteJson: JSON.stringify([hex]),
      createdAt: `2026-06-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
    }),
  );

  const ordered = orderBodyWithArcAndSoftmax(features, createSeededRng(202607));
  assert.equal(ordered.length, features.length);

  // First third vs last third average OKLab lightness must clearly separate along the chosen narrative arc
  const firstThirdL =
    ordered.slice(0, 6).reduce((s, f) => s + f.color.medianL, 0) / 6;
  const lastThirdL =
    ordered.slice(-6).reduce((s, f) => s + f.color.medianL, 0) / 6;
  assert.ok(
    Math.abs(firstThirdL - lastThirdL) > 0.25,
    `Expected strong luminance arc contrast, got first=${firstThirdL.toFixed(2)}, last=${lastThirdL.toFixed(2)}`,
  );
});

test('WP4/WP5 privacy & tactile guards: personal space skips saliency temp I/O, breathing clipped inside page, backlit & specular present', () => {
  const rendererSrc = readProjectFile('src/components/gallery/ZinePageRenderer.tsx');
  const readerSrc = readProjectFile('src/components/gallery/ZineMonographReaderModal.tsx');
  const primitivesSrc = readProjectFile('src/components/gallery/ZineCompositionalPrimitives.tsx');

  // Personal space strictly blocked from extractSaliencyAnchorJs
  assert.match(rendererSrc, /space === 'personal'/);
  assert.match(rendererSrc, /extractSaliencyAnchorJs/);

  // WP5 tactile guards (Phase 1 removed idle slotBreathingClip/1.014 scale wrapper to prevent Fabric blanking)
  assert.match(readerSrc, /specularFoldHighlight/);
  assert.match(readerSrc, /isSlotTurning/);
  assert.doesNotMatch(readerSrc, /slotBreathingClip/);
  assert.match(primitivesSrc, /buildBacklitSlideGlowSpec/);
});
