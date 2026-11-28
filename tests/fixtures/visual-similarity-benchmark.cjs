/**
 * Offline synthetic evaluation benchmark for V82 OKLab / EMD / 63-bit AC pHash / CLD / Mini-EHD
 * visual similarity & multi-color recipe retrieval, plus 10,000-item latency stress test.
 * Run with: node tests/fixtures/visual-similarity-benchmark.cjs
 */
const { loadTsModule } = require('../helpers/loadTsModule.cjs');

const {
  decodePaletteVecInto,
  extractOklabColorProfileFromRgba,
  computeRecipePaletteDistance,
  srgbToOklab,
} = loadTsModule('src/utils/oklabColor.ts');
const {
  buildSeedScoringContext,
  computePaletteEmdFromBuffers,
  decodeHexBytes,
  decodeMiniEhdNibbles,
  extractSpatialDescriptorsFromRgba32,
  parseHex64ToWords,
  poolRgba64To32,
  scoreVisualCandidate,
} = loadTsModule('src/utils/visualSimilarity.ts');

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

function buildFeatureItem(id, rgba64, includeStructural = true) {
  const profile = extractOklabColorProfileFromRgba(rgba64, 64, 64);
  const rgba32 = poolRgba64To32(rgba64);
  const spatial = extractSpatialDescriptorsFromRgba32(rgba32, includeStructural);
  const pWords = parseHex64ToWords(spatial.pHash);
  const pfWords = parseHex64ToWords(spatial.pHashFlip);
  return {
    id,
    mediaType: includeStructural ? 'image' : 'video',
    width: 1000,
    height: 1200,
    visualHash: null,
    dominantHue: profile.dominantHue,
    dominantL: profile.dominantL,
    dominantS: profile.dominantS,
    dominantOkHue: profile.dominantOkHue,
    visualPHash: spatial.pHash || null,
    visualPHashFlip: spatial.pHashFlip || null,
    visualCldL: spatial.cldL || null,
    visualCldAb: spatial.cldAb || null,
    visualMiniEhd: spatial.miniEhd || null,
    paletteVec: profile.paletteVec,
    paletteJson: JSON.stringify(profile.palette),
    pHashHi: pWords ? pWords[0] : 0,
    pHashLo: pWords ? pWords[1] : 0,
    pHashFlipHi: pfWords ? pfWords[0] : 0,
    pHashFlipLo: pfWords ? pfWords[1] : 0,
    hasPHash: pWords !== null,
    cldL: decodeHexBytes(spatial.cldL, 16),
    cldAb: decodeHexBytes(spatial.cldAb, 32),
    miniEhd: decodeMiniEhdNibbles(spatial.miniEhd),
  };
}

