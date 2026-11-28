const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

const oklabColor = loadTsModule('src/utils/oklabColor.ts');
const visualSim = loadTsModule('src/utils/visualSimilarity.ts');
const colorSpectrum = loadTsModule('src/utils/colorSpectrum.ts');
const { imageRepository } = loadTsModule('src/database/repositories/imageRepository.ts', {
  'expo-sqlite': {},
});
const featureIndex = loadTsModule('src/services/visualFeatureIndexService.ts', {
  'expo-sqlite': {},
});
const { registerDatabaseSpace } = loadTsModule(
  'src/database/databaseSpaceRegistry.ts',
);

function makeRgba64(pixelFn) {
  const rgba = new Uint8ClampedArray(64 * 64 * 4);
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const [r, g, b, a = 255] = pixelFn(x, y);
      const off = (y * 64 + x) * 4;
      rgba[off] = r;
      rgba[off + 1] = g;
      rgba[off + 2] = b;
      rgba[off + 3] = a;
    }
  }
  return rgba;
}

function makeGray32FromFn(fn) {
  const gray = new Float64Array(32 * 32);
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      gray[y * 32 + x] = fn(x, y);
    }
  }
  return gray;
}

function mirrorRgba64Horizontal(rgba64) {
  const out = new Uint8ClampedArray(64 * 64 * 4);
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const src = (y * 64 + (63 - x)) * 4;
      const dst = (y * 64 + x) * 4;
      out[dst] = rgba64[src];
      out[dst + 1] = rgba64[src + 1];
      out[dst + 2] = rgba64[src + 2];
      out[dst + 3] = rgba64[src + 3];
    }
  }
  return out;
}

