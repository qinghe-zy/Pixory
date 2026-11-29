const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  MASONRY_MIN_CARD_HEIGHT,
  resolveMasonryAspectInfo,
  getMasonryItemType,
  computeMasonryEstimates,
} = loadTsModule('src/utils/masonryLayout.ts');

test('resolveMasonryAspectInfo handles missing/invalid 0x0 dimensions with 1:1 fallback', () => {
  const zero = resolveMasonryAspectInfo(0, 0, { columnWidth: 180 });
  assert.equal(zero.rawRatio, 1);
  assert.equal(zero.span, 1);
  assert.equal(zero.isTallOverflow, false);
  assert.equal(zero.cardWidth, 180);
  assert.equal(zero.imageHeight, 180);

  const neg = resolveMasonryAspectInfo(-100, NaN, { columnWidth: 180 });
  assert.equal(neg.rawRatio, 1);
  assert.equal(neg.imageHeight, 180);
});

test('resolveMasonryAspectInfo caps ultra-tall 1:4 chat strips cleanly without cropping 9:16', () => {
  // 9:16 (0.5625) fits within maxHeightRatio 2.0 (minRatio 0.5)
  const phone916 = resolveMasonryAspectInfo(900, 1600, {
    columnWidth: 180,
    maxHeightRatio: 2.0,
  });
  assert.equal(phone916.isTallOverflow, false);
  assert.equal(phone916.imageHeight, 320);

  // 1:4 strip (0.25) triggers tall overflow and caps height at columnWidth * 2.0
  const strip14 = resolveMasonryAspectInfo(400, 1600, {
    columnWidth: 180,
    maxHeightRatio: 2.0,
  });
  assert.equal(strip14.isTallOverflow, true);
  assert.equal(strip14.imageHeight, 360);
});

test('resolveMasonryAspectInfo grants 2-column span and min height for ultra-wide 21:9 banners', () => {
  const banner = resolveMasonryAspectInfo(2520, 900, {
    columnWidth: 180,
    gap: 8,
    columns: 2,
    allowPanoramaSpan: true,
  });
  assert.equal(banner.isUltraWide, true);
  assert.equal(banner.span, 2);
  assert.equal(banner.cardWidth, 368);
  assert.ok(banner.imageHeight >= MASONRY_MIN_CARD_HEIGHT);

  const disabledBanner = resolveMasonryAspectInfo(2520, 900, {
    columnWidth: 180,
    gap: 8,
    columns: 3,
    allowPanoramaSpan: false,
  });
  assert.equal(disabledBanner.span, 1);
  assert.ok(disabledBanner.imageHeight >= MASONRY_MIN_CARD_HEIGHT);
});

test('computeMasonryEstimates preserves strict source index 0..N-1 shortest-column assignment', () => {
  const items = [
    { id: 101, width: 900, height: 1600 }, // 9:16 tall -> col 0
    { id: 102, width: 1600, height: 900 }, // 16:9 wide -> col 1 (shorter after col 0 gets tall)
    { id: 103, width: 1000, height: 1000 }, // 1:1 -> must go to col 1 because col 1 is still shorter than col 0
    { id: 104, width: 1000, height: 1000 },
  ];

  const { placements } = computeMasonryEstimates(items, {
    containerWidth: 384,
    columns: 2,
    gap: 8,
    horizontalPadding: 8,
    maxHeightRatio: 2.0,
    allowPanoramaSpan: true,
  });

  assert.deepEqual(
    placements.map((p) => p.id),
    [101, 102, 103, 104],
  );
  assert.equal(placements[0].column, 0);
  assert.equal(placements[1].column, 1);
  assert.equal(placements[2].column, 1);
  assert.equal(placements[0].isTallOverflow, false);
});

test('getMasonryItemType classifies aspect buckets consistently', () => {
  assert.equal(getMasonryItemType(2560, 900), 'panorama');
  assert.equal(getMasonryItemType(300, 1600, 2.0), 'tall-overflow');
  assert.equal(getMasonryItemType(900, 1600, 2.0), 'portrait-tall');
  assert.equal(getMasonryItemType(1000, 1000), 'square');
  assert.equal(getMasonryItemType(1600, 900), 'landscape');
});

test('computeMasonryEstimates respects distinct horizontal gap and vertical rowGap', () => {
  const items = [
    { id: 1, width: 1000, height: 1000 },
    { id: 2, width: 1000, height: 1000 },
    { id: 3, width: 1000, height: 1000 },
  ];
  const { placements, columnWidth } = computeMasonryEstimates(items, {
    containerWidth: 373,
    columns: 2,
    gap: 3,
    rowGap: 4,
    horizontalPadding: 5,
  });
  // usable = 373 - 10 = 363; columnWidth = (363 - 3) / 2 = 180
  assert.equal(columnWidth, 180);
  assert.equal(placements[0].y, 0);
  assert.equal(placements[1].y, 0);
  assert.equal(placements[2].y, 184); // 180 + rowGap(4)
});
