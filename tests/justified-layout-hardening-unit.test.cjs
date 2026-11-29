const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const { computeJustifiedLayout, JUSTIFIED_GAP, JUSTIFIED_ROW_GAP, JUSTIFIED_HORIZONTAL_PADDING } = loadTsModule(
  'src/utils/justifiedLayout.ts',
);

test('justified layout enforces 0px edge-to-edge zero gap and padding', () => {
  assert.equal(JUSTIFIED_GAP, 0);
  assert.equal(JUSTIFIED_ROW_GAP, 0);
  assert.equal(JUSTIFIED_HORIZONTAL_PADDING, 0);
});

test('all-portrait stream on narrow 390dp phone caps row density at <= 3, fills non-last rows flush, and avoids skinny strips', () => {
  const portraits = Array.from({ length: 8 }, (_, idx) => ({
    id: idx + 1,
    width: 900,
    height: 1600,
  }));

  const rows = computeJustifiedLayout(portraits, {
    containerWidth: 390,
    targetHeight: 150,
  });

  assert.ok(rows.length >= 3);
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    assert.ok(row.cells.length <= 3, `expected <= 3 cells per row, got ${row.cells.length}`);
    for (const cell of row.cells) {
      assert.ok(cell.renderedWidth >= 105, `expected cell >= 105dp, got ${cell.renderedWidth}`);
    }
    if (rowIndex < rows.length - 1) {
      const widthSum = row.cells.reduce((sum, cell) => sum + cell.renderedWidth, 0);
      assert.equal(widthSum, 390, `expected full 390dp non-last row, got ${widthSum}`);
    }
  }
});

test('9:16 adjacent to 16:9 pairs flush edge-to-edge and single non-last rows never leave blank whitespace', () => {
  const mixed = [
    { id: 1, width: 900, height: 1600 }, // 9:16
    { id: 2, width: 1600, height: 900 }, // 16:9
    { id: 3, width: 1200, height: 900 },
  ];

  const rows = computeJustifiedLayout(mixed, {
    containerWidth: 390,
    targetHeight: 150,
  });

  // Strict source order preserved
  const flattenedIds = rows.flatMap((r) => r.cells.map((c) => c.item.id));
  assert.deepEqual(flattenedIds, [1, 2, 3]);

  // First row pairs 9:16 + 16:9 flush to 390dp with zero whitespace hole
  assert.ok(rows[0].cells[0].renderedWidth >= 82);
  const firstRowWidth = rows[0].cells.reduce((sum, cell) => sum + cell.renderedWidth, 0);
  assert.equal(firstRowWidth, 390);

  // Forced solo portrait non-last row (before 21:9 ultrawide) also expands cleanly to 100% width
  const forcedBreakRows = computeJustifiedLayout(
    [
      { id: 10, width: 900, height: 1600 },
      { id: 11, width: 2520, height: 900 },
      { id: 12, width: 1600, height: 900 },
    ],
    { containerWidth: 390, targetHeight: 150 },
  );
  assert.equal(forcedBreakRows.length >= 2, true);
  assert.equal(
    forcedBreakRows[0].cells.reduce((sum, cell) => sum + cell.renderedWidth, 0),
    390,
  );
});

test('raw-ratio >= 2.2 panoramas isolate onto a flush solo row and wide >= 1.5 final solo rows fill full container width', () => {
  const panoramaStream = [
    { id: 1, width: 1200, height: 1200 },
    { id: 2, width: 2300, height: 1000 }, // raw ratio 2.3 >= 2.2 even when MAX_RATIO clamp applies
    { id: 3, width: 1800, height: 1000 }, // trailing wide solo item >= 1.5
  ];

  const rows = computeJustifiedLayout(panoramaStream, {
    containerWidth: 390,
    targetHeight: 150,
  });

  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.cells.map((c) => c.item.id)), [[1], [2], [3]]);
  assert.equal(rows[0].cells[0].renderedWidth, 390);
  assert.equal(rows[1].cells[0].renderedWidth, 390);
  assert.equal(rows[2].cells[0].renderedWidth, 390);
});

test('empty or zero containerWidth returns empty rows cleanly', () => {
  assert.deepEqual(computeJustifiedLayout([], { containerWidth: 390 }), []);
  assert.deepEqual(computeJustifiedLayout([{ id: 1, width: 100, height: 100 }], { containerWidth: 0 }), []);
});

test('compact justified mode scales height proportionally on incomplete last portrait row instead of square-cropping', () => {
  const rows = computeJustifiedLayout(
    [
      { id: 1, width: 900, height: 1600 },
    ],
    { containerWidth: 390, targetHeight: 105 },
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].cells.length, 1);
  assert.ok(rows[0].height > 105, `expected raised height > 105 to preserve portrait aspect, got ${rows[0].height}`);
  assert.ok(rows[0].cells[0].renderedWidth < rows[0].height, 'portrait trailing item must remain taller than wide');
});

test('computeJustifiedLayout respects 3-tier padding, horizontal gap, and vertical rowGap across 210/150/105 densities', () => {
  const sample = Array.from({ length: 7 }, (_, idx) => ({
    id: idx + 1,
    width: idx % 2 === 0 ? 1200 : 900,
    height: idx % 2 === 0 ? 900 : 1200,
  }));

  const specs = [
    { targetHeight: 210, horizontalPadding: 5, gap: 3, rowGap: 4 },
    { targetHeight: 150, horizontalPadding: 4, gap: 2.5, rowGap: 3 },
    { targetHeight: 105, horizontalPadding: 3, gap: 2, rowGap: 3 },
  ];

  for (const spec of specs) {
    const containerWidth = 390;
    const expectedInnerWidth = containerWidth - spec.horizontalPadding * 2;
    const rows = computeJustifiedLayout(sample, {
      containerWidth,
      ...spec,
    });
    assert.ok(rows.length >= 2);
    let expectedTop = 0;
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex];
      assert.equal(row.top, expectedTop);
      const cellsWidth = row.cells.reduce((sum, cell) => sum + cell.renderedWidth, 0);
      const totalWithGaps = cellsWidth + spec.gap * Math.max(0, row.cells.length - 1);
      if (rowIndex < rows.length - 1) {
        assert.equal(totalWithGaps, expectedInnerWidth);
      } else {
        assert.ok(totalWithGaps <= expectedInnerWidth);
      }
      expectedTop += row.height + spec.rowGap;
    }
  }
});