function createV82SqliteWrapper() {
  const rawDb = new DatabaseSync(':memory:');
  rawDb.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE ips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      deletedAt TEXT,
      updatedAt TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
    );
    CREATE TABLE groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ipId INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT DEFAULT 'uncategorized',
      updatedAt TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
    );
    CREATE TABLE image_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ipId INTEGER NOT NULL,
      importBatchId INTEGER,
      sourceOrder INTEGER,
      groupId INTEGER,
      mediaType TEXT NOT NULL DEFAULT 'image',
      originalFileUri TEXT NOT NULL DEFAULT 'file:///orig.jpg',
      thumbnailFileUri TEXT,
      coverThumbnailFileUri TEXT,
      originalFilename TEXT NOT NULL DEFAULT 'art.png',
      internalFilename TEXT NOT NULL DEFAULT 'art.png',
      width INTEGER NOT NULL DEFAULT 1000,
      height INTEGER NOT NULL DEFAULT 1000,
      durationMs INTEGER,
      mimeType TEXT NOT NULL DEFAULT 'image/png',
      fileSize INTEGER NOT NULL DEFAULT 1024,
      isFavorite INTEGER NOT NULL DEFAULT 0,
      note TEXT,
      deletedAt TEXT,
      createdAt TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
      updatedAt TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
      lastViewedAt TEXT,
      lastPlaybackPositionMs INTEGER,
      previewStatus TEXT NOT NULL DEFAULT 'ready',
      contentHash TEXT,
      visualHash TEXT,
      dominantHex TEXT,
      dominantHue REAL,
      dominantL REAL,
      dominantS REAL,
      dominantOkHue REAL,
      paletteVec TEXT,
      paletteJson TEXT,
      visualPHash TEXT,
      visualPHashFlip TEXT,
      visualCldL TEXT,
      visualCldAb TEXT,
      visualMiniEhd TEXT,
      visualFeaturesVersion INTEGER
    );
    CREATE TABLE image_groups (
      imageAssetId INTEGER NOT NULL,
      groupId INTEGER NOT NULL,
      PRIMARY KEY (imageAssetId, groupId)
    );
    CREATE TABLE tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL
    );
    CREATE TABLE image_tags (
      imageAssetId INTEGER NOT NULL,
      tagId INTEGER NOT NULL,
      PRIMARY KEY (imageAssetId, tagId)
    );
    CREATE TABLE image_palettes (
      imageAssetId INTEGER NOT NULL,
      slot INTEGER NOT NULL,
      hueBucket TEXT NOT NULL,
      l REAL NOT NULL,
      s REAL NOT NULL,
      weight REAL NOT NULL,
      PRIMARY KEY (imageAssetId, slot),
      FOREIGN KEY (imageAssetId) REFERENCES image_assets(id) ON DELETE CASCADE
    );
    INSERT INTO ips (id, name) VALUES (1, 'TestIP');
  `);

  const wrapper = {
    raw: rawDb,
    async getAllAsync(sql, ...params) {
      return rawDb.prepare(sql).all(...params);
    },
    async getFirstAsync(sql, ...params) {
      const row = rawDb.prepare(sql).get(...params);
      return row ?? null;
    },
    async runAsync(sql, ...params) {
      const res = rawDb.prepare(sql).run(...params);
      return {
        changes: Number(res.changes ?? 0),
        lastInsertRowId: Number(res.lastInsertRowid ?? 0),
      };
    },
    async execAsync(sql) {
      rawDb.exec(sql);
    },
    async withTransactionAsync(fn) {
      rawDb.exec('BEGIN');
      try {
        const result = await fn();
        rawDb.exec('COMMIT');
        return result;
      } catch (err) {
        rawDb.exec('ROLLBACK');
        throw err;
      }
    },
    close() {
      rawDb.close();
    },
  };
  return wrapper;
}

test('OKLab quantization preserves exact zero-point 128 on neutrals and sums weights strictly to 255', () => {
  assert.equal(oklabColor.quantizeOklabAb(0), 128);
  assert.equal(oklabColor.dequantizeOklabAb(128), 0);

  const grayRgba = makeRgba64(() => [128, 128, 128, 255]);
  const grayProfile = oklabColor.extractOklabColorProfileFromRgba(grayRgba, 64, 64);
  assert.equal(grayProfile.dominantHue, -1);
  assert.equal(grayProfile.dominantOkHue, -1);

  // Neutral paletteVec slot 0 bytes [L, a, b, W]: a === 128 (0x80), b === 128 (0x80), w === 255 (0xFF)
  const slot0A = Number.parseInt(grayProfile.paletteVec.slice(2, 4), 16);
  const slot0B = Number.parseInt(grayProfile.paletteVec.slice(4, 6), 16);
  const slot0W = Number.parseInt(grayProfile.paletteVec.slice(6, 8), 16);
  assert.equal(slot0A, 128);
  assert.equal(slot0B, 128);
  assert.equal(slot0W, 255);

  const multiVec = oklabColor.encodePaletteVec([
    { l: 0.65, a: 0.14, b: 0.05, weight: 0.371 },
    { l: 0.52, a: -0.09, b: 0.12, weight: 0.314 },
    { l: 0.31, a: 0.01, b: -0.15, weight: 0.193 },
    { l: 0.85, a: 0.02, b: 0.02, weight: 0.081 },
    { l: 0.22, a: -0.04, b: -0.06, weight: 0.041 },
  ]);
  let weightSum = 0;
  for (let i = 0; i < 5; i += 1) {
    weightSum += Number.parseInt(multiVec.slice(i * 8 + 6, i * 8 + 8), 16);
  }
  assert.equal(weightSum, 255);
});

test('OKHSL relative saturation protects bright pastels from muted misclassification & suppresses studio backdrop', () => {
  // Macaron Pink #FFB3D9 -> vivid in perceptual pastel gamut despite low absolute OKLab C
  const pinkLab = oklabColor.srgbToOklab(255, 179, 217);
  const pinkRelS = oklabColor.oklabToRelativeSaturation(pinkLab.l, pinkLab.a, pinkLab.b);
  assert.ok(pinkRelS > 0.6, `expected vivid pastel relative S > 0.6, got ${pinkRelS}`);

  // Genuinely muted sage #8E9B8C
  const sageLab = oklabColor.srgbToOklab(142, 155, 140);
  const sageRelS = oklabColor.oklabToRelativeSaturation(sageLab.l, sageLab.a, sageLab.b);
  assert.ok(sageRelS < 0.35, `expected muted sage relative S < 0.35, got ${sageRelS}`);

  // White border studio illustration: 50% white background mostly at edges, vibrant crimson center sprite
  const borderedRgba = makeRgba64((x, y) => {
    const inCenter = x >= 18 && x < 46 && y >= 16 && y < 48;
    return inCenter ? [220, 42, 64, 255] : [252, 252, 252, 255];
  });
  const profile = oklabColor.extractOklabColorProfileFromRgba(borderedRgba, 64, 64);
  assert.notEqual(
    profile.dominantHue,
    -1,
    'white border backdrop should not drown out central saturated crimson sprite',
  );
  assert.ok(
    profile.palette.some((s) => s.hueBucket === 'red' && s.weight > 0.3),
    'central crimson swatch should hold strong palette weight',
  );
});

test('5x5 EMD distinguishes 90/10 vs 10/90 palette weight reversals accurately', () => {
  const red = oklabColor.srgbToOklab(220, 42, 54);
  const blue = oklabColor.srgbToOklab(42, 102, 224);

  const vecA = oklabColor.encodePaletteVec([
    { ...red, weight: 0.9 },
    { ...blue, weight: 0.1 },
  ]);
  const vecB = oklabColor.encodePaletteVec([
    { ...red, weight: 0.1 },
    { ...blue, weight: 0.9 },
  ]);
  const vecC = oklabColor.encodePaletteVec([
    { ...red, weight: 0.86 },
    { ...blue, weight: 0.14 },
  ]);

  const bufA = new Float32Array(20);
  const bufB = new Float32Array(20);
  const bufC = new Float32Array(20);
  const cA = oklabColor.decodePaletteVecInto(vecA, bufA);
  const cB = oklabColor.decodePaletteVecInto(vecB, bufB);
  const cC = oklabColor.decodePaletteVecInto(vecC, bufC);

  const emdReversal = oklabColor.computePaletteEmdFromBuffers(bufA, cA, bufB, cB);
  const emdClose = oklabColor.computePaletteEmdFromBuffers(bufA, cA, bufC, cC);
  assert.ok(emdReversal > 0.12, `expected large EMD on 90/10 vs 10/90 flip, got ${emdReversal}`);
  assert.ok(emdClose < 0.03, `expected small EMD on close ratio, got ${emdClose}`);
});

test('63-bit AC pHash avoids flat-image bias, matches odd-u mathematical horizontal flip, and Mini-EHD swaps 45/135 on mirror', () => {
  // Flat solid image: all 63 AC coefficients are 0 -> median is 0 -> strict coeff > median yields 0x0
  const flatGray = makeGray32FromFn(() => 0.5);
  const flatPair = visualSim.computePHashPairFromGray32(flatGray);
  assert.equal(flatPair.pHash, '0000000000000000');
  assert.equal(flatPair.pHashFlip, '0000000000000000');

  // High-contrast asymmetric diagonal pattern `/` (64x64 -> 32x32)
  const diagRgba64 = makeRgba64((x, y) => {
    const band = Math.abs(x - (63 - y)) < 8;
    const accent = x > 36 && y > 36;
    if (band) return [245, 220, 120, 255];
    if (accent) return [210, 60, 80, 255];
    return [24, 34, 62, 255];
  });
  const mirroredRgba64 = mirrorRgba64Horizontal(diagRgba64);

  const rgba32 = visualSim.poolRgba64To32(diagRgba64);
  const mirrorRgba32 = visualSim.poolRgba64To32(mirroredRgba64);

  const origDesc = visualSim.extractSpatialDescriptorsFromRgba32(rgba32, true);
  const mirrorDesc = visualSim.extractSpatialDescriptorsFromRgba32(mirrorRgba32, true);

  // Bit 63 MSB must stay 0 (first hex char <= 7)
  assert.ok(Number.parseInt(origDesc.pHash[0], 16) <= 7);
  // Mathematical odd-u sign flip must match physical horizontally mirrored 32x32 pHash bit-for-bit!
  assert.equal(origDesc.pHashFlip, mirrorDesc.pHash);

  // Score normal vs physically mirrored candidate jointly
  const profileOrig = oklabColor.extractOklabColorProfileFromRgba(diagRgba64, 64, 64);
  const profileMirror = oklabColor.extractOklabColorProfileFromRgba(mirroredRgba64, 64, 64);
  const [pHi, pLo] = visualSim.parseHex64ToWords(origDesc.pHash);
  const [pfHi, pfLo] = visualSim.parseHex64ToWords(origDesc.pHashFlip);
  const [mHi, mLo] = visualSim.parseHex64ToWords(mirrorDesc.pHash);
  const [mfHi, mfLo] = visualSim.parseHex64ToWords(mirrorDesc.pHashFlip);

  const seedCtx = visualSim.buildSeedScoringContext(
    {
      id: 1,
      mediaType: 'image',
      width: 1000,
      height: 1000,
      visualHash: null,
      dominantHue: profileOrig.dominantHue,
      pHashHi: pHi,
      pHashLo: pLo,
      pHashFlipHi: pfHi,
      pHashFlipLo: pfLo,
      hasPHash: true,
      cldL: visualSim.decodeHexBytes(origDesc.cldL, 16),
      cldAb: visualSim.decodeHexBytes(origDesc.cldAb, 32),
      miniEhd: visualSim.decodeMiniEhdNibbles(origDesc.miniEhd),
      paletteVec: profileOrig.paletteVec,
    },
    'composition',
    'similar',
  );

  const mirrorCand = {
    id: 2,
    mediaType: 'image',
    width: 1000,
    height: 1000,
    visualHash: null,
    dominantHue: profileMirror.dominantHue,
    pHashHi: mHi,
    pHashLo: mLo,
    pHashFlipHi: mfHi,
    pHashFlipLo: mfLo,
    hasPHash: true,
    cldL: visualSim.decodeHexBytes(mirrorDesc.cldL, 16),
    cldAb: visualSim.decodeHexBytes(mirrorDesc.cldAb, 32),
    miniEhd: visualSim.decodeMiniEhdNibbles(mirrorDesc.miniEhd),
    paletteVec: profileMirror.paletteVec,
  };

  const scoreRes = visualSim.scoreVisualCandidate(seedCtx, mirrorCand, 'composition', 0, 'similar');
  assert.ok(scoreRes && scoreRes.score > 0.9, `expected mirrored diagonal match > 0.9, got ${scoreRes?.score}`);
  assert.equal(scoreRes.flipped, true);
});

test('Complementary +180 rotates both paletteVec and cldAb together, and video mode preserves cldL/cldAb', () => {
  // Video cover (includeStructural = false) must still emit cldL and cldAb while skipping pHash/Mini-EHD
  // Seed: Warm Orange (75% left) + Warm Rose (25% right) — cohesive warm palette
  const splitWarmCool = makeRgba64((x) => (x < 48 ? [232, 128, 44, 255] : [225, 92, 132, 255]));
  // Complementary target: Cool Cyan (75% left, opposing Orange) + Fresh Mint (25% right, opposing Rose)
  const splitComp = makeRgba64((x) => (x < 48 ? [44, 185, 225, 255] : [92, 202, 138, 255]));

  const rgba32A = visualSim.poolRgba64To32(splitWarmCool);
  const rgba32VideoComp = visualSim.poolRgba64To32(splitComp);
  const spatialA = visualSim.extractSpatialDescriptorsFromRgba32(rgba32A, true);
  const spatialVideoComp = visualSim.extractSpatialDescriptorsFromRgba32(rgba32VideoComp, false);

  assert.equal(spatialVideoComp.pHash, '');
  assert.equal(spatialVideoComp.miniEhd, '');
  assert.equal(spatialVideoComp.cldL.length, 32);
  assert.equal(spatialVideoComp.cldAb.length, 64);

  const profA = oklabColor.extractOklabColorProfileFromRgba(splitWarmCool, 64, 64);
  const profB = oklabColor.extractOklabColorProfileFromRgba(splitComp, 64, 64);
  const [pHi, pLo] = visualSim.parseHex64ToWords(spatialA.pHash);
  const [pfHi, pfLo] = visualSim.parseHex64ToWords(spatialA.pHashFlip);

  const compCtx = visualSim.buildSeedScoringContext(
    {
      id: 1,
      mediaType: 'image',
      width: 1000,
      height: 1000,
      visualHash: null,
      dominantHue: profA.dominantHue,
      pHashHi: pHi,
      pHashLo: pLo,
      pHashFlipHi: pfHi,
      pHashFlipLo: pfLo,
      hasPHash: true,
      cldL: visualSim.decodeHexBytes(spatialA.cldL, 16),
      cldAb: visualSim.decodeHexBytes(spatialA.cldAb, 32),
      miniEhd: visualSim.decodeMiniEhdNibbles(spatialA.miniEhd),
      paletteVec: profA.paletteVec,
    },
    'palette',
    'complementary',
  );

  // Candidate matching complementary layout (+180 left<->right swapped colors)
  const candCompVideo = {
    id: 2,
    mediaType: 'video',
    width: 1000,
    height: 1000,
    visualHash: null,
    dominantHue: profB.dominantHue,
    pHashHi: 0,
    pHashLo: 0,
    pHashFlipHi: 0,
    pHashFlipLo: 0,
    hasPHash: false,
    cldL: visualSim.decodeHexBytes(spatialVideoComp.cldL, 16),
    cldAb: visualSim.decodeHexBytes(spatialVideoComp.cldAb, 32),
    miniEhd: null,
    paletteVec: profB.paletteVec,
  };
  // Candidate with identical unrotated colors should lose badly against complementary query!
  const candSameLayout = {
    id: 3,
    mediaType: 'video',
    width: 1000,
    height: 1000,
    visualHash: null,
    dominantHue: profA.dominantHue,
    pHashHi: 0,
    pHashLo: 0,
    pHashFlipHi: 0,
    pHashFlipLo: 0,
    hasPHash: false,
    cldL: visualSim.decodeHexBytes(spatialA.cldL, 16),
    cldAb: visualSim.decodeHexBytes(spatialA.cldAb, 32),
    miniEhd: null,
    paletteVec: profA.paletteVec,
  };

  const scoreComp = visualSim.scoreVisualCandidate(compCtx, candCompVideo, 'palette', 0, 'complementary');
  const scoreUnrot = visualSim.scoreVisualCandidate(compCtx, candSameLayout, 'palette', 0, 'complementary');
  assert.ok(scoreComp && scoreComp.score > 0.58, `expected strong complementary match, got ${scoreComp?.score}`);
  assert.equal(scoreComp.reason, 'complementary');
  assert.ok(!scoreUnrot || scoreComp.score > scoreUnrot.score + 0.35);
});

test('Recipe multi-color matching enforces cand_j.weight >= 0.08 noise gate', () => {
  const crimson = oklabColor.srgbToOklab(220, 42, 48);
  const cobalt = oklabColor.srgbToOklab(36, 108, 224);

  const validBuf = new Float32Array(20);
  const validVec = oklabColor.encodePaletteVec([
    { ...crimson, weight: 0.75 },
    { ...cobalt, weight: 0.25 },
  ]);
  const validCount = oklabColor.decodePaletteVecInto(validVec, validBuf);
  const validDist = oklabColor.computeRecipePaletteDistance([crimson, cobalt], validBuf, validCount, 0.08);
  assert.ok(validDist < 0.03);

  const noisyBuf = new Float32Array(20);
  const noisyVec = oklabColor.encodePaletteVec([
    { ...crimson, weight: 0.97 },
    { ...cobalt, weight: 0.03 },
  ]);
  const noisyCount = oklabColor.decodePaletteVecInto(noisyVec, noisyBuf);
  const noisyDist = oklabColor.computeRecipePaletteDistance([crimson, cobalt], noisyBuf, noisyCount, 0.08);
  assert.ok(noisyDist > 0.25, `expected noisy 3% swatch to fail minWeight 0.08 gate, got dist=${noisyDist}`);
});

test('SQLite V82 repository supports serpentine chromaAsc, OKHSL tones, secondary palette recall, preserveImageIdsOrder pagination, and space isolation', async () => {
  const db = createV82SqliteWrapper();
  const personalDb = createV82SqliteWrapper();
  registerDatabaseSpace(db, 'normal');
  registerDatabaseSpace(personalDb, 'personal');

  try {
    // 1. Insert chromatic test items across buckets 0 (even) and 1 (odd) + secondary palette + deleted item
    const a1 = await imageRepository.create(db, {
      ipId: 1,
      originalFileUri: 'file:///1.png',
      originalFilename: 'bucket0_light.png',
      internalFilename: '1.png',
      width: 1000,
      height: 1000,
      mimeType: 'image/png',
      fileSize: 100,
      dominantHex: '#FFE0E0',
      dominantHue: 0,
      dominantL: 0.9,
      dominantS: 0.35,
      dominantOkHue: 6, // bucket 0 (even: light -> dark, value = 0 + 0.1 = 0.1)
      paletteVec: oklabColor.encodePaletteVec([
        { ...oklabColor.srgbToOklab(255, 224, 224), weight: 0.7 },
        { ...oklabColor.srgbToOklab(40, 120, 220), weight: 0.3 },
      ]),
      visualFeaturesVersion: 2,
      paletteSlots: [
        { slot: 0, hueBucket: 'red', l: 0.9, s: 0.35, weight: 0.7 },
        { slot: 1, hueBucket: 'blue', l: 0.55, s: 0.8, weight: 0.3 },
      ],
    });
    const a2 = await imageRepository.create(db, {
      ipId: 1,
      originalFileUri: 'file:///2.png',
      originalFilename: 'bucket0_dark.png',
      internalFilename: '2.png',
      width: 1000,
      height: 1000,
      mimeType: 'image/png',
      fileSize: 100,
      dominantHex: '#661111',
      dominantHue: 0,
      dominantL: 0.25,
      dominantS: 0.75,
      dominantOkHue: 8, // bucket 0 (even: value = 0 + 0.75 = 0.75)
      visualFeaturesVersion: 2,
      paletteSlots: [{ slot: 0, hueBucket: 'red', l: 0.25, s: 0.75, weight: 1 }],
    });
    const a3 = await imageRepository.create(db, {
      ipId: 1,
      originalFileUri: 'file:///3.png',
      originalFilename: 'bucket1_dark.png',
      internalFilename: '3.png',
      width: 1000,
      height: 1000,
      mimeType: 'image/png',
      fileSize: 100,
      dominantHex: '#7A3010',
      dominantHue: 20,
      dominantL: 0.3,
      dominantS: 0.7,
      dominantOkHue: 15, // bucket 1 (odd: dark -> light, value = 10 + 0.3 = 10.3)
      visualFeaturesVersion: 2,
      paletteSlots: [{ slot: 0, hueBucket: 'orange', l: 0.3, s: 0.7, weight: 1 }],
    });
    const a4 = await imageRepository.create(db, {
      ipId: 1,
      originalFileUri: 'file:///4.png',
      originalFilename: 'bucket1_light.png',
      internalFilename: '4.png',
      width: 1000,
      height: 1000,
      mimeType: 'image/png',
      fileSize: 100,
      dominantHex: '#FFD2B8',
      dominantHue: 24,
      dominantL: 0.85,
      dominantS: 0.65,
      dominantOkHue: 18, // bucket 1 (odd: value = 10 + 0.85 = 10.85)
      visualFeaturesVersion: 2,
      paletteSlots: [{ slot: 0, hueBucket: 'orange', l: 0.85, s: 0.65, weight: 1 }],
    });
    const aDeleted = await imageRepository.create(db, {
      ipId: 1,
      originalFileUri: 'file:///5.png',
      originalFilename: 'deleted.png',
      internalFilename: '5.png',
      width: 1000,
      height: 1000,
      mimeType: 'image/png',
      fileSize: 100,
      deletedAt: '2026-01-02T00:00:00.000Z',
    });

    // Verify Serpentine ordering: [a1(0.1), a2(0.75), a3(10.3), a4(10.85)] — no light->dark jump across bucket boundary!
    const chromaPage = await imageRepository.findFilteredCursorPage(db, {
      orderBy: 'chromaAsc',
      limit: 10,
    });
    assert.deepEqual(
      chromaPage.items.map((i) => i.id),
      [a1.id, a2.id, a3.id, a4.id],
    );

    // Secondary palette recall for 'blue' should recall a1 (whose primary is red, secondary is 0.30 blue!)
    const bluePrimaryOnly = await imageRepository.findFilteredCursorPage(db, {
      hueBucket: 'blue',
      includeSecondaryPalette: false,
      limit: 10,
    });
    assert.deepEqual(bluePrimaryOnly.items, []);
    const blueWithSecondary = await imageRepository.findFilteredCursorPage(db, {
      hueBucket: 'blue',
      includeSecondaryPalette: true,
      limit: 10,
    });
    assert.deepEqual(
      blueWithSecondary.items.map((i) => i.id),
      [a1.id],
    );

    // Tone filters (deep: L <= 0.38) -> a2 (0.25) & a3 (0.30)
    const deepPage = await imageRepository.findFilteredCursorPage(db, {
      toneFilter: 'deep',
      orderBy: 'chromaAsc',
      limit: 10,
    });
    assert.deepEqual(
      deepPage.items.map((i) => i.id),
      [a2.id, a3.id],
    );

    // preserveImageIdsOrder pagination with deleted ID in middle of page 1 must preserve exact rank order and accurate hasOlder!
    const orderedIds = [a4.id, aDeleted.id, a1.id, a2.id, a3.id];
    const page1 = await imageRepository.findFilteredCursorPage(db, {
      imageIds: orderedIds,
      preserveImageIdsOrder: true,
      limit: 3,
    });
    assert.deepEqual(
      page1.items.map((i) => i.id),
      [a4.id, a1.id],
      'page 1 drops deleted row cleanly while keeping rank order',
    );
    assert.equal(
      page1.hasOlder,
      true,
      'hasOlder must check nextOffset < orderedIds.length even when page 1 returned < limit live items',
    );
    const page2 = await imageRepository.findFilteredCursorPage(db, {
      imageIds: orderedIds,
      preserveImageIdsOrder: true,
      cursor: page1.olderCursor,
      limit: 3,
    });
    assert.deepEqual(
      page2.items.map((i) => i.id),
      [a2.id, a3.id],
    );
    assert.equal(page2.hasOlder, false);

    // Coverage check
    const cov = await imageRepository.getVisualFeatureCoverage(db);
    assert.equal(cov.totalCount, 4);
    assert.equal(cov.readyCount, 4);

    // Personal isolation: Personal space empty even when normal has indexed vectors
    const personalMatches = await imageRepository.findRecipeMatchedImageIds(
      personalDb,
      [oklabColor.srgbToOklab(40, 120, 220)],
      {},
      20,
    );
    assert.deepEqual(personalMatches, []);
  } finally {
    featureIndex.invalidateVisualFeatureIndex('normal');
    featureIndex.invalidateVisualFeatureIndex('personal');
    db.close();
    personalDb.close();
  }
});

test('Native Kotlin PixoryMediaModule and Expo template share exact sRGB, 64->32, 128 zero-point, 63-bit AC, and video black-frame locks', () => {
  for (const relPath of [
    'android/app/src/main/java/com/pixory/app/media/PixoryMediaModule.kt',
    'plugins/pixory-android-intents/templates/app/src/main/java/com/pixory/app/media/PixoryMediaModule.kt',
  ]) {
    const kotlinSrc = readProjectFile(relPath);
    assert.match(kotlinSrc, /inPreferredColorSpace\s*=\s*ColorSpace\.get\(ColorSpace\.Named\.SRGB\)/);
    assert.match(kotlinSrc, /computeImageVisualFeatures/);
    assert.match(kotlinSrc, /OPTION_CLOSEST_SYNC/);
    assert.match(kotlinSrc, /computeAverageLuma[\s\S]{0,600}0\.06|0\.06[\s\S]{0,600}25L/);
    assert.match(kotlinSrc, /0\.35/);
    assert.match(kotlinSrc, /128/);
    assert.match(kotlinSrc, /0 until 63/);
    assert.match(kotlinSrc, /k - 32/);
  }
});

test('Audit regression: scoreVisualCandidate parity with index scoring, allowedCandidateIds exclusion, stale-epoch upsert rejection, create() slot derivation, and ipRepository index invalidation', async () => {
  const sharedRegistry = loadTsModule('src/database/databaseSpaceRegistry.ts');
  const sharedEpoch = loadTsModule('src/services/dataEpochService.ts');
  const sharedFeatureIndex = loadTsModule('src/services/visualFeatureIndexService.ts', {
    'expo-sqlite': {},
    '../database/databaseSpaceRegistry': sharedRegistry,
    './dataEpochService': sharedEpoch,
  });
  const repoMocks = {
    'expo-sqlite': {},
    '../databaseSpaceRegistry': sharedRegistry,
    '../../services/dataEpochService': sharedEpoch,
    '../../services/visualFeatureIndexService': sharedFeatureIndex,
  };
  const { imageRepository: repoImg } = loadTsModule('src/database/repositories/imageRepository.ts', repoMocks);
  const { ipRepository: repoIp } = loadTsModule('src/database/repositories/ipRepository.ts', repoMocks);

  const db = createV82SqliteWrapper();
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS import_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, ipId INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  sharedRegistry.registerDatabaseSpace(db, 'normal');

  try {
    // 1. Auto-deriving paletteSlots on imageRepository.create() from paletteJson when paletteSlots omitted
    const redSwatchesJson = JSON.stringify([
      { hex: '#E63946', weight: 0.72 },
      { hex: '#1D3557', weight: 0.28 },
    ]);
    const aRed = await repoImg.create(db, {
      ipId: 1,
      originalFileUri: 'file:///red.png',
      originalFilename: 'red.png',
      internalFilename: 'red.png',
      width: 1000,
      height: 1000,
      mimeType: 'image/png',
      fileSize: 100,
      dominantHex: '#E63946',
      dominantHue: 355,
      dominantL: 0.58,
      dominantS: 0.85,
      dominantOkHue: 22,
      paletteVec: oklabColor.encodePaletteVec([
        { ...oklabColor.srgbToOklab(230, 57, 70), weight: 0.72 },
        { ...oklabColor.srgbToOklab(29, 53, 87), weight: 0.28 },
      ]),
      paletteJson: redSwatchesJson,
      visualPHash: '123456789abcdef0',
      visualPHashFlip: '0fedcba987654321',
      visualCldL: '80808080808080808080808080808080',
      visualCldAb:
        '8080808080808080808080808080808080808080808080808080808080808080',
      visualMiniEhd: '0123401234012340',
      visualFeaturesVersion: 2,
    });
    const slots = await db.getAllAsync(
      'SELECT slot, hueBucket FROM image_palettes WHERE imageAssetId = ? ORDER BY slot ASC',
      aRed.id,
    );
    assert.equal(slots.length, 2, 'create() must auto-populate image_palettes from paletteJson');
    assert.equal(slots[0].hueBucket, 'red');
    assert.equal(slots[1].hueBucket, 'blue');

    const aBlue = await repoImg.create(db, {
      ipId: 1,
      originalFileUri: 'file:///blue.png',
      originalFilename: 'blue.png',
      internalFilename: 'blue.png',
      width: 1000,
      height: 1000,
      mimeType: 'image/png',
      fileSize: 100,
      isFavorite: false,
      dominantHex: '#1D3557',
      dominantHue: 215,
      dominantL: 0.32,
      dominantS: 0.7,
      dominantOkHue: 255,
      paletteVec: oklabColor.encodePaletteVec([
        { ...oklabColor.srgbToOklab(29, 53, 87), weight: 0.75 },
        { ...oklabColor.srgbToOklab(230, 57, 70), weight: 0.25 },
      ]),
      visualPHash: '123456789abcdef0',
      visualPHashFlip: '0fedcba987654321',
      visualCldL: '80808080808080808080808080808080',
      visualCldAb:
        '8080808080808080808080808080808080808080808080808080808080808080',
      visualMiniEhd: '0123401234012340',
      visualFeaturesVersion: 2,
    });

    // 2. findVisuallySimilarMatches must return [] when filters match 0 candidates (no phantom [seed] fallback!)
    const emptyFavoriteMatches = await repoImg.findVisuallySimilarMatches(
      db,
      aRed,
      { favoritesOnly: true, similarityMode: 'balanced' },
      24,
    );
    assert.deepEqual(
      emptyFavoriteMatches,
      [],
      'findVisuallySimilarMatches must return [] when allowedCandidateIds is empty',
    );

    // 3. Direct scoreVisualCandidate parity (including tag weights) vs index rankSimilarVisualMatches
    await db.runAsync('INSERT INTO tags (id, name) VALUES (10, ?)', 'portrait');
    await db.runAsync('INSERT INTO image_tags (imageAssetId, tagId) VALUES (?, 10)', aRed.id);
    await db.runAsync('INSERT INTO image_tags (imageAssetId, tagId) VALUES (?, 10)', aBlue.id);

    const pHashSeedWords = visualSim.parseHex64ToWords(aRed.visualPHash);
    const pHashFlipSeedWords = visualSim.parseHex64ToWords(aRed.visualPHashFlip);
    const seedCtx = visualSim.buildSeedScoringContext(
      {
        id: aRed.id,
        mediaType: 'image',
        width: 1000,
        height: 1000,
        visualHash: null,
        dominantHue: aRed.dominantHue,
        pHashHi: pHashSeedWords[0],
        pHashLo: pHashSeedWords[1],
        pHashFlipHi: pHashFlipSeedWords[0],
        pHashFlipLo: pHashFlipSeedWords[1],
        hasPHash: true,
        cldL: visualSim.decodeHexBytes(aRed.visualCldL, 16),
        cldAb: visualSim.decodeHexBytes(aRed.visualCldAb, 32),
        miniEhd: visualSim.decodeMiniEhdNibbles(aRed.visualMiniEhd),
        paletteVec: aRed.paletteVec,
      },
      'balanced',
      'similar',
    );
    const directRes = visualSim.scoreVisualCandidate(
      seedCtx,
      {
        id: aBlue.id,
        mediaType: 'image',
        width: 1000,
        height: 1000,
        visualHash: null,
        dominantHue: aBlue.dominantHue,
        pHashHi: visualSim.parseHex64ToWords(aBlue.visualPHash)[0],
        pHashLo: visualSim.parseHex64ToWords(aBlue.visualPHash)[1],
        pHashFlipHi: visualSim.parseHex64ToWords(aBlue.visualPHashFlip)[0],
        pHashFlipLo: visualSim.parseHex64ToWords(aBlue.visualPHashFlip)[1],
        hasPHash: true,
        cldL: visualSim.decodeHexBytes(aBlue.visualCldL, 16),
        cldAb: visualSim.decodeHexBytes(aBlue.visualCldAb, 32),
        miniEhd: visualSim.decodeMiniEhdNibbles(aBlue.visualMiniEhd),
        paletteVec: aBlue.paletteVec,
      },
      'balanced',
      1, // full tag overlap
      'similar',
    );
    const indexedMatches = await sharedFeatureIndex.rankSimilarVisualMatches(db, aRed, null, {
      mode: 'balanced',
      limit: 10,
    });
    const indexedBlue = indexedMatches.find((m) => m.id === aBlue.id);
    assert.ok(directRes && indexedBlue, 'both direct and indexed scorers must match neighbor');
    assert.ok(
      Math.abs(directRes.score - indexedBlue.score) < 1e-6,
      `score parity mismatch: direct=${directRes.score}, index=${indexedBlue.score}`,
    );

    // 4. Stale-epoch upsertVisualFeatureRecords rejects & invalidates stale RAM index instead of corrupting it
    const activeEpochBeforeBump = sharedFeatureIndex.getVisualFeatureIndexStats('normal');
    assert.ok(activeEpochBeforeBump, 'RAM index should be populated after rankSimilarVisualMatches');
    sharedEpoch.bumpDataEpoch('media', 'normal');
    sharedFeatureIndex.upsertVisualFeatureRecords('normal', [
      { id: 9999, dominantHue: 10, paletteVec: null },
    ]);
    assert.equal(
      sharedFeatureIndex.getVisualFeatureIndexStats('normal'),
      null,
      'stale-epoch upsertVisualFeatureRecords must invalidate stale RAM index',
    );

    // 5. ipRepository softDeleteById / restoreById purge RAM index on IP deletion/restoration
    await sharedFeatureIndex.rankSimilarVisualMatches(db, aRed, null, { mode: 'balanced', limit: 10 });
    assert.ok(sharedFeatureIndex.getVisualFeatureIndexStats('normal'), 'index active before softDeleteById');
    await repoIp.softDeleteById(db, 1);
    assert.equal(
      sharedFeatureIndex.getVisualFeatureIndexStats('normal'),
      null,
      'ipRepository.softDeleteById must invalidate RAM visual index',
    );
    await repoIp.restoreById(db, 1);
    await sharedFeatureIndex.rankSimilarVisualMatches(db, aRed, null, { mode: 'balanced', limit: 10 });
    assert.ok(sharedFeatureIndex.getVisualFeatureIndexStats('normal'));
    await repoIp.deletePermanentlyById(db, 1);
    assert.equal(
      sharedFeatureIndex.getVisualFeatureIndexStats('normal'),
      null,
      'ipRepository.deletePermanentlyById must invalidate RAM visual index',
    );
  } finally {
    sharedFeatureIndex.invalidateVisualFeatureIndex('normal');
    db.close();
  }
});

test('Audit regression: resolveHueBucketFromHex uses OKLab consistently, getImagePaletteDetailed reports read errors cleanly, and visual empty guidance prioritizes narrowest relaxation', async () => {
  const paletteService = loadTsModule('src/services/imagePaletteService.ts', {
    'expo-sqlite': {},
    'expo-file-system/legacy': {
      readAsStringAsync: async () => {
        throw new Error('ENOENT missing asset');
      },
    },
    'expo-image-manipulator': {
      SaveFormat: { PNG: 'png' },
      manipulateAsync: async () => {
        throw new Error('decode failed');
      },
    },
  });
  // Neon cyan/teal that HSV vs OKLab bucket boundary checks cleanly
  assert.equal(paletteService.resolveHueBucketFromHex('#FF3B30'), 'red');
  assert.equal(paletteService.resolveHueBucketFromHex('#808080'), 'monochrome');

  const outcome = await paletteService.getImagePaletteDetailed({
    imageId: 404,
    uri: 'file:///does-not-exist.jpg',
    space: 'normal',
  });
  assert.equal(outcome.status, 'error', 'failed decode must return status: error rather than silent empty');
  assert.deepEqual(outcome.swatches, []);

  // Visual empty guidance priority & 0-neighbor notice helper
  const visualFilterHooks = loadTsModule('src/hooks/useGalleryVisualFilters.ts', {
    react: {
      useCallback: (fn) => fn,
      useEffect: () => {},
      useMemo: (fn) => fn(),
      useRef: (v) => ({ current: v }),
      useState: (v) => [v, () => {}],
    },
    '../services/colorExtractionService': {
      ensureAssetDominantColorDetailed: async (_s, a) => ({ asset: a, failed: false }),
      getVisualFeatureCoverage: async () => ({ totalCount: 0, readyCount: 0 }),
      subscribeVisualFeatureCoverage: () => () => {},
    },
    '../services/imagePaletteService': {
      parseHexRgb: () => null,
    },
    'expo-sqlite': {},
  });

  let called = '';
  const recipeGuidance = visualFilterHooks.resolveVisualEmptyGuidance({
    hasRecipeQuery: true,
    similarSeedImage: { id: 1 },
    similarityMode: 'composition',
    hueBucket: 'blue',
    toneFilter: 'deep',
    onClearRecipe: () => {
      called = 'recipe';
    },
    onSwitchBalancedMode: () => {
      called = 'balanced';
    },
    fallbackTitle: 'empty',
    fallbackDescription: 'desc',
    fallbackActionLabel: 'reset',
    onFallbackAction: () => {},
  });
  assert.equal(recipeGuidance.actionLabel, '清除配方');
  recipeGuidance.onAction();
  assert.equal(called, 'recipe');

  const singleSeedNotice = visualFilterHooks.resolveSingleSeedNotice({
    similarSeedImage: { id: 7 },
    isLoading: false,
    items: [{ id: 7 }],
    similarityMode: 'lighting',
    onSwitchBalancedMode: () => {
      called = 'switchBalanced';
    },
    onClearSimilarSeed: () => {
      called = 'clearSeed';
    },
  });
  assert.ok(singleSeedNotice && singleSeedNotice.actionLabel === '切回综合');
  singleSeedNotice.onAction();
  assert.equal(called, 'switchBalanced');
});

test('Palette similarity blocks white/gray UI screenshots from matching low-saturation pastel illustrations while preserving true matches, white-bg character art, and B&W-to-B&W recall', async () => {
  const buildFromRgba64 = (id, rgba64) => {
    const profile = oklabColor.extractOklabColorProfileFromRgba(rgba64, 64, 64);
    const rgba32 = visualSim.poolRgba64To32(rgba64);
    const spatial = visualSim.extractSpatialDescriptorsFromRgba32(rgba32, true);
    const pWords = visualSim.parseHex64ToWords(spatial.pHash);
    const pfWords = visualSim.parseHex64ToWords(spatial.pHashFlip);
    return {
      id,
      mediaType: 'image',
      width: 1672,
      height: 941,
      visualHash: null,
      dominantHex: profile.dominantHex,
      dominantHue: profile.dominantHue,
      dominantL: profile.dominantL,
      dominantS: profile.dominantS,
      dominantOkHue: profile.dominantOkHue,
      visualPHash: spatial.pHash,
      visualPHashFlip: spatial.pHashFlip,
      visualCldL: spatial.cldL,
      visualCldAb: spatial.cldAb,
      visualMiniEhd: spatial.miniEhd,
      paletteVec: profile.paletteVec,
      paletteJson: JSON.stringify(profile.palette),
      pHashHi: pWords[0],
      pHashLo: pWords[1],
      pHashFlipHi: pfWords[0],
      pHashFlipLo: pfWords[1],
      hasPHash: true,
      cldL: visualSim.decodeHexBytes(spatial.cldL, 16),
      cldAb: visualSim.decodeHexBytes(spatial.cldAb, 32),
      miniEhd: visualSim.decodeMiniEhdNibbles(spatial.miniEhd),
    };
  };

  // Seed modeled directly after the sunlit pastel watercolor greenhouse illustration:
  // #DDCDB3 (38%), #C8AD86 (23%), #F5EDDC (22%), #869494 (12%), #63757F (6%)
  const pastelSeed = buildFromRgba64(
    101,
    makeRgba64((x, y) => {
      if (y < 14) return [0xf5, 0xed, 0xdc, 255];
      if (x >= 34 && x < 48 && y >= 28 && y < 56) {
        return y < 44 ? [0x86, 0x94, 0x94, 255] : [0x63, 0x75, 0x7f, 255];
      }
      if (x >= 32 && x < 48 && y >= 14 && y < 28) return [0xc8, 0xad, 0x86, 255];
      return (x + y) % 3 === 0 ? [0xc8, 0xad, 0x86, 255] : [0xdd, 0xcd, 0xb3, 255];
    }),
  );

  // True match: warm orange-hair + slate-blue jacket anime illustration
  const warmAnimeMatch = buildFromRgba64(
    102,
    makeRgba64((x, y) => {
      if (y < 12) return [0xf6, 0xeb, 0xd4, 255];
      if (x >= 26 && x < 44 && y >= 30 && y < 58) return [0x55, 0x6d, 0x7d, 255];
      if (x >= 24 && x < 44 && y >= 12 && y < 30) return [0xd9, 0x93, 0x4e, 255];
      return [0xe2, 0xc5, 0x9e, 255];
    }),
  );

  // White-background character art (白底立绘): 50% pure white border + warm character center
  const whiteBgCharacterArt = buildFromRgba64(
    103,
    makeRgba64((x, y) => {
      if (x < 14 || x >= 50 || y < 10 || y >= 56) return [255, 255, 255, 255];
      if (y >= 36) return [0x5d, 0x75, 0x84, 255];
      if (y < 24) return [0xd9, 0x8c, 0x4a, 255];
      return [0xe2, 0xb4, 0x82, 255];
    }),
  );

  // False-positive decoy 1: pure white/gray PIN-pad app UI screenshot
  const whitePinUiShot = buildFromRgba64(
    104,
    makeRgba64((x, y) => {
      if (y >= 6 && y <= 9 && x >= 10 && x <= 32) return [60, 62, 68, 255];
      if ((x === 20 || x === 32 || x === 44) && (y === 24 || y === 34 || y === 44)) {
        return [140, 144, 150, 255];
      }
      if (y >= 54 && y <= 58 && x >= 12 && x <= 52) return [236, 238, 242, 255];
      return [252, 252, 253, 255];
    }),
  );

  // False-positive decoy 2: white settings list UI screenshot with a small 5% colored pill button
  const whiteSettingsUiWithAccent = buildFromRgba64(
    105,
    makeRgba64((x, y) => {
      if (y >= 56 && y <= 60 && x >= 12 && x <= 52) return [32, 34, 38, 255];
      if (y >= 14 && y <= 46 && y % 8 === 0 && x >= 8 && x <= 56) return [230, 232, 236, 255];
      if (y >= 16 && y <= 20 && x >= 44 && x <= 54) return [59, 130, 246, 255]; // tiny blue pill
      return [250, 250, 251, 255];
    }),
  );

  // False-positive decoy 3: off-white warm-tinted paper/settings UI screenshot
  const offWhiteUiShot = buildFromRgba64(
    106,
    makeRgba64((x, y) => {
      if (y >= 12 && y <= 50 && y % 10 === 0 && x >= 8 && x <= 56) return [216, 212, 204, 255];
      if (y >= 6 && y <= 8 && x >= 8 && x <= 28) return [72, 70, 68, 255];
      return [250, 249, 246, 255];
    }),
  );

  // False-positive decoy 4: white UI screenshot with a larger 12% blue top header bar
  const whiteUiWithBlueHeader = buildFromRgba64(
    107,
    makeRgba64((x, y) => {
      if (y < 8) return [59, 130, 246, 255];
      if (y >= 16 && y <= 50 && y % 10 === 0 && x >= 8 && x <= 56) return [228, 232, 238, 255];
      return [253, 253, 254, 255];
    }),
  );

  // True B&W manga page 1 & 2 (achromatic-to-achromatic recall must remain intact in similar mode)
  const bwMangaA = buildFromRgba64(
    108,
    makeRgba64((x, y) => {
      if (x < 28 && y < 40) return [34, 34, 34, 255];
      if ((x + y) % 5 === 0) return [128, 128, 128, 255];
      return [242, 242, 242, 255];
    }),
  );
  const bwMangaB = buildFromRgba64(
    109,
    makeRgba64((x, y) => {
      if (x >= 34 && y < 42) return [40, 40, 40, 255];
      if ((x + y) % 4 === 0) return [136, 136, 136, 255];
      return [240, 240, 240, 255];
    }),
  );

  const seedSimCtx = visualSim.buildSeedScoringContext(pastelSeed, 'palette', 'similar');
  const seedCompCtx = visualSim.buildSeedScoringContext(pastelSeed, 'palette', 'complementary');
  assert.equal(seedSimCtx.isAchromatic, false, 'pastel warm illustration must stay chromatic');

  const warmScore = visualSim.scoreVisualCandidate(seedSimCtx, warmAnimeMatch, 'palette', 0, 'similar');
  const whiteBgCharScore = visualSim.scoreVisualCandidate(seedSimCtx, whiteBgCharacterArt, 'palette', 0, 'similar');
  assert.ok(warmScore && warmScore.score > 0.55, `expected strong warm anime match, got ${warmScore?.score}`);
  assert.ok(
    whiteBgCharScore && whiteBgCharScore.score > 0.50,
    `expected white-bg character art to match strongly, got ${whiteBgCharScore?.score}`,
  );

  for (const [label, decoy] of [
    ['whitePinUiShot', whitePinUiShot],
    ['whiteSettingsUiWithAccent', whiteSettingsUiWithAccent],
    ['offWhiteUiShot', offWhiteUiShot],
    ['whiteUiWithBlueHeader', whiteUiWithBlueHeader],
  ]) {
    const simRes = visualSim.scoreVisualCandidate(seedSimCtx, decoy, 'palette', 0, 'similar');
    assert.equal(simRes, null, `${label} must be rejected in palette/similar, got ${JSON.stringify(simRes)}`);
    const compRes = visualSim.scoreVisualCandidate(seedCompCtx, decoy, 'palette', 0, 'complementary');
    assert.equal(compRes, null, `${label} must be rejected in palette/complementary, got ${JSON.stringify(compRes)}`);
  }

  // B&W manga matches B&W manga in similar mode, but never matches colorful art or complementary +180°
  const bwSimCtx = visualSim.buildSeedScoringContext(bwMangaA, 'palette', 'similar');
  const bwCompCtx = visualSim.buildSeedScoringContext(bwMangaA, 'palette', 'complementary');
  assert.equal(bwSimCtx.isAchromatic, true);
  const bwPairScore = visualSim.scoreVisualCandidate(bwSimCtx, bwMangaB, 'palette', 0, 'similar');
  assert.ok(bwPairScore && bwPairScore.score > 0.65, `expected B&W-to-B&W match, got ${bwPairScore?.score}`);
  assert.equal(visualSim.scoreVisualCandidate(bwSimCtx, pastelSeed, 'palette', 0, 'similar'), null);
  assert.equal(visualSim.scoreVisualCandidate(bwCompCtx, bwMangaB, 'palette', 0, 'complementary'), null);

  // Full SQLite + TypedArray index parity check (including legacy seed without paletteVec vs V82 UI screenshot)
  const db = createV82SqliteWrapper();
  try {
    const allItems = [
      pastelSeed,
      warmAnimeMatch,
      whiteBgCharacterArt,
      whitePinUiShot,
      whiteSettingsUiWithAccent,
      offWhiteUiShot,
      whiteUiWithBlueHeader,
      bwMangaA,
      bwMangaB,
    ];
    const dbByLocalId = new Map();
    for (const item of allItems) {
      const created = await imageRepository.create(db, {
        ipId: 1,
        originalFileUri: `file:///item_${item.id}.png`,
        originalFilename: `item_${item.id}.png`,
        internalFilename: `item_${item.id}.png`,
        width: item.width,
        height: item.height,
        mimeType: 'image/png',
        fileSize: 1024,
        dominantHex: item.dominantHex,
        dominantHue: item.dominantHue,
        dominantL: item.dominantL,
        dominantS: item.dominantS,
        dominantOkHue: item.dominantOkHue,
        paletteVec: item.paletteVec,
        paletteJson: item.paletteJson,
        visualPHash: item.visualPHash,
        visualPHashFlip: item.visualPHashFlip,
        visualCldL: item.visualCldL,
        visualCldAb: item.visualCldAb,
        visualMiniEhd: item.visualMiniEhd,
        visualFeaturesVersion: 2,
      });
      dbByLocalId.set(item.id, created);
    }

    const seedRow = dbByLocalId.get(pastelSeed.id);
    const indexedSim = await featureIndex.rankSimilarVisualMatches(db, seedRow, null, {
      mode: 'palette',
      paletteToneVariant: 'similar',
      limit: 20,
    });
    const matchedIds = new Set(indexedSim.map((m) => m.id));
    assert.ok(matchedIds.has(dbByLocalId.get(warmAnimeMatch.id).id), 'indexed scan must match warm anime');
    assert.ok(
      matchedIds.has(dbByLocalId.get(whiteBgCharacterArt.id).id),
      'indexed scan must preserve white-bg character art',
    );
    for (const decoyId of [104, 105, 106, 107, 108, 109]) {
      assert.equal(
        matchedIds.has(dbByLocalId.get(decoyId).id),
        false,
        `indexed palette scan must exclude decoy/B&W item ${decoyId}`,
      );
    }

    // Legacy seed (no paletteVec, chromatic dominantHue) must also match index & direct behavior
    const legacySeed = {
      ...seedRow,
      id: 999001,
      paletteVec: null,
      visualCldAb: null,
      visualCldL: null,
    };
    const legacyIndexed = await featureIndex.rankSimilarVisualMatches(db, legacySeed, null, {
      mode: 'palette',
      paletteToneVariant: 'similar',
      limit: 20,
    });
    const legacyIds = new Set(legacyIndexed.map((m) => m.id));
    assert.equal(
      legacyIds.has(dbByLocalId.get(whitePinUiShot.id).id),
      false,
      'legacy chromatic seed must still exclude white UI screenshot via V82 candidate achromatic gate',
    );
  } finally {
    db.close();
  }
});

