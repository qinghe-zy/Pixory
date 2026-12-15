const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  ZINE_MAX_IMAGES_PER_VOLUME,
  ZINE_POSTCARD_STYLES,
  filterZineEligibleImages,
  buildZineBook,
  cycleZinePageTemplate,
  getNextPostcardStyle,
  reconcileZineBookAfterResume,
} = loadTsModule('src/utils/zineLayoutEngine.ts');

function makeMockImages(count, { includeVideos = 0 } = {}) {
  const out = [];
  const aspects = [
    [1200, 1600], // portrait
    [1600, 1000], // landscape
    [1200, 1200], // square
    [2400, 1000], // panoramic
    [1080, 1920], // tall portrait
  ];
  for (let i = 1; i <= count; i += 1) {
    const [w, h] = aspects[i % aspects.length];
    out.push({
      id: i,
      ipId: 7,
      mediaType: 'image',
      originalFilename: `artwork_${String(i).padStart(3, '0')}.png`,
      originalFileUri: `file:///mock/img_${i}.png`,
      thumbnailFileUri: `file:///mock/thumb_${i}.jpg`,
      width: w,
      height: h,
      fileSize: 250000 + i * 1000,
      mimeType: 'image/png',
      dominantHex: i % 2 === 0 ? '#3A669C' : '#C86D4E',
      isFavorite: i === 3,
      createdAt: `2026-0${(i % 9) + 1}-15T10:00:00.000Z`,
    });
  }
  for (let v = 1; v <= includeVideos; v += 1) {
    out.push({
      id: 1000 + v,
      ipId: 7,
      mediaType: 'video',
      originalFilename: `clip_${v}.mp4`,
      originalFileUri: `file:///mock/clip_${v}.mp4`,
      width: 1920,
      height: 1080,
    });
  }
  return out;
}

test('filterZineEligibleImages excludes videos strictly', () => {
  const mixed = makeMockImages(10, { includeVideos: 4 });
  const eligible = filterZineEligibleImages(mixed);
  assert.equal(eligible.length, 10);
  assert.ok(eligible.every((img) => img.mediaType === 'image'));
});

test('buildZineBook caps single volume at 54 images and computes multi-volume metadata', () => {
  const largePool = makeMockImages(90, { includeVideos: 5 });
  const book = buildZineBook({
    ipName: 'Chuxia Archive',
    images: largePool,
    coverImageId: 5,
    seed: 0,
    volumeIndex: 0,
  });

  assert.equal(ZINE_MAX_IMAGES_PER_VOLUME, 54);
  assert.equal(book.totalEligibleImages, 90);
  assert.equal(book.volumeCount, 2);
  assert.equal(book.volumeImageCount, 54);
  assert.equal(book.pages[0].template, 'colophon-cover');
  assert.equal(book.pages[0].images[0].id, 5);
  assert.equal(book.pages[book.pages.length - 1].template, 'colophon-end');

  // Unique stable pageIds across all pages
  const pageIds = new Set(book.pages.map((p) => p.pageId));
  assert.equal(pageIds.size, book.pages.length);

  // Adjacent body spreads never repeat the exact same template back-to-back
  const bodyPages = book.pages.slice(1, -1);
  assert.ok(bodyPages.length >= 10);
  for (let i = 1; i < bodyPages.length; i += 1) {
    assert.notEqual(
      bodyPages[i].template,
      bodyPages[i - 1].template,
      `Adjacent spreads ${i - 1} and ${i} must not repeat template ${bodyPages[i].template}`,
    );
  }
});

test('buildZineBook handles 0, 1, and 3 images gracefully and reshuffles deterministically by seed', () => {
  const empty = buildZineBook({ ipName: 'Empty', images: [] });
  assert.equal(empty.pages.length, 0);

  const single = buildZineBook({ ipName: 'One', images: makeMockImages(1) });
  assert.equal(single.pages.length, 3); // cover + optical-mat-solo + colophon-end
  assert.equal(single.pages[1].template, 'optical-mat-solo');

  const pool = makeMockImages(20);
  const seedA1 = buildZineBook({ ipName: 'SeedTest', images: pool, seed: 3 });
  const seedA2 = buildZineBook({ ipName: 'SeedTest', images: pool, seed: 3 });
  const seedB = buildZineBook({ ipName: 'SeedTest', images: pool, seed: 9 });

  assert.deepEqual(
    seedA1.pages.map((p) => p.pageId),
    seedA2.pages.map((p) => p.pageId),
  );
  assert.notDeepEqual(
    seedA1.pages.map((p) => `${p.template}:${p.images.map((i) => i.id).join(',')}`),
    seedB.pages.map((p) => `${p.template}:${p.images.map((i) => i.id).join(',')}`),
  );
});

