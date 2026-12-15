const assert = require('node:assert/strict');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const parser = loadTsModule('src/services/assetMetadataParser.ts', {
  'expo-file-system/legacy': {
    EncodingType: { Base64: 'base64' },
    readAsStringAsync: async () => '',
  },
});

function buildPngChunk(type, payloadBytes) {
  const len = payloadBytes.length;
  const out = new Uint8Array(12 + len);
  out[0] = (len >>> 24) & 0xff;
  out[1] = (len >>> 16) & 0xff;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(payloadBytes, 8);
  return out;
}

function buildPngWithTextChunks(entries) {
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [sig];
  for (const [key, value] of entries) {
    const keyBytes = Buffer.from(key, 'ascii');
    const valBytes = Buffer.from(value, 'utf8');
    const payload = new Uint8Array(keyBytes.length + 1 + valBytes.length);
    payload.set(keyBytes, 0);
    payload[keyBytes.length] = 0;
    payload.set(valBytes, keyBytes.length + 1);
    chunks.push(buildPngChunk('tEXt', payload));
  }
  chunks.push(buildPngChunk('IEND', new Uint8Array(0)));
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

function buildMinimalJpegWithExif() {
  // Little-endian TIFF inside APP1 Exif
  const tiff = new Uint8Array(256);
  const writeU16 = (off, v) => {
    tiff[off] = v & 0xff;
    tiff[off + 1] = (v >>> 8) & 0xff;
  };
  const writeU32 = (off, v) => {
    tiff[off] = v & 0xff;
    tiff[off + 1] = (v >>> 8) & 0xff;
    tiff[off + 2] = (v >>> 16) & 0xff;
    tiff[off + 3] = (v >>> 24) & 0xff;
  };
  const writeAscii = (off, str) => {
    for (let i = 0; i < str.length; i += 1) tiff[off + i] = str.charCodeAt(i);
    tiff[off + str.length] = 0;
  };

  // TIFF Header: "II", 42, IFD0 at offset 8
  tiff[0] = 0x49;
  tiff[1] = 0x49;
  writeU16(2, 42);
  writeU32(4, 8);

  // IFD0 at 8: 3 entries (Make, Model, ExifSubIFD)
  writeU16(8, 3);
  // Entry 0: Make (0x010f) = "SONY" (5 bytes at 100)
  writeU16(10, 0x010f);
  writeU16(12, 2);
  writeU32(14, 5);
  writeU32(18, 100);
  writeAscii(100, 'SONY');

  // Entry 1: Model (0x0110) = "ILCE-7M4" (9 bytes at 110)
  writeU16(22, 0x0110);
  writeU16(24, 2);
  writeU32(26, 9);
  writeU32(30, 110);
  writeAscii(110, 'ILCE-7M4');

  // Entry 2: Exif SubIFD pointer (0x8769) at 130
  writeU16(34, 0x8769);
  writeU16(36, 4);
  writeU32(38, 1);
  writeU32(42, 130);

  // Exif SubIFD at 130: 4 entries (ExposureTime, FNumber, ISO, FocalLength)
  writeU16(130, 4);
  // ExposureTime 1/250 at 200
  writeU16(132, 0x829a);
  writeU16(134, 5);
  writeU32(136, 1);
  writeU32(140, 200);
  writeU32(200, 1);
  writeU32(204, 250);

  // FNumber 18/10 = f/1.8 at 208
  writeU16(144, 0x829d);
  writeU16(146, 5);
  writeU32(148, 1);
  writeU32(152, 208);
  writeU32(208, 18);
  writeU32(212, 10);

  // ISO 400 (inline SHORT)
  writeU16(156, 0x8827);
  writeU16(158, 3);
  writeU32(160, 1);
  writeU16(164, 400);

  // FocalLength 35/1 = 35mm at 216
  writeU16(168, 0x920a);
  writeU16(170, 5);
  writeU32(172, 1);
  writeU32(176, 216);
  writeU32(216, 35);
  writeU32(220, 1);

  const app1PayloadLen = 2 + 6 + tiff.length;
  const jpeg = new Uint8Array(2 + 2 + app1PayloadLen + 2);
  jpeg[0] = 0xff;
  jpeg[1] = 0xd8;
  jpeg[2] = 0xff;
  jpeg[3] = 0xe1;
  jpeg[4] = (app1PayloadLen >>> 8) & 0xff;
  jpeg[5] = app1PayloadLen & 0xff;
  jpeg.set(Buffer.from('Exif\0\0', 'ascii'), 6);
  jpeg.set(tiff, 12);
  jpeg[jpeg.length - 2] = 0xff;
  jpeg[jpeg.length - 1] = 0xd9;
  return jpeg;
}

test('parses JPEG EXIF camera parameters losslessly from header bytes', () => {
  const jpeg = buildMinimalJpegWithExif();
  const parsed = parser.parseImageHeaderBytes(jpeg);

  assert.equal(parsed.format, 'jpeg');
  assert.ok(parsed.exif);
  assert.equal(parsed.exif.make, 'SONY');
  assert.equal(parsed.exif.model, 'ILCE-7M4');
  assert.equal(parsed.exif.focalLength, '35mm');
  assert.equal(parsed.exif.aperture, 'f/1.8');
  assert.equal(parsed.exif.exposureTime, '1/250s');
  assert.equal(parsed.exif.iso, 400);
  assert.equal(
    parser.formatExifSummaryLine(parsed.exif),
    'SONY ILCE-7M4 · 35mm · f/1.8 · 1/250s · ISO 400',
  );
});

test('parses A1111 PNG parameters chunk cleanly', () => {
  const paramsText = [
    'minimalist architectural gallery, natural diffused light',
    'Negative prompt: neon, oversaturated, text',
    'Steps: 28, Sampler: DPM++ 2M, CFG scale: 6.5, Seed: 987654321, Model: fluxDev',
  ].join('\n');
  const png = buildPngWithTextChunks([['parameters', paramsText]]);
  const parsed = parser.parseImageHeaderBytes(png);

  assert.equal(parsed.format, 'png');
  assert.ok(parsed.ai);
  assert.equal(parsed.ai.source, 'a1111');
  assert.equal(parsed.ai.prompt, 'minimalist architectural gallery, natural diffused light');
  assert.equal(parsed.ai.negativePrompt, 'neon, oversaturated, text');
  assert.equal(parsed.ai.seed, '987654321');
  assert.equal(parsed.ai.model, 'fluxDev');
  assert.equal(parsed.ai.steps, '28');
});

test('parses NovelAI and ComfyUI PNG metadata chunks cleanly', () => {
  const naiPng = buildPngWithTextChunks([
    ['Source', 'NovelAI Diffusion V4'],
    ['Comment', JSON.stringify({ prompt: 'quiet rain window', uc: 'blurry', seed: 4242, steps: 24 })],
  ]);
  const naiParsed = parser.parseImageHeaderBytes(naiPng);
  assert.equal(naiParsed.ai?.source, 'novelai');
  assert.equal(naiParsed.ai?.prompt, 'quiet rain window');
  assert.equal(naiParsed.ai?.negativePrompt, 'blurry');
  assert.equal(naiParsed.ai?.seed, '4242');

  const comfyPng = buildPngWithTextChunks([
    [
      'prompt',
      JSON.stringify({
        '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'editorial_v2.safetensors' } },
        '2': { class_type: 'CLIPTextEncode', inputs: { text: 'silver gelatin monochrome portrait' } },
        '3': { class_type: 'KSampler', inputs: { seed: 777123, steps: 20, cfg: 5, sampler_name: 'euler' } },
      }),
    ],
  ]);
  const comfyParsed = parser.parseImageHeaderBytes(comfyPng);
  assert.equal(comfyParsed.ai?.source, 'comfyui');
  assert.equal(comfyParsed.ai?.model, 'editorial_v2');
  assert.equal(comfyParsed.ai?.prompt, 'silver gelatin monochrome portrait');
  assert.equal(comfyParsed.ai?.seed, '777123');
});

test('handles empty, truncated, or corrupt buffers without throwing', () => {
  assert.deepEqual(parser.parseImageHeaderBytes(new Uint8Array(0)), {
    format: 'unknown',
    exif: null,
    ai: null,
  });
  assert.deepEqual(parser.parseImageHeaderBytes(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04])), {
    format: 'unknown',
    exif: null,
    ai: null,
  });
  assert.deepEqual(
    parser.parseImageHeaderBytes(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 99, 99])),
    { format: 'png', exif: null, ai: null },
  );
});
