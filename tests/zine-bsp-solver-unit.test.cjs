const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  BSP_MAX_AREA_RATIO,
  solveBspTopology,
  rankFeasibleBspSolutions,
} = loadTsModule('src/utils/zineCurationEngine.ts');

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.w - 0.5 &&
    a.x + a.w > b.x + 0.5 &&
    a.y < b.y + b.h - 0.5 &&
    a.y + a.h > b.y + 0.5
  );
}

test('solveBspTopology solves exact closed-form gap geometry with <=1% aspect error for 2-image trees', () => {
  const pairs = [
    [0.75, 1.333],
    [1.6, 1.5],
    [0.65, 0.72],
    [1.0, 1.25],
  ];
  const W = 340;
  const H = 520;
  const G = 10;

  for (const ratios of pairs) {
    for (const topo of ['h-2', 'v-2']) {
      const sol = solveBspTopology(ratios, topo, W, H, G);
      assert.ok(sol, `Expected solution for ${topo} with ratios ${ratios.join(',')}`);
      assert.equal(sol.slots.length, 2);

      // Inside container bounds & no overlap
      for (const s of sol.slots) {
        assert.ok(s.x >= -0.5 && s.y >= -0.5);
        assert.ok(s.x + s.w <= W + 0.5 && s.y + s.h <= H + 0.5);
        const expectedRatio = ratios[s.imageIndex];
        const actualRatio = s.w / s.h;
        const relErr = Math.abs(actualRatio - expectedRatio) / expectedRatio;
        assert.ok(relErr <= 0.01, `${topo} ratio err ${relErr} exceeds 1%`);
      }
      assert.equal(rectsOverlap(sol.slots[0], sol.slots[1]), false);

      // Verify exact closed-form gap G
      if (topo === 'h-2') {
        const gapObserved = sol.slots[1].x - (sol.slots[0].x + sol.slots[0].w);
        assert.ok(Math.abs(gapObserved - G) <= 0.01, `h-2 gap ${gapObserved} != ${G}`);
      } else {
        const gapObserved = sol.slots[1].y - (sol.slots[0].y + sol.slots[0].h);
        assert.ok(Math.abs(gapObserved - G) <= 0.01, `v-2 gap ${gapObserved} != ${G}`);
      }
    }
  }
});

test('solveBspTopology solves all 4 3-image BSP topologies with <=1% aspect error and zero overlap', () => {
  const ratios = [0.75, 1.333, 1.0];
  const W = 1200;
  const H = 1600;
  const G = 28;

  for (const topo of ['h-l1-r2', 'h-l2-r1', 'v-t1-b2', 'v-t2-b1']) {
    const sol = solveBspTopology(ratios, topo, W, H, G);
    assert.ok(sol, `Missing solution for ${topo}`);
    assert.equal(sol.slots.length, 3);

    for (const s of sol.slots) {
      assert.ok(s.x >= -0.5 && s.y >= -0.5);
      assert.ok(s.x + s.w <= W + 0.5 && s.y + s.h <= H + 0.5);
      const expected = ratios[s.imageIndex];
      const relErr = Math.abs(s.w / s.h - expected) / expected;
      assert.ok(relErr <= 0.01, `${topo} slot ${s.imageIndex} ratio err ${relErr} > 1%`);
    }

    for (let i = 0; i < sol.slots.length; i += 1) {
      for (let j = i + 1; j < sol.slots.length; j += 1) {
        assert.equal(rectsOverlap(sol.slots[i], sol.slots[j]), false);
      }
    }
  }
});

test('rankFeasibleBspSolutions rejects pairings exceeding 2.8x area imbalance', () => {
  assert.equal(BSP_MAX_AREA_RATIO, 2.8);
  // Portrait 0.5 next to panoramic 2.0 -> area ratio under equal-height h-2 is 2.0/0.5 = 4.0x (>2.8x)
  // and under equal-width v-2 is (1/0.5)/(1/2.0) = 4.0x (>2.8x) -> ZERO feasible 2-image trees!
  const feasible = rankFeasibleBspSolutions([0.5, 2.0], 340, 520, 10);
  assert.equal(feasible.length, 0);

  // Balanced duo [0.8, 1.35] easily satisfies <=2.8x
  const balanced = rankFeasibleBspSolutions([0.8, 1.35], 340, 520, 10);
  assert.ok(balanced.length >= 1);
  assert.ok(balanced[0].solution.areaRatio <= 2.8);
});