test('Plan A high-recall upgrades: exposure-shifted & area-flipped & mirrored palettes, global edge crop tolerance, soft-floor backfill, and Scheme B semantic slot', async () => {
  const buildFromRgba64 = (id, rgba64, width = 1200, height = 900) => {
    const profile = oklabColor.extractOklabColorProfileFromRgba(rgba64, 64, 64);
    const rgba32 = visualSim.poolRgba64To32(rgba64);
    const spatial = visualSim.extractSpatialDescriptorsFromRgba32(rgba32, true);
    const pWords = visualSim.parseHex64ToWords(spatial.pHash);
    const pfWords = visualSim.parseHex64ToWords(spatial.pHashFlip);
    return {
      id,
      mediaType: 'image',
      width,
      height,
      visualHash: null,
      dominantHex: profile.dominantHex,
      dominantHue: profile.dominantHue,
      dominantL: profile.dominantL,
      dominantS: profile.dominantS,
      dominantOkHue: profile.dominantOkHue,
      visualPHash: spatial.pHash,
      visualPHashFlip: spatial.pHashFlip,
      visualCldL: spatial.cldL,
      visualCldAb: spatial.cldAb,
      visualMiniEhd: spatial.miniEhd,
      paletteVec: profile.paletteVec,
      paletteJson: JSON.stringify(profile.palette),
      pHashHi: pWords[0],
      pHashLo: pWords[1],
      pHashFlipHi: pfWords[0],
      pHashFlipLo: pfWords[1],
      hasPHash: true,
      cldL: visualSim.decodeHexBytes(spatial.cldL, 16),
      cldAb: visualSim.decodeHexBytes(spatial.cldAb, 32),
      miniEhd: visualSim.decodeMiniEhdNibbles(spatial.miniEhd),
    };
  };

  // 1. Exposure shift (sunlit warm beige + slate blue vs shaded indoor warm amber + deep slate)
  const sunlitScene = buildFromRgba64(
    201,
    makeRgba64((x, y) => {
      if (x >= 38 && y >= 22) return [0x6e, 0x82, 0x90, 255]; // right-side character slate blue
      if (x >= 38 && y < 22) return [0xe4, 0xaa, 0x62, 255]; // warm orange hair
      return [0xe8, 0xd8, 0xbe, 255]; // bright sunlit beige bg (~60%)
    }),
  );
  const shadedScene = buildFromRgba64(
    202,
    makeRgba64((x, y) => {
      // Character on LEFT (mirrored!) AND darker indoor lighting (L shifted ~0.22 lower)
      if (x < 26 && y >= 22) return [0x3b, 0x4c, 0x58, 255];
      if (x < 26 && y < 22) return [0xa8, 0x72, 0x34, 255];
      return [0x9e, 0x8c, 0x72, 255];
    }),
  );
  // 2. Area ratio swap: close-up portrait (character 72%, beige bg 28%) vs wide shot (bg 60%, char 40%)
  const closeupAreaSwap = buildFromRgba64(
    203,
    makeRgba64((x, y) => {
      if (x >= 8 && x < 56 && y >= 24) return [0x65, 0x7a, 0x89, 255];
      if (x >= 10 && x < 54 && y >= 4 && y < 24) return [0xde, 0x9e, 0x54, 255];
      return [0xe6, 0xd5, 0xba, 255];
    }),
  );

  const sunlitPaletteCtx = visualSim.buildSeedScoringContext(sunlitScene, 'palette', 'similar');
  const shadedRes = visualSim.scoreVisualCandidate(sunlitPaletteCtx, shadedScene, 'palette', 0, 'similar');
  const closeupRes = visualSim.scoreVisualCandidate(sunlitPaletteCtx, closeupAreaSwap, 'palette', 0, 'similar');
  assert.ok(
    shadedRes && shadedRes.score >= 0.42,
    `exposure-shifted mirrored same-palette scene should pass primary palette threshold, got ${shadedRes?.score}`,
  );
  assert.equal(shadedRes.flipped, true, 'palette mode should leverage horizontal mirror flip');
  assert.ok(
    closeupRes && closeupRes.score >= 0.48,
    `close-up area-swapped same-palette artwork should match strongly via symmetrical coverage, got ${closeupRes?.score}`,
  );

  // 3. Global edge orientation histogram tolerates spatial shift/crop in composition mode
  const shiftedDiagA = buildFromRgba64(
    204,
    makeRgba64((x, y) => (Math.abs(x - y) < 8 ? [240, 210, 120, 255] : [30, 44, 68, 255])),
  );
  const shiftedDiagB = buildFromRgba64(
    205,
    makeRgba64((x, y) => (Math.abs(x - y - 12) < 10 ? [232, 200, 114, 255] : [36, 48, 72, 255])),
  );
  const globalEdgeSim = visualSim.computeGlobalEdgeHistogramSimilarityAt(
    shiftedDiagA.miniEhd,
    shiftedDiagB.miniEhd,
    0,
    false,
  );
  assert.ok(globalEdgeSim >= 0.65, `expected strong global edge histogram match on shifted diagonal, got ${globalEdgeSim}`);

  // 4. Scheme B extensible semantic vector slot (different background colors, same character embedding)
  const coolNightSameChar = buildFromRgba64(
    206,
    makeRgba64((x, y) => (x < 32 ? [24, 54, 118, 255] : [48, 126, 178, 255])),
  );
  const unrelatedWarm = buildFromRgba64(
    207,
    makeRgba64((x, y) => (y < 32 ? [210, 62, 54, 255] : [64, 168, 92, 255])),
  );
  const charEmb = new Float32Array([0.8, 0.5, 0.2, 0.1, 0.2, 0.05, 0.0, 0.1]);
  const otherEmb = new Float32Array([-0.2, 0.1, -0.7, 0.6, -0.3, 0.2, 0.1, 0.0]);

  const db = createV82SqliteWrapper();
  let unregisterSemantic = () => {};
  try {
    const idMap = new Map();
    for (const item of [sunlitScene, shadedScene, closeupAreaSwap, coolNightSameChar, unrelatedWarm]) {
      const row = await imageRepository.create(db, {
        ipId: 1,
        originalFileUri: `file:///p_${item.id}.png`,
        originalFilename: `p_${item.id}.png`,
        internalFilename: `p_${item.id}.png`,
        width: item.width,
        height: item.height,
        mimeType: 'image/png',
        fileSize: 1024,
        dominantHex: item.dominantHex,
        dominantHue: item.dominantHue,
        dominantL: item.dominantL,
        dominantS: item.dominantS,
        dominantOkHue: item.dominantOkHue,
        paletteVec: item.paletteVec,
        paletteJson: item.paletteJson,
        visualPHash: item.visualPHash,
        visualPHashFlip: item.visualPHashFlip,
        visualCldL: item.visualCldL,
        visualCldAb: item.visualCldAb,
        visualMiniEhd: item.visualMiniEhd,
        visualFeaturesVersion: 2,
      });
      idMap.set(item.id, row);
    }

    const seedRow = idMap.get(sunlitScene.id);
    const coolCharRow = idMap.get(coolNightSameChar.id);
    const unrelatedRow = idMap.get(unrelatedWarm.id);

    // Without semantic provider: cool-night version has completely different palette/lighting
    const beforeSem = await featureIndex.rankSimilarVisualMatches(db, seedRow, null, {
      mode: 'balanced',
      limit: 10,
    });
    const beforeCoolScore = beforeSem.find((m) => m.id === coolCharRow.id)?.score ?? 0;

    // Register Scheme B semantic embedding provider -> zero kernel rewrite, auto-activates!
    unregisterSemantic = featureIndex.registerVisualSemanticProvider({
      dimension: 8,
      async loadEmbeddingsForSpace() {
        return new Map([
          [seedRow.id, charEmb],
          [coolCharRow.id, charEmb],
          [unrelatedRow.id, otherEmb],
        ]);
      },
    });

    const afterSem = await featureIndex.rankSimilarVisualMatches(db, seedRow, null, {
      mode: 'balanced',
      limit: 10,
    });
    const afterCool = afterSem.find((m) => m.id === coolCharRow.id);
    const afterUnrelated = afterSem.find((m) => m.id === unrelatedRow.id);
    assert.ok(
      afterCool && afterCool.score > beforeCoolScore + 0.15,
      `semantic slot must boost same-character cross-background match (before=${beforeCoolScore}, after=${afterCool?.score})`,
    );
    assert.equal(afterCool.reason, 'semantic');
    assert.ok(!afterUnrelated || afterCool.score > afterUnrelated.score + 0.20);
  } finally {
    unregisterSemantic();
    db.close();
  }
});

