import * as FileSystem from 'expo-file-system/legacy';
import type { PixorySpace } from '../database';

export interface ParsedExifMetadata {
  make?: string;
  model?: string;
  lensModel?: string;
  focalLength?: string;
  aperture?: string;
  exposureTime?: string;
  iso?: number;
  capturedAt?: string;
}

export interface ParsedAiGenerationMetadata {
  source: 'a1111' | 'novelai' | 'comfyui' | 'generic';
  prompt?: string;
  negativePrompt?: string;
  model?: string;
  seed?: string;
  sampler?: string;
  steps?: string;
  cfgScale?: string;
  rawText?: string;
}

export interface ParsedAssetHeaderMetadata {
  format: 'jpeg' | 'png' | 'webp' | 'unknown';
  exif: ParsedExifMetadata | null;
  ai: ParsedAiGenerationMetadata | null;
}

const HEADER_READ_BYTES = 65536;
const MAX_CACHE_ENTRIES = 160;
const normalMetadataCache = new Map<string, ParsedAssetHeaderMetadata>();

/** Clears the normal-space metadata cache (personal space is never cached globally). */
export function clearAssetMetadataCache(): void {
  normalMetadataCache.clear();
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  if (len === 0) return new Uint8Array(0);

  let padding = 0;
  if (clean.endsWith('==')) padding = 2;
  else if (clean.endsWith('=')) padding = 1;

  const byteLength = Math.max(0, Math.floor((len * 3) / 4) - padding);
  const out = new Uint8Array(byteLength);
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < table.length; i += 1) {
    lookup[table.charCodeAt(i)] = i;
  }

  let outIdx = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);
    const b0 = c0 < 128 ? lookup[c0] : -1;
    const b1 = c1 < 128 ? lookup[c1] : -1;
    const b2 = c2 < 128 ? lookup[c2] : -1;
    const b3 = c3 < 128 ? lookup[c3] : -1;
    if (b0 < 0 || b1 < 0) break;

    const triple = (b0 << 18) | (b1 << 12) | ((b2 >= 0 ? b2 : 0) << 6) | (b3 >= 0 ? b3 : 0);
    if (outIdx < byteLength) out[outIdx++] = (triple >> 16) & 0xff;
    if (b2 >= 0 && outIdx < byteLength) out[outIdx++] = (triple >> 8) & 0xff;
    if (b3 >= 0 && outIdx < byteLength) out[outIdx++] = triple & 0xff;
  }
  return out;
}

function readU16(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 2 > bytes.length) return 0;
  return littleEndian
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 4 > bytes.length) return 0;
  if (littleEndian) {
    return (
      (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
      0
    );
  }
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function decodeAscii(bytes: Uint8Array, start: number, end: number): string {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(bytes.length, end);
  let out = '';
  for (let i = safeStart; i < safeEnd; i += 1) {
    const ch = bytes[i];
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

function decodeUtf8Loose(bytes: Uint8Array, start: number, end: number): string {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(bytes.length, end);
  const slice = bytes.subarray(safeStart, safeEnd);
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(slice).replace(/\0+$/g, '').trim();
    } catch {
      // Fallback below
    }
  }
  let out = '';
  for (let i = 0; i < slice.length; i += 1) {
    const ch = slice[i];
    if (ch === 0) continue;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

function formatExposureTime(numerator: number, denominator: number): string | undefined {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator <= 0 || denominator <= 0) {
    return undefined;
  }
  const value = numerator / denominator;
  if (value >= 1) {
    const rounded = Math.round(value * 10) / 10;
    return `${rounded}s`;
  }
  const reciprocal = Math.round(denominator / numerator);
  if (reciprocal >= 2) {
    return `1/${reciprocal}s`;
  }
  return `${Math.round(value * 100) / 100}s`;
}

function formatAperture(numerator: number, denominator: number): string | undefined {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator <= 0 || denominator <= 0) {
    return undefined;
  }
  const f = Math.round((numerator / denominator) * 10) / 10;
  return f > 0 ? `f/${f}` : undefined;
}

function formatFocalLength(numerator: number, denominator: number): string | undefined {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || numerator <= 0 || denominator <= 0) {
    return undefined;
  }
  const mm = Math.round(numerator / denominator);
  return mm > 0 ? `${mm}mm` : undefined;
}