function buildDataset() {
  const items = [];
  const labels = new Map();
  let nextId = 1;

  // Family A (0..9): Warm crimson diagonal character on clean cream studio backdrop (+ variants + mirrors)
  for (let i = 0; i < 10; i += 1) {
    const mirror = i >= 6;
    const shift = (i % 5) - 2;
    const rgba = makeRgba64((x, y) => {
      const lx = mirror ? 63 - x : x;
      if (lx < 4 || lx >= 60 || y < 4 || y >= 60) return [248, 245, 240];
      if (lx - y > -6 + shift && lx - y < 14 + shift) {
        return y < 32 ? [212 - i * 3, 48 + i * 2, 54] : [40, 82 + i * 3, 182];
      }
      return [240 - Math.floor(y * 0.4), 228, 210];
    });
    const id = nextId++;
    items.push(buildFeatureItem(id, rgba, true));
    labels.set(id, 'diag_crimson');
  }

  // Family B (10..19): 72/28 asymmetric Cool-Cyan vs Warm-Amber complementary split
  for (let i = 0; i < 10; i += 1) {
    const inverted = i >= 5;
    const rgba = makeRgba64((x, y) => {
      const majorColor = inverted ? [232, 134, 46] : [40, 152, 224];
      const minorColor = inverted ? [40, 152, 224] : [232, 134, 46];
      const shade = Math.round(((x + y) / 128) * 14);
      const base = x < 46 ? majorColor : minorColor;
      return [
        Math.max(0, Math.min(255, base[0] - shade)),
        Math.max(0, Math.min(255, base[1] - shade)),
        Math.max(0, Math.min(255, base[2] + (x < 46 ? 0 : shade / 2))),
      ];
    });
    const id = nextId++;
    items.push(buildFeatureItem(id, rgba, true));
    labels.set(id, inverted ? 'split_warm_cool' : 'split_cool_warm');
  }

  // Family C (20..29): Dramatic noir chiaroscuro lighting (strong dark upper/left, bright rim right spotlight)
  for (let i = 0; i < 10; i += 1) {
    const warmTint = i >= 5;
    const rgba = makeRgba64((x, y) => {
      const dx = x - 44;
      const dy = y - 24;
      const inLight = dx * dx + dy * dy < 16 * 16;
      if (inLight) {
        return warmTint ? [246, 224, 178] : [206, 232, 250];
      }
      return warmTint ? [32, 22, 18] : [18, 24, 34];
    });
    const id = nextId++;
    items.push(buildFeatureItem(id, rgba, true));
    labels.set(id, 'noir_rim');
  }

  // Family D (30..39): Macaron pink + emerald recipe duet vs noisy distractors (3% noise)
  for (let i = 0; i < 10; i += 1) {
    const isTrueDuet = i < 6;
    const rgba = makeRgba64((x, y) => {
      if (isTrueDuet) {
        if (x < 38) return [245, 168, 206];
        return [52, 178, 128];
      }
      // 97% Slate blue + 3% tiny emerald corner dot -> MUST be rejected by 0.08 noise gate
      if (x < 3 && y < 3) return [52, 178, 128];
      return [72, 92, 124];
    });
    const id = nextId++;
    items.push(buildFeatureItem(id, rgba, true));
    labels.set(id, isTrueDuet ? 'pink_emerald_duet' : 'slate_noise_decoy');
  }

  // Family E (40..59): Cool/monochrome/ochre distractors distinct from pink+emerald duet
  for (let i = 0; i < 20; i += 1) {
    const shift = (i * 37) % 80;
    const rgba = makeRgba64((x, y) => [
      Math.min(140, 40 + shift + ((x + y) % 25)),
      Math.min(130, 50 + (i * 7) % 60),
      Math.min(220, 120 + shift + ((x * 2) % 30)),
    ]);
    const id = nextId++;
    items.push(buildFeatureItem(id, rgba, i % 4 !== 0)); // include video-style partial descriptors
    labels.set(id, 'distractor');
  }

  // Family F (60..67): Warm pastel watercolor illustrations (varying exposure, left/right flip, and wide vs closeup area ratios)
  for (let i = 0; i < 8; i += 1) {
    const mirror = i % 2 === 1;
    const darker = i >= 4;
    const closeup = i % 4 >= 2;
    const lShift = darker ? -52 : 0;
    const clamp = (v) => Math.max(0, Math.min(255, v + lShift));
    const rgba = makeRgba64((x, y) => {
      const lx = mirror ? 63 - x : x;
      const charX = closeup ? lx >= 10 && lx < 54 : lx >= 36 && lx < 54;
      if (charX && y >= 24) return [clamp(96), clamp(118), clamp(138)];
      if (charX && y < 24) return [clamp(234), clamp(162), clamp(76)];
      return [clamp(242), clamp(214), clamp(166)];
    });
    const id = nextId++;
    items.push(buildFeatureItem(id, rgba, true));
    labels.set(id, 'pastel_warm_series');
  }

  // Family G (68..73): Pure white/gray Android UI screenshot decoys (must achieve 0 false positives in palette mode)
  for (let i = 0; i < 6; i += 1) {
    const rgba = makeRgba64((x, y) => {
      if (y >= 54 && y <= 59 && x >= 10 && x <= 54) return [36, 38, 44];
      if (y >= 12 && y <= 46 && y % 9 === 0 && x >= 8 && x <= 56) return [228, 230, 235];
      if (i % 2 === 1 && y >= 14 && y <= 18 && x >= 45 && x <= 54) return [59, 130, 246];
      return [251, 251, 252];
    });
    const id = nextId++;
    items.push(buildFeatureItem(id, rgba, true));
    labels.set(id, 'white_ui_decoy');
  }

  return { items, labels };
}

function precisionAtK(rankedIds, relevantSet, k) {
  const top = rankedIds.slice(0, k);
  const hits = top.filter((id) => relevantSet.has(id)).length;
  return hits / Math.max(1, Math.min(k, relevantSet.size));
}

function ndcgAtK(rankedIds, relevantSet, k) {
  let dcg = 0;
  let idcg = 0;
  const maxRel = Math.min(k, relevantSet.size);
  for (let i = 0; i < Math.min(k, rankedIds.length); i += 1) {
    if (relevantSet.has(rankedIds[i])) {
      dcg += 1 / Math.log2(i + 2);
    }
  }
  for (let i = 0; i < maxRel; i += 1) {
    idcg += 1 / Math.log2(i + 2);
  }
  return idcg > 0 ? dcg / idcg : 0;
}