test('colorExtractionService continuously schedules follow-up idle waves until exhausted and halts cleanly on pause/unsubscribe', async () => {
  const remaining = [1, 2, 3, 4, 5].map((id) => ({
    id,
    mediaType: 'image',
    thumbnailFileUri: `file:///img_${id}.jpg`,
    coverThumbnailFileUri: null,
    originalFileUri: `file:///orig_${id}.jpg`,
  }));
  let persistedIds = [];

  const service = loadTsModule('src/services/colorExtractionService.ts', {
    '../database': {
      imageRepository: {
        findAssetsMissingDominantColor: async (_db, limit) => remaining.slice(0, limit),
        updateVisualFeaturesBatch: async (_db, entries) => {
          for (const entry of entries) {
            persistedIds.push(entry.id);
            const idx = remaining.findIndex((item) => item.id === entry.id);
            if (idx >= 0) remaining.splice(idx, 1);
          }
          return entries.length;
        },
        getVisualFeatureCoverage: async () => ({
          totalCount: 5,
          readyCount: persistedIds.length,
        }),
      },
      isDatabaseSpaceActive: () => true,
      runWithDatabaseSpace: async (_space, fn) => fn({}),
    },
    '../native/pixoryMediaModule': {
      hasDominantColorSupport: () => true,
      hasNativeDominantColorSupport: () => true,
      hasNativeVisualFeaturesSupport: () => true,
      computeImageDominantColor: async () => ({ hex: '#D98245', hue: 30 }),
      computeImageVisualFeatures: async () => ({
        status: 'ok',
        features: {
          dominantHex: '#D98245',
          dominantHue: 30,
          dominantL: 0.68,
          dominantS: 0.65,
          dominantOkHue: 55,
          paletteVec: 'AD8899FF00000000000000000000000000000000',
          palette: [{ hueBucket: 'orange', l: 0.68, s: 0.65, weight: 1 }],
          paletteJson: '[]',
          pHash: '123456789abcdef0',
          pHashFlip: '0fedcba987654321',
          cldL: '80808080808080808080808080808080',
          cldAb: '8080808080808080808080808080808080808080808080808080808080808080',
          miniEhd: '0123401234012340',
        },
      }),
    },
    './visualFeatureIndexService': {
      invalidateVisualFeatureIndex: () => {},
    },
    '../utils/scrollState': {
      globalScrollState: { isScrolling: false, lastScrollEndedAt: 0 },
    },
    './dataEpochService': {
      getDataEpoch: () => 0,
    },
  });

  // Schedule priority subscriber with batchSize=2, maxBatches=1 -> requires 3 consecutive waves to drain 5 items!
  const unsub = service.scheduleIdleColorBackfill('normal', {
    priority: true,
    delayMs: 10,
    batchSize: 2,
    maxBatches: 1,
  });

  try {
    const deadline = Date.now() + 4000;
    while (!service.isColorBackfillExhausted('normal') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    assert.equal(service.isColorBackfillExhausted('normal'), true, 'idle scheduler must continue waves until exhausted');
    assert.deepEqual(persistedIds, [1, 2, 3, 4, 5]);
  } finally {
    unsub();
    service.pauseColorExtractionForBackground('normal');
  }
});