function parseIfdEntries(
  bytes: Uint8Array,
  tiffStart: number,
  ifdOffset: number,
  littleEndian: boolean,
  out: ParsedExifMetadata,
  visitedOffsets: Set<number>,
): void {
  const absOffset = tiffStart + ifdOffset;
  if (absOffset < tiffStart || absOffset + 2 > bytes.length || visitedOffsets.has(absOffset)) {
    return;
  }
  visitedOffsets.add(absOffset);

  const count = readU16(bytes, absOffset, littleEndian);
  const maxEntries = Math.min(count, 128);
  let exifSubIfdOffset: number | null = null;

  for (let i = 0; i < maxEntries; i += 1) {
    const entryOffset = absOffset + 2 + i * 12;
    if (entryOffset + 12 > bytes.length) break;

    const tag = readU16(bytes, entryOffset, littleEndian);
    const type = readU16(bytes, entryOffset + 2, littleEndian);
    const valueCount = readU32(bytes, entryOffset + 4, littleEndian);
    const valueFieldOffset = entryOffset + 8;

    const getValueOffset = (byteSize: number): number => {
      if (byteSize <= 4) return valueFieldOffset;
      return tiffStart + readU32(bytes, valueFieldOffset, littleEndian);
    };

    if (tag === 0x8769) {
      exifSubIfdOffset = readU32(bytes, valueFieldOffset, littleEndian);
      continue;
    }

    // ASCII strings
    if (type === 2 && valueCount > 0 && valueCount <= 256) {
      const strOffset = getValueOffset(valueCount);
      const text = decodeAscii(bytes, strOffset, strOffset + valueCount);
      if (!text) continue;
      if (tag === 0x010f) out.make = text;
      else if (tag === 0x0110) out.model = text;
      else if (tag === 0xa434) out.lensModel = text;
      else if (tag === 0x9003 || (tag === 0x0132 && !out.capturedAt)) {
        out.capturedAt = text.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
      }
      continue;
    }

    // SHORT (ISO)
    if (type === 3 && valueCount >= 1) {
      const val = readU16(bytes, valueFieldOffset, littleEndian);
      if (tag === 0x8827 && val > 0) {
        out.iso = val;
      }
      continue;
    }

    // RATIONAL (5)
    if (type === 5 && valueCount >= 1) {
      const ratOffset = getValueOffset(valueCount * 8);
      if (ratOffset + 8 > bytes.length) continue;
      const num = readU32(bytes, ratOffset, littleEndian);
      const den = readU32(bytes, ratOffset + 4, littleEndian);
      if (tag === 0x829a) out.exposureTime = formatExposureTime(num, den);
      else if (tag === 0x829d) out.aperture = formatAperture(num, den);
      else if (tag === 0x920a) out.focalLength = formatFocalLength(num, den);
    }
  }

  if (exifSubIfdOffset != null && exifSubIfdOffset > 0) {
    parseIfdEntries(bytes, tiffStart, exifSubIfdOffset, littleEndian, out, visitedOffsets);
  }
}

function parseJpegExif(bytes: Uint8Array): ParsedExifMetadata | null {
  if (bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }

  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    const segLength = readU16(bytes, offset, false);
    if (segLength < 2) break;
    const segDataStart = offset + 2;
    const segEnd = Math.min(bytes.length, offset + segLength);

    if (marker === 0xe1 && segDataStart + 14 <= segEnd) {
      const header = decodeAscii(bytes, segDataStart, segDataStart + 6);
      if (header === 'Exif') {
        const tiffStart = segDataStart + 6;
        const byteOrder = decodeAscii(bytes, tiffStart, tiffStart + 2);
        const littleEndian = byteOrder === 'II';
        const validOrder = byteOrder === 'II' || byteOrder === 'MM';
        if (validOrder) {
          const magic = readU16(bytes, tiffStart + 2, littleEndian);
          if (magic === 42) {
            const firstIfd = readU32(bytes, tiffStart + 4, littleEndian);
            const exif: ParsedExifMetadata = {};
            parseIfdEntries(bytes, tiffStart, firstIfd, littleEndian, exif, new Set<number>());
            if (Object.keys(exif).length > 0) {
              return exif;
            }
          }
        }
      }
    }

    offset = segEnd;
  }

  return null;
}

