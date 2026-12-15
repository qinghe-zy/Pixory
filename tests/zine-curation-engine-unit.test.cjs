const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const { createZineSessionSeed, isExtremeAspectRatio } = loadTsModule('src/utils/zineCurationEngine.ts');
const { buildZineBook, filterZineEligibleImages } = loadTsModule('src/utils/zineLayoutEngine.ts');

function makePaletteImage(id, w, h, palette, { fav = false, date = '2026-04-12T10:00:00.000Z' } = {}) {
  return {
    id,
    ipId: 42,
    mediaType: 'image',
    originalFilename: `plate_${id}.jpg`,
    originalFileUri: `file:///mock/${id}.jpg`,
    width: w,
    height: h,
    dominantHex: palette[0],
    paletteJson: JSON.stringify(palette),
    isFavorite: fav,
    createdAt: date,
  };
}

test('createZineSessionSeed never returns 0 and rotates away from lastSeed', () => {
  let prev = 0;
  const seen = new Set();
  for (let i = 0; i < 20; i += 1) {
    const next = createZineSessionSeed(42, prev);
    assert.ok(next > 0);
    assert.notEqual(next, prev);
    seen.add(next);
    prev = next;
  }
  assert.ok(seen.size >= 15);
});

test('extreme aspect ratios (<0.42 or >2.4) stay strictly solo and non-cropped', () => {
  const pool = [
    makePaletteImage(1, 3000, 900, ['#334455', '#8899AA']), // r = 3.33 extreme panoramic
    makePaletteImage(2, 600, 1800, ['#36485A', '#90A0B0']), // r = 0.33 extreme tall scroll
    makePaletteImage(3, 1200, 1500, ['#3A4C5E', '#A0B0C0']),
    makePaletteImage(4, 1500, 1200, ['#3D4E60', '#A4B4C4']),
    makePaletteImage(5, 1200, 1200, ['#415264', '#AABACA']),
    makePaletteImage(6, 1200, 1600, ['#445668', '#B0C0D0']),
  ];
  assert.equal(isExtremeAspectRatio(3000, 900), true);
  assert.equal(isExtremeAspectRatio(600, 1800), true);
  assert.equal(isExtremeAspectRatio(1200, 1600), false);

  const book = buildZineBook({ ipName: 'Extremes', images: pool, seed: 777 });
  for (const page of book.pages.slice(1, -1)) {
    for (const img of page.images) {
      if (isExtremeAspectRatio(img.width, img.height)) {
        assert.equal(
          page.images.length,
          1,
          `Extreme aspect image ${img.id} (${img.width}x${img.height}) must not be grouped into multi-image spread`,
        );
      }
    }
  }
});

test('clashing high-chroma pairs never land together on the same multi-image spread', () => {
  const reds = Array.from({ length: 6 }, (_, i) =>
    makePaletteImage(10 + i, 1200, 1600, ['#E82818', '#D11E10'], { date: `2026-03-0${i + 1}T10:00:00.000Z` }),
  );
  const greens = Array.from({ length: 6 }, (_, i) =>
    makePaletteImage(20 + i, 1200, 1600, ['#12C848', '#0EB03C'], { date: `2026-03-1${i}T10:00:00.000Z` }),
  );
  const pool = [...reds, ...greens];

  for (const seed of [11, 29, 53, 97]) {
    const book = buildZineBook({ ipName: 'ClashCheck', images: pool, seed });
    for (const page of book.pages.slice(1, -1)) {
      if (page.images.length >= 2) {
        const hasRed = page.images.some((im) => im.id >= 10 && im.id < 20);
        const hasGreen = page.images.some((im) => im.id >= 20 && im.id < 30);
        assert.equal(
          hasRed && hasGreen,
          false,
          `Garish red+green pair leaked onto same spread under seed=${seed}`,
        );
      }
    }
  }
});

test('same seed reproduces curation while distinct seeds curate different orderings across 0/1/2/3/20/90 sizes', () => {
  assert.equal(buildZineBook({ ipName: '0', images: [], seed: 1 }).pages.length, 0);
  assert.equal(buildZineBook({ ipName: '1', images: [makePaletteImage(1, 1000, 1000, ['#556677'])], seed: 1 }).pages.length, 3);

  for (const count of [2, 3, 20]) {
    const items = Array.from({ length: count }, (_, i) =>
      makePaletteImage(i + 1, i % 2 === 0 ? 1200 : 1600, i % 2 === 0 ? 1600 : 1200, [
        i % 2 === 0 ? '#3E5A82' : '#4E6B94',
      ]),
    );
    const b = buildZineBook({ ipName: `N=${count}`, images: items, seed: 101 });
    assert.equal(b.volumeImageCount, count);
    assert.ok(b.pages.length >= 3);
    assert.equal(b.pages[b.pages.length - 1].template, 'colophon-end');
    const bodyPages = b.pages.slice(1, -1);
    for (let i = 2; i < bodyPages.length; i += 1) {
      const consecutiveDense =
        bodyPages[i].images.length > 1 &&
        bodyPages[i - 1].images.length > 1 &&
        bodyPages[i - 2].images.length > 1;
      assert.equal(consecutiveDense, false, 'Expected breather solo page after at most 2 dense spreads');
    }
  }

  // 90 images -> 54-cap diversity sampling covers distinct hues cleanly & differs across seeds
  const hues = ['#D04030', '#C98A2B', '#2E8B57', '#2B6CB0', '#6B46C1', '#4A5568'];
  const large = Array.from({ length: 90 }, (_, i) =>
    makePaletteImage(i + 1, 1200, i % 3 === 0 ? 900 : 1500, [hues[i % hues.length]], {
      fav: i === 4 || i === 19,
      date: `2026-0${(i % 8) + 1}-15T00:00:00.000Z`,
    }),
  );
  const runA1 = buildZineBook({ ipName: 'Large', images: large, seed: 1234 });
  const runA2 = buildZineBook({ ipName: 'Large', images: large, seed: 1234 });
  const runB = buildZineBook({ ipName: 'Large', images: large, seed: 5678 });

  assert.equal(runA1.volumeImageCount, 54);
  assert.deepEqual(runA1.pages.map((p) => p.pageId), runA2.pages.map((p) => p.pageId));
  assert.notDeepEqual(
    runA1.pages.map((p) => `${p.template}:${p.images.map((im) => im.id).join(',')}`),
    runB.pages.map((p) => `${p.template}:${p.images.map((im) => im.id).join(',')}`),
  );
  assert.ok(runA1.bookPaletteHexes.length >= 4, 'k-center sampling should preserve chromatic diversity');
  assert.equal(filterZineEligibleImages(large).length, 90);
});
