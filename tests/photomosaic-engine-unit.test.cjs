const assert = require('node:assert/strict');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  hexToOklabFast,
  sampleTargetMosaicGrid,
  solvePhotomosaicTiles,
  selectVisibleMosaicSlots,
  resolveMosaicGridDimensions,
  MAX_MOSAIC_MID_SLOTS,
  MAX_MOSAIC_MACRO_SLOTS,
} = loadTsModule('src/utils/photomosaicEngine.ts');

test('solvePhotomosaicTiles matches exact colors and enforces spatial anti-repetition', () => {
  const red = hexToOklabFast('#E02020');
  const red2 = hexToOklabFast('#DE2422');
  const blue = hexToOklabFast('#1848D8');
  const candidates = [
    { id: 1, ipId: 1, hex: '#E02020', oklab: red, thumbnailUri: 'r1', originalUri: 'r1', filename: 'r1.png' },
    { id: 2, ipId: 1, hex: '#DE2422', oklab: red2, thumbnailUri: 'r2', originalUri: 'r2', filename: 'r2.png' },
    { id: 3, ipId: 1, hex: '#1848D8', oklab: blue, thumbnailUri: 'b1', originalUri: 'b1', filename: 'b1.png' },
  ];
  const targets = [
    { col: 0, row: 0, hex: '#E02020', oklab: red },
    { col: 1, row: 0, hex: '#E02020', oklab: red },
    { col: 2, row: 0, hex: '#1848D8', oklab: blue },
  ];

  const solved = solvePhotomosaicTiles(targets, candidates, 3, 1);
  assert.equal(solved.assignments.length, 3);
  // Second adjacent red cell should diversify to candidate #2 due to repeat penalty.
  assert.equal(solved.assignments[0].assetId, 1);
  assert.equal(solved.assignments[1].assetId, 2);
  assert.equal(solved.assignments[2].assetId, 3);
  // Small candidate pool triggers subtle macro tint veil > 0.
  assert.ok(solved.macroTintAlpha > 0 && solved.macroTintAlpha <= 0.28);
});

test('selectVisibleMosaicSlots enforces 3-tier LOD caps (0 far / <=64 mid / <=16 macro)', () => {
  const gray = hexToOklabFast('#888888');
  const candidates = [
    { id: 1, ipId: 1, hex: '#888888', oklab: gray, thumbnailUri: 'g', originalUri: 'g', filename: 'g.png' },
  ];
  const { cols, rows } = resolveMosaicGridDimensions(1000, 1000, 900);
  const targets = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      targets.push({ col: c, row: r, hex: '#888888', oklab: gray });
    }
  }
  const solved = solvePhotomosaicTiles(targets, candidates, cols, rows);

  assert.equal(
    selectVisibleMosaicSlots(solved, {
      scale: 1.5,
      translateX: 0,
      translateY: 0,
      baseWidth: 360,
      baseHeight: 360,
      viewportWidth: 360,
      viewportHeight: 640,
    }).length,
    0,
  );

  const mid = selectVisibleMosaicSlots(solved, {
    scale: 2.5,
    translateX: 0,
    translateY: 0,
    baseWidth: 360,
    baseHeight: 360,
    viewportWidth: 360,
    viewportHeight: 640,
  });
  assert.ok(mid.length > 0 && mid.length <= MAX_MOSAIC_MID_SLOTS);
  assert.equal(mid[0].tier, 'mid');

  const macro = selectVisibleMosaicSlots(solved, {
    scale: 6.0,
    translateX: 0,
    translateY: 0,
    baseWidth: 360,
    baseHeight: 360,
    viewportWidth: 360,
    viewportHeight: 640,
  });
  const macroCenterSlots = macro.filter((s) => s.tier === 'macro');
  const macroOuterSlots = macro.filter((s) => s.tier === 'mid');
  assert.ok(macro.length > 0 && macro.length <= MAX_MOSAIC_MID_SLOTS);
  assert.ok(macroCenterSlots.length > 0 && macroCenterSlots.length <= MAX_MOSAIC_MACRO_SLOTS);
  assert.equal(macro[0].tier, 'macro');
  assert.ok(macroOuterSlots.length > 0, 'surrounding visible tiles at 6x must stay mid-tier instead of disappearing');
});

test('sampleTargetMosaicGrid averages RGBA blocks accurately', () => {
  const rgba = new Uint8ClampedArray([
    255, 0, 0, 255,   255, 0, 0, 255,
    0, 0, 255, 255,   0, 0, 255, 255,
  ]);
  const grid = sampleTargetMosaicGrid(rgba, 2, 2, 1, 2);
  assert.equal(grid.length, 2);
  assert.equal(grid[0].hex, '#FF0000');
  assert.equal(grid[1].hex, '#0000FF');
});