function parseA1111Parameters(raw: string): ParsedAiGenerationMetadata | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const negMarker = '\nNegative prompt:';
  const negIdx = trimmed.indexOf(negMarker);
  let promptPart = trimmed;
  let negativePart = '';
  let tailPart = '';

  const stepsMatch = /\n(Steps:\s*[^\n]+)$/m.exec(trimmed);
  if (stepsMatch && stepsMatch.index != null) {
    tailPart = stepsMatch[1].trim();
    const body = trimmed.slice(0, stepsMatch.index);
    if (negIdx >= 0 && negIdx < stepsMatch.index) {
      promptPart = body.slice(0, negIdx).trim();
      negativePart = body.slice(negIdx + negMarker.length).trim();
    } else {
      promptPart = body.trim();
    }
  } else if (negIdx >= 0) {
    promptPart = trimmed.slice(0, negIdx).trim();
    negativePart = trimmed.slice(negIdx + negMarker.length).trim();
  }

  const pickTail = (key: string): string | undefined => {
    const match = new RegExp(`(?:^|,\\s*)${key}:\\s*([^,]+)`, 'i').exec(tailPart);
    return match?.[1]?.trim() || undefined;
  };

  return {
    source: 'a1111',
    prompt: promptPart || undefined,
    negativePrompt: negativePart || undefined,
    steps: pickTail('Steps'),
    sampler: pickTail('Sampler'),
    cfgScale: pickTail('CFG scale'),
    seed: pickTail('Seed'),
    model: pickTail('Model'),
    rawText: trimmed,
  };
}

function parseComfyPromptJson(raw: string): ParsedAiGenerationMetadata | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;
    if (!parsed || typeof parsed !== 'object') return null;

    const texts: string[] = [];
    let model: string | undefined;
    let seed: string | undefined;
    let sampler: string | undefined;
    let steps: string | undefined;
    let cfgScale: string | undefined;

    for (const node of Object.values(parsed)) {
      if (!node || typeof node !== 'object') continue;
      const classType = String(node.class_type ?? '');
      const inputs = node.inputs ?? {};
      if (typeof inputs.text === 'string' && inputs.text.trim().length > 2) {
        texts.push(inputs.text.trim());
      }
      if (!model && typeof inputs.ckpt_name === 'string') {
        model = inputs.ckpt_name.replace(/\.(safetensors|ckpt)$/i, '');
      }
      if (!seed && (typeof inputs.seed === 'number' || typeof inputs.noise_seed === 'number')) {
        seed = String(inputs.seed ?? inputs.noise_seed);
      }
      if (!sampler && typeof inputs.sampler_name === 'string') {
        sampler = inputs.sampler_name;
      }
      if (!steps && typeof inputs.steps === 'number') {
        steps = String(inputs.steps);
      }
      if (!cfgScale && typeof inputs.cfg === 'number') {
        cfgScale = String(inputs.cfg);
      }
      if (classType === 'KSampler' && !sampler && typeof inputs.scheduler === 'string') {
        sampler = inputs.scheduler;
      }
    }

    if (texts.length === 0 && !model && !seed) return null;
    return {
      source: 'comfyui',
      prompt: texts[0],
      negativePrompt: texts[1],
      model,
      seed,
      sampler,
      steps,
      cfgScale,
    };
  } catch {
    return null;
  }
}

function parseNovelAiMetadata(chunks: Record<string, string>): ParsedAiGenerationMetadata | null {
  const commentRaw = chunks.Comment;
  const descRaw = chunks.Description;
  if (!commentRaw && !descRaw) return null;

  if (commentRaw) {
    try {
      const parsed = JSON.parse(commentRaw) as Record<string, unknown>;
      const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : descRaw?.trim();
      const negativePrompt = typeof parsed.uc === 'string' ? parsed.uc.trim() : undefined;
      if (prompt || negativePrompt || parsed.seed != null) {
        return {
          source: 'novelai',
          prompt: prompt || undefined,
          negativePrompt: negativePrompt || undefined,
          seed: parsed.seed != null ? String(parsed.seed) : undefined,
          sampler: typeof parsed.sampler === 'string' ? parsed.sampler : undefined,
          steps: parsed.steps != null ? String(parsed.steps) : undefined,
          cfgScale: parsed.scale != null ? String(parsed.scale) : undefined,
          model: chunks.Source || undefined,
        };
      }
    } catch {
      // Fall back to Description
    }
  }

  if (descRaw && descRaw.trim().length > 4) {
    return {
      source: 'novelai',
      prompt: descRaw.trim(),
      model: chunks.Source || undefined,
    };
  }
  return null;
}