test('reconcileZineBookAfterResume prunes deleted assets and clamps page index safely', () => {
  const pool = makeMockImages(14);
  const book = buildZineBook({ ipName: 'ResumeTest', images: pool, seed: 1 });
  const surviving = new Map(pool.slice(0, 8).map((img) => [img.id, { ...img, notes: 'updated note' }]));

  const res = reconcileZineBookAfterResume(book, surviving, book.pages.length - 1);
  assert.ok(res.removedCount > 0);
  assert.ok(res.nextPageIndex >= 0 && res.nextPageIndex < res.book.pages.length);
  for (const page of res.book.pages) {
    for (const img of page.images) {
      assert.ok(surviving.has(img.id), `Deleted image ${img.id} should have been pruned`);
      assert.equal(img.notes, 'updated note');
    }
  }

  // Deleting all images yields an empty page list so caller closes cleanly
  const allDeleted = reconcileZineBookAfterResume(book, new Map(), 2);
  assert.equal(allDeleted.book.pages.length, 0);
  assert.equal(allDeleted.nextPageIndex, 0);
});

test('cycleZinePageTemplate updates only current page in place while preserving pageId and images', () => {
  const pool = makeMockImages(12);
  const book = buildZineBook({ ipName: 'CycleTest', images: pool, seed: 2 });

  // Cover toggles colophon-cover <-> cover-centered
  const cover = book.pages[0];
  const coverNext = cycleZinePageTemplate(cover);
  assert.equal(coverNext.pageId, cover.pageId);
  assert.equal(coverNext.template, 'cover-centered');
  assert.equal(cycleZinePageTemplate(coverNext).template, 'colophon-cover');

  // Solo page cycles through 5 distinct museum templates
  const soloPage = {
    pageId: 'solo-test',
    pageNumber: 2,
    template: 'optical-mat-solo',
    images: [pool[0]],
    plateLabel: 'PLATE 01',
    accentHexes: ['#3A669C'],
  };
  const seenSolo = new Set([soloPage.template]);
  let cur = soloPage;
  for (let i = 0; i < 4; i += 1) {
    cur = cycleZinePageTemplate(cur);
    assert.equal(cur.pageId, soloPage.pageId);
    assert.deepEqual(cur.images, soloPage.images);
    seenSolo.add(cur.template);
  }
  assert.equal(seenSolo.size, 5);

  // Diptych cycles staggered -> horizontal -> vertical
  const dip = {
    pageId: 'dip-test',
    pageNumber: 3,
    template: 'staggered-diptych',
    images: [pool[0], pool[1]],
    plateLabel: 'PLATE 02-03',
    accentHexes: [],
  };
  const dip2 = cycleZinePageTemplate(dip);
  const dip3 = cycleZinePageTemplate(dip2);
  assert.equal(dip2.template, 'paired-dialogue');
  assert.equal(dip2.orientationVariant, 'horizontal');
  assert.equal(dip3.orientationVariant, 'vertical');

  // Postcard export exposes 'current-spread' first + 21 diverse archival styles (incl. 2 landscape-first + 3 curated responsive) and cycles cleanly
  assert.equal(ZINE_POSTCARD_STYLES.length, 22);
  const firstStyle = ZINE_POSTCARD_STYLES[0].id;
  assert.equal(firstStyle, 'current-spread');
  let styleId = firstStyle;
  const visited = new Set([styleId]);
  for (let i = 0; i < 22; i += 1) {
    styleId = getNextPostcardStyle(styleId).id;
    visited.add(styleId);
  }
  assert.equal(visited.size, 22);
  assert.equal(styleId, firstStyle);
});

test('buildZineBook assigns curated editorialArchitecture evenly without consecutive repeats', () => {
  const images = makeMockImages(30);
  const book = buildZineBook({ ipName: 'Chuxia', images, seed: 42 });
  const assigned = book.pages
    .map((p) => p.editorialArchitecture)
    .filter((a) => Boolean(a));
  assert.ok(assigned.length >= 8, `Expected >=8 regular architectural pages, got ${assigned.length}`);
  const uniqueSet = new Set(assigned);
  assert.ok(uniqueSet.size >= Math.min(8, assigned.length), `Expected diverse architectures, got ${uniqueSet.size}`);
  for (let i = 1; i < assigned.length; i += 1) {
    assert.notEqual(
      assigned[i],
      assigned[i - 1],
      `Consecutive pages repeated architecture "${assigned[i]}" at index ${i}`,
    );
  }
});
