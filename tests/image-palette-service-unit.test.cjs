const assert = require('node:assert/strict');
const test = require('node:test');
const pako = require('pako');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

function buildTestPng({ width, height, colorType, pixels }) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function makeChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const raw = Buffer.alloc(height * (1 + width * bpp));
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (1 + width * bpp);
    raw[rowOffset] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = pixels[(y * width + x) % pixels.length];
      const base = rowOffset + 1 + x * bpp;
      for (let c = 0; c < bpp; c += 1) {
        raw[base + c] = px[c];
      }
    }
  }
  const compressed = Buffer.from(pako.deflate(raw));
  return new Uint8Array(
    Buffer.concat([
      signature,
      makeChunk('IHDR', ihdr),
      makeChunk('IDAT', compressed),
      makeChunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

test('extractPaletteFromPngBytes returns multi-color swatches, monochrome fallback, and handles empty/transparent PNGs', () => {
  const { extractPaletteFromPngBytes } = loadTsModule('src/services/jsDominantColorFallback.ts', {
    'expo-file-system/legacy': { deleteAsync: async () => undefined },
    'expo-image-manipulator': { SaveFormat: { PNG: 'png' }, manipulateAsync: async () => ({ base64: null }) },
    pako,
  });

  // 3 distinct color blocks: crimson, cobalt, warm amber
  const multiPixels = [];
  for (let i = 0; i < 64; i += 1) {
    if (i < 30) multiPixels.push([220, 42, 48]);
    else if (i < 50) multiPixels.push([36, 108, 224]);
    else multiPixels.push([236, 172, 42]);
  }
  const multiPng = buildTestPng({ width: 8, height: 8, colorType: 2, pixels: multiPixels });
  const swatches = extractPaletteFromPngBytes(multiPng, 5);
  assert.ok(swatches.length >= 3, `expected >= 3 swatches, got ${swatches.length}`);
  assert.ok(swatches.every((s) => /^#[0-9A-F]{6}$/.test(s.hex)));
  const totalWeight = swatches.reduce((acc, s) => acc + s.weight, 0);
  assert.ok(totalWeight > 0.98 && totalWeight <= 1.02);

  // Monochrome grayscale image still yields at least 1 swatch
  const grayPng = buildTestPng({ width: 4, height: 4, colorType: 0, pixels: [[110]] });
  const graySwatches = extractPaletteFromPngBytes(grayPng, 5);
  assert.equal(graySwatches.length, 1);
  assert.equal(graySwatches[0].hex, '#6E6E6E');

  // Fully transparent image yields empty palette safely
  const emptyPng = buildTestPng({ width: 4, height: 4, colorType: 6, pixels: [[100, 100, 100, 0]] });
  assert.deepEqual(extractPaletteFromPngBytes(emptyPng, 5), []);
});

test('extractImagePaletteJs cleans temp PNG file in finally even on success and isolates personal cache', async () => {
  const deletedUris = [];
  const testPng = buildTestPng({
    width: 4,
    height: 4,
    colorType: 2,
    pixels: [[210, 60, 40], [40, 120, 210]],
  });
  const base64Png = Buffer.from(testPng).toString('base64');

  const jsFallback = loadTsModule('src/services/jsDominantColorFallback.ts', {
    'expo-file-system/legacy': {
      deleteAsync: async (uri) => {
        deletedUris.push(uri);
      },
    },
    'expo-image-manipulator': {
      SaveFormat: { PNG: 'png' },
      manipulateAsync: async () => ({
        uri: 'file:///cache/palette-temp.png',
        base64: base64Png,
      }),
    },
    pako,
  });

  const paletteService = loadTsModule('src/services/imagePaletteService.ts', {
    './jsDominantColorFallback': jsFallback,
  });

  paletteService.clearAllImagePaletteCache();

  const normalPalette = await paletteService.getImagePalette({
    imageId: 7,
    uri: 'file:///normal/7.jpg',
    space: 'normal',
    maxColors: 5,
  });
  const personalPalette = await paletteService.getImagePalette({
    imageId: 7,
    uri: 'file:///personal/7.jpg',
    space: 'personal',
    maxColors: 5,
  });

  assert.ok(normalPalette.length >= 2);
  assert.ok(personalPalette.length >= 2);
  assert.equal(deletedUris.length, 2);
  assert.ok(deletedUris.every((u) => u === 'file:///cache/palette-temp.png'));

  assert.ok(paletteService.getCachedImagePalette('normal', 7, 5));
  assert.ok(paletteService.getCachedImagePalette('personal', 7, 5));

  paletteService.clearPersonalImagePaletteCache();
  assert.equal(paletteService.getCachedImagePalette('personal', 7, 5), null);
  assert.ok(paletteService.getCachedImagePalette('normal', 7, 5), 'clearing personal cache must not evict normal cache');

  // In-flight personal extraction resolving AFTER personal lock must NOT repopulate cache
  let resolveDeferred;
  const deferredPaletteService = loadTsModule('src/services/imagePaletteService.ts', {
    './jsDominantColorFallback': {
      extractImagePaletteJs: () =>
        new Promise((resolve) => {
          resolveDeferred = resolve;
        }),
    },
  });
  deferredPaletteService.clearAllImagePaletteCache();
  const inFlight = deferredPaletteService.getImagePalette({
    imageId: 88,
    uri: 'file:///personal/88.jpg',
    space: 'personal',
    maxColors: 5,
  });
  deferredPaletteService.clearPersonalImagePaletteCache();
  resolveDeferred([{ hex: '#AA1122', hue: 350, weight: 1 }]);
  const raceResult = await inFlight;
  assert.deepEqual(raceResult, []);
  assert.equal(deferredPaletteService.getCachedImagePalette('personal', 88, 5), null);
});

test('color helpers produce softened placeholders, darkroom ambient gradients, and hue buckets', () => {
  const paletteService = loadTsModule('src/services/imagePaletteService.ts', {
    './jsDominantColorFallback': {
      extractImagePaletteJs: async () => [],
    },
  });

  // Softened placeholder mixes gently with #F1F2F4 and stays high-luminance
  const softened = paletteService.softenHexForPlaceholder('#FF0000');
  assert.match(softened, /^#[0-9A-F]{6}$/);
  assert.notEqual(softened, '#FF0000');
  assert.equal(paletteService.softenHexForPlaceholder(null), '#F1F2F4');

  // Darkroom ambient gradient stays dark even for pure white input
  const [top, mid, bottom] = paletteService.buildAmbientGradientColors('#FFFFFF', [
    { hex: '#FFFFFF', weight: 0.7 },
    { hex: '#2A75E8', weight: 0.3 },
  ]);
  for (const stop of [top, mid, bottom]) {
    const rgb = paletteService.parseHexRgb(stop);
    assert.ok(rgb);
    const maxChannel = Math.max(rgb[0], rgb[1], rgb[2]);
    assert.ok(maxChannel < 90, `ambient darkroom stop ${stop} should stay muted and dark`);
  }

  // Hue bucket mapping
  assert.equal(paletteService.resolveHueBucketFromHex('#E02828'), 'red');
  assert.equal(paletteService.resolveHueBucketFromHex('#E88520'), 'orange');
  assert.equal(paletteService.resolveHueBucketFromHex('#E8D420'), 'yellow');
  assert.equal(paletteService.resolveHueBucketFromHex('#26B84C'), 'green');
  assert.equal(paletteService.resolveHueBucketFromHex('#2670E8'), 'blue');
  assert.equal(paletteService.resolveHueBucketFromHex('#8E3CE8'), 'purple');
  assert.equal(paletteService.resolveHueBucketFromHex('#808080'), 'monochrome');
  assert.equal(paletteService.resolveHueBucketFromHex(null), 'monochrome');
});