function runQuery(items, seed, mode, variant = 'similar') {
  const ctx = buildSeedScoringContext(seed, mode, variant);
  const scored = [];
  for (const cand of items) {
    if (cand.id === seed.id) continue;
    const res = scoreVisualCandidate(ctx, cand, mode, 0, variant);
    if (res) {
      scored.push({ id: cand.id, score: res.score, flipped: res.flipped });
    }
  }
  scored.sort((a, b) => b.score - a.score || b.id - a.id);
  return scored;
}

function runBenchmark() {
  const { items, labels } = buildDataset();
  const cases = [
    { name: 'Balanced (Diag + Mirrored)', seedId: 1, mode: 'balanced', relevantLabel: 'diag_crimson' },
    { name: 'Composition (Diag + Mirrored)', seedId: 1, mode: 'composition', relevantLabel: 'diag_crimson' },
    { name: 'Lighting (Chiaroscuro cross-tint)', seedId: 21, mode: 'lighting', relevantLabel: 'noir_rim' },
    { name: 'Palette Complementary (+180°)', seedId: 11, mode: 'palette', variant: 'complementary', relevantLabel: 'split_warm_cool' },
    { name: 'Palette Similar (Pastel + Light/Crop/Flip)', seedId: 61, mode: 'palette', variant: 'similar', relevantLabel: 'pastel_warm_series', forbidLabel: 'white_ui_decoy' },
  ];

  let totalP5 = 0;
  let totalNdcg10 = 0;
  for (const c of cases) {
    const seed = items.find((i) => i.id === c.seedId);
    const relSet = new Set(
      items.filter((i) => i.id !== c.seedId && labels.get(i.id) === c.relevantLabel).map((i) => i.id),
    );
    const ranked = runQuery(items, seed, c.mode, c.variant ?? 'similar');
    const p5 = precisionAtK(ranked.map((r) => r.id), relSet, 5);
    const ndcg10 = ndcgAtK(ranked.map((r) => r.id), relSet, 10);
    totalP5 += p5;
    totalNdcg10 += ndcg10;
    const forbiddenHits = c.forbidLabel
      ? ranked.filter((r) => labels.get(r.id) === c.forbidLabel).length
      : 0;
    console.log(
      `[${c.name}] results=${ranked.length}, P@5=${p5.toFixed(3)}, NDCG@10=${ndcg10.toFixed(3)}${c.forbidLabel ? `, forbiddenHits=${forbiddenHits}` : ''}`,
    );
  }

  // Recipe query check
  const recipeTargets = [srgbToOklab(245, 168, 206), srgbToOklab(52, 178, 128)];
  const scratch = new Float32Array(20);
  const recipeHits = [];
  for (const item of items) {
    const count = decodePaletteVecInto(item.paletteVec, scratch);
    const dist = computeRecipePaletteDistance(recipeTargets, scratch, count, 0.08);
    if (dist <= 0.145) {
      recipeHits.push({ id: item.id, dist, label: labels.get(item.id) });
    }
  }
  console.log(
    `[Recipe 2-color Duet] hits=${recipeHits.length}, allTrueDuet=${recipeHits.every((h) => h.label === 'pink_emerald_duet')}`,
  );

  // 10,000-item TypedArray scan benchmark
  const bank = [];
  for (let i = 0; i < 10000; i += 1) {
    bank.push({ ...items[i % items.length], id: i + 1 });
  }
  const seed = bank[0];
  const ctx = buildSeedScoringContext(seed, 'balanced', 'similar');
  const t0 = performance.now();
  let passCount = 0;
  for (let i = 1; i < bank.length; i += 1) {
    if (scoreVisualCandidate(ctx, bank[i], 'balanced', 0, 'similar')) {
      passCount += 1;
    }
  }
  const elapsedMs = performance.now() - t0;
  console.log(
    `[10k Scan Latency] candidates=9999, matches=${passCount}, elapsed=${elapsedMs.toFixed(2)}ms`,
  );
  console.log(
    `[Summary] meanP@5=${(totalP5 / cases.length).toFixed(3)}, meanNDCG@10=${(totalNdcg10 / cases.length).toFixed(3)}`,
  );
}

if (require.main === module) {
  runBenchmark();
}

module.exports = { runBenchmark };