function parsePngTextChunks(bytes: Uint8Array): ParsedAiGenerationMetadata | null {
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }

  const textChunks: Record<string, string> = {};
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length = readU32(bytes, offset, false);
    const type = decodeAscii(bytes, offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (type === 'IDAT' || type === 'IEND') break;
    if (dataEnd > bytes.length) break;

    if (type === 'tEXt' && length > 2 && length <= 32768) {
      let sep = -1;
      for (let i = dataStart; i < dataEnd; i += 1) {
        if (bytes[i] === 0) {
          sep = i;
          break;
        }
      }
      if (sep > dataStart) {
        const key = decodeAscii(bytes, dataStart, sep);
        const value = decodeUtf8Loose(bytes, sep + 1, dataEnd);
        if (key && value) textChunks[key] = value;
      }
    } else if (type === 'iTXt' && length > 5 && length <= 32768) {
      let sep1 = -1;
      for (let i = dataStart; i < dataEnd; i += 1) {
        if (bytes[i] === 0) {
          sep1 = i;
          break;
        }
      }
      if (sep1 > dataStart && sep1 + 3 < dataEnd) {
        const key = decodeAscii(bytes, dataStart, sep1);
        const compressionFlag = bytes[sep1 + 1];
        if (compressionFlag === 0) {
          // Skip compressionMethod (1 byte), languageTag (null-terminated), translatedKeyword (null-terminated)
          let cursor = sep1 + 3;
          let nullsFound = 0;
          while (cursor < dataEnd && nullsFound < 2) {
            if (bytes[cursor] === 0) nullsFound += 1;
            cursor += 1;
          }
          if (nullsFound === 2 && cursor < dataEnd) {
            const value = decodeUtf8Loose(bytes, cursor, dataEnd);
            if (key && value) textChunks[key] = value;
          }
        }
      }
    }

    offset = dataEnd + 4; // skip CRC
  }

  if (textChunks.parameters) {
    return parseA1111Parameters(textChunks.parameters);
  }
  if (textChunks.prompt) {
    const comfy = parseComfyPromptJson(textChunks.prompt);
    if (comfy) return comfy;
  }
  if (textChunks.Comment || textChunks.Description) {
    const nai = parseNovelAiMetadata(textChunks);
    if (nai) return nai;
  }

  return null;
}

export function parseImageHeaderBytes(bytes: Uint8Array): ParsedAssetHeaderMetadata {
  if (bytes.length < 12) {
    return { format: 'unknown', exif: null, ai: null };
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return {
      format: 'jpeg',
      exif: parseJpegExif(bytes),
      ai: null,
    };
  }

  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return {
      format: 'png',
      exif: null,
      ai: parsePngTextChunks(bytes),
    };
  }

  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { format: 'webp', exif: null, ai: null };
  }

  return { format: 'unknown', exif: null, ai: null };
}

export function formatExifSummaryLine(exif: ParsedExifMetadata | null | undefined): string | null {
  if (!exif) return null;
  const parts: string[] = [];
  const camera = [exif.make, exif.model]
    .filter(Boolean)
    .reduce<string>((acc, part) => {
      if (!part) return acc;
      if (acc && part.toLowerCase().startsWith(acc.toLowerCase())) return part;
      return acc ? `${acc} ${part}` : part;
    }, '');
  if (camera) parts.push(camera);
  if (exif.focalLength) parts.push(exif.focalLength);
  if (exif.aperture) parts.push(exif.aperture);
  if (exif.exposureTime) parts.push(exif.exposureTime);
  if (exif.iso) parts.push(`ISO ${exif.iso}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * Losslessly reads only the first 64KB of a local image file to extract EXIF or AI PNG prompt metadata.
 * Never mutates the original file. Personal space strictly skips module-level global RAM caching.
 */
export async function readAssetHeaderMetadata(
  originalFileUri: string | null | undefined,
  space: PixorySpace = 'normal',
): Promise<ParsedAssetHeaderMetadata> {
  const uri = originalFileUri?.trim();
  if (!uri) {
    return { format: 'unknown', exif: null, ai: null };
  }

  const allowGlobalCache = space === 'normal';
  if (allowGlobalCache) {
    const cached = normalMetadataCache.get(uri);
    if (cached) {
      return cached;
    }
  }

  try {
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
      position: 0,
      length: HEADER_READ_BYTES,
    });
    const bytes = decodeBase64ToBytes(base64);
    const parsed = parseImageHeaderBytes(bytes);

    if (allowGlobalCache) {
      if (normalMetadataCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = normalMetadataCache.keys().next().value;
        if (oldestKey) normalMetadataCache.delete(oldestKey);
      }
      normalMetadataCache.set(uri, parsed);
    }
    return parsed;
  } catch {
    return { format: 'unknown', exif: null, ai: null };
  }
}
