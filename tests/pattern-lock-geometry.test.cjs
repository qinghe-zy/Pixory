const assert = require('node:assert/strict');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  PATTERN_START_HIT_RATIO,
  PATTERN_DRAG_HIT_RATIO,
  computeResponsivePatternSize,
  getPatternNodeCoords,
  getPatternNodeIndex,
  resolveIntermediateNode,
  appendPatternNode,
  clampPatternPoint,
} = loadTsModule('src/components/personal-auth/patternLockGeometry.ts');

test('computeResponsivePatternSize clamps comfortably for small and large screens', () => {
  assert.equal(computeResponsivePatternSize(320), 264);
  assert.equal(computeResponsivePatternSize(360), 288);
  assert.equal(computeResponsivePatternSize(390), 308);
  assert.equal(computeResponsivePatternSize(600), 308);
  assert.equal(computeResponsivePatternSize(0), 288);
});

test('getPatternNodeCoords distributes 3x3 nodes evenly inside size', () => {
  const size = 280;
  const step = 70;
  assert.deepEqual(getPatternNodeCoords(0, size), { x: step, y: step });
  assert.deepEqual(getPatternNodeCoords(4, size), { x: step * 2, y: step * 2 });
  assert.deepEqual(getPatternNodeCoords(8, size), { x: step * 3, y: step * 3 });
});

test('getPatternNodeIndex uses wider start radius and tighter drag radius', () => {
  const size = 280;
  const node0 = getPatternNodeCoords(0, size);
  const offset = 70;
  // At 0.43 * offset from node 0: inside start radius (0.46), outside drag radius (0.39)
  const edgeX = node0.x + offset * 0.43;
  const edgeY = node0.y;

  assert.equal(getPatternNodeIndex(edgeX, edgeY, size, PATTERN_START_HIT_RATIO), 0);
  assert.equal(getPatternNodeIndex(edgeX, edgeY, size, PATTERN_DRAG_HIT_RATIO), null);
  assert.equal(getPatternNodeIndex(node0.x, node0.y, size, PATTERN_DRAG_HIT_RATIO), 0);
});

test('resolveIntermediateNode bridges orthogonal and diagonal skips but never knight moves', () => {
  assert.equal(resolveIntermediateNode(0, 2), 1);
  assert.equal(resolveIntermediateNode(0, 6), 3);
  assert.equal(resolveIntermediateNode(0, 8), 4);
  assert.equal(resolveIntermediateNode(2, 6), 4);
  assert.equal(resolveIntermediateNode(3, 5), 4);
  assert.equal(resolveIntermediateNode(1, 7), 4);

  // Knight moves and adjacent moves should never bridge a middle node
  assert.equal(resolveIntermediateNode(0, 5), null);
  assert.equal(resolveIntermediateNode(0, 7), null);
  assert.equal(resolveIntermediateNode(1, 6), null);
  assert.equal(resolveIntermediateNode(0, 1), null);
  assert.equal(resolveIntermediateNode(0, 4), null);
});

test('appendPatternNode returns a new immutable array and avoids duplicate nodes', () => {
  const initial = [0];
  const afterSkip = appendPatternNode(initial, 2);
  assert.deepEqual(initial, [0], 'original array must not be mutated');
  assert.deepEqual(afterSkip, [0, 1, 2]);

  const afterDup = appendPatternNode(afterSkip, 1);
  assert.deepEqual(afterDup, [0, 1, 2]);

  // Skipping across an already-visited middle node appends only the destination
  const afterVisitedMid = appendPatternNode([0, 4], 8);
  assert.deepEqual(afterVisitedMid, [0, 4, 8]);

  const afterSkipThroughVisited = appendPatternNode([1, 0, 2], 8);
  assert.deepEqual(afterSkipThroughVisited, [1, 0, 2, 5, 8]);
});

test('clampPatternPoint keeps trailing drag line inside board bounds', () => {
  assert.deepEqual(clampPatternPoint(-20, 400, 280), { x: 0, y: 280 });
  assert.deepEqual(clampPatternPoint(120, 80, 280), { x: 120, y: 80 });
});
