import type { SQLiteDatabase } from 'expo-sqlite';

import { getRegisteredDatabaseSpace } from '../database/databaseSpaceRegistry';
import type { PixorySpace } from '../database/db';
import { buildSafeSqliteInClause } from '../database/sqlChunkUtils';
import type { ImageListItem, VisualSimilarityMatch } from '../database/types';
import { getDataEpoch } from './dataEpochService';
import {
  PALETTE_SLOT_COUNT,
  computeRecipePaletteDistance,
  dequantizeOklabAb,
  evaluateWeightedRecipeMatch,
  type OklabColor,
  type OklabWeightedTarget,
} from '../utils/oklabColor';
import {
  buildSeedScoringContext,
  decodeHexBytes,
  decodeMiniEhdNibbles,
  finalizeTagRerankedScore,
  getVisualSimilarityModeSpec,
  parseHex64ToWords,
  scoreVisualDescriptorsCore,
  type DecodedSpatialCandidate,
  type PaletteToneVariant,
  type VisualCandidateView,
  type VisualCoreScoreParts,
  type VisualSimilarityMode,
} from '../utils/visualSimilarity';

interface RawVisualFeatureRow {
  id: number;
  mediaType: string;
  width: number;
  height: number;
  visualHash: string | null;
  dominantHue: number | null;
  visualPHash?: string | null;
  visualPHashFlip?: string | null;
  visualCldL?: string | null;
  visualCldAb?: string | null;
  visualMiniEhd?: string | null;
  paletteVec?: string | null;
}

export interface VisualFeatureUpsertEntry {
  id: number;
  mediaType?: 'image' | 'video';
  width?: number;
  height?: number;
  visualHash?: string | null;
  dominantHue?: number | null;
  visualPHash?: string | null;
  visualPHashFlip?: string | null;
  visualCldL?: string | null;
  visualCldAb?: string | null;
  visualMiniEhd?: string | null;
  paletteVec?: string | null;
  /** Optional normalized semantic embedding (Scheme B extension slot). */
  semanticVec?: Float32Array | null;
}

/**
 * Extension hook for Scheme B (on-device vision embeddings such as MobileCLIP / SigLIP / DINOv2).
 * When registered, embeddings are hydrated lazily into the per-space TypedArray RAM index.
 */
export interface VisualSemanticEmbeddingProvider {
  dimension: number;
  loadEmbeddingsForSpace(
    db: SQLiteDatabase,
    space: PixorySpace | null,
  ): Promise<Map<number, Float32Array>>;
}

interface SpaceFeatureIndex {
  epoch: number;
  count: number;
  capacity: number;
  hasV82Columns: boolean;
  ids: Int32Array;
  byId: Map<number, number>;
  mediaTypes: Uint8Array; // 0 = image, 1 = video
  widths: Int32Array;
  heights: Int32Array;
  dominantHue: Float32Array;
  pHashHi: Uint32Array;
  pHashLo: Uint32Array;
  pHashFlipHi: Uint32Array;
  pHashFlipLo: Uint32Array;
  hasPHash: Uint8Array;
  dHashHi: Uint32Array;
  dHashLo: Uint32Array;
  hasDHash: Uint8Array;
  cldL: Uint8Array; // count * 16 bytes
  hasCldL: Uint8Array;
  cldAb: Uint8Array; // count * 32 bytes
  hasCldAb: Uint8Array;
  miniEhd: Uint8Array; // count * 16 nibbles
  hasMiniEhd: Uint8Array;
  paletteData: Uint8Array; // count * 20 bytes
  hasPalette: Uint8Array;
  semanticDim: number;
  semanticVectors: Float32Array | null; // lazily allocated only when a semantic provider is active
  hasSemantic: Uint8Array | null;
}

const spaceIndexes = new Map<PixorySpace, SpaceFeatureIndex>();
const localEpochs: Record<PixorySpace, number> = { normal: 0, personal: 0 };
const v82ColumnSupportByDb = new WeakMap<SQLiteDatabase, boolean>();
let registeredSemanticProvider: VisualSemanticEmbeddingProvider | null = null;

export function registerVisualSemanticProvider(
  provider: VisualSemanticEmbeddingProvider | null,
): () => void {
  registeredSemanticProvider = provider;
  invalidateVisualFeatureIndex();
  return () => {
    if (registeredSemanticProvider === provider) {
      registeredSemanticProvider = null;
      invalidateVisualFeatureIndex();
    }
  };
}

const TAG_RERANK_TOP_K = 300;
const RECIPE_MAX_DELTA_E = 0.145;
const RECIPE_MIN_WEIGHT = 0.08;

function getCombinedSpaceEpoch(space: PixorySpace): number {
  return (
    getDataEpoch('media', space) +
    getDataEpoch('mediaColorInput', space) +
    localEpochs[space]
  );
}

export function invalidateVisualFeatureIndex(space?: PixorySpace): void {
  if (space) {
    localEpochs[space] += 1;
    spaceIndexes.delete(space);
    return;
  }
  localEpochs.normal += 1;
  localEpochs.personal += 1;
  spaceIndexes.clear();
}

export function getVisualFeatureIndexStats(
  space: PixorySpace,
): { count: number; epoch: number; hasV82Columns: boolean } | null {
  const index = spaceIndexes.get(space);
  if (!index) {
    return null;
  }
  return { count: index.count, epoch: index.epoch, hasV82Columns: index.hasV82Columns };
}

export async function hasV82VisualColumns(db: SQLiteDatabase): Promise<boolean> {
  const cached = v82ColumnSupportByDb.get(db);
  if (cached !== undefined) {
    return cached;
  }
  try {
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(image_assets)');
    const supported = columns.some((col) => col.name === 'paletteVec') &&
      columns.some((col) => col.name === 'visualPHash');
    v82ColumnSupportByDb.set(db, supported);
    return supported;
  } catch {
    return false;
  }
}

export function resetVisualColumnsSupportCache(db: SQLiteDatabase): void {
  v82ColumnSupportByDb.delete(db);
}

function allocateSpaceIndex(
  capacity: number,
  epoch: number,
  hasV82Columns: boolean,
  semanticDim = 0,
): SpaceFeatureIndex {
  const safeCap = Math.max(16, capacity);
  const safeSemanticDim = semanticDim > 0 ? Math.floor(semanticDim) : 0;
  return {
    epoch,
    count: 0,
    capacity: safeCap,
    hasV82Columns,
    ids: new Int32Array(safeCap),
    byId: new Map<number, number>(),
    mediaTypes: new Uint8Array(safeCap),
    widths: new Int32Array(safeCap),
    heights: new Int32Array(safeCap),
    dominantHue: new Float32Array(safeCap),
    pHashHi: new Uint32Array(safeCap),
    pHashLo: new Uint32Array(safeCap),
    pHashFlipHi: new Uint32Array(safeCap),
    pHashFlipLo: new Uint32Array(safeCap),
    hasPHash: new Uint8Array(safeCap),
    dHashHi: new Uint32Array(safeCap),
    dHashLo: new Uint32Array(safeCap),
    hasDHash: new Uint8Array(safeCap),
    cldL: new Uint8Array(safeCap * 16),
    hasCldL: new Uint8Array(safeCap),
    cldAb: new Uint8Array(safeCap * 32),
    hasCldAb: new Uint8Array(safeCap),
    miniEhd: new Uint8Array(safeCap * 16),
    hasMiniEhd: new Uint8Array(safeCap),
    paletteData: new Uint8Array(safeCap * 20),
    hasPalette: new Uint8Array(safeCap),
    semanticDim: safeSemanticDim,
    semanticVectors: safeSemanticDim > 0 ? new Float32Array(safeCap * safeSemanticDim) : null,
    hasSemantic: safeSemanticDim > 0 ? new Uint8Array(safeCap) : null,
  };
}

function growSpaceIndex(index: SpaceFeatureIndex, minCapacity: number): SpaceFeatureIndex {
  const nextCap = Math.max(minCapacity, index.capacity * 2);
  const next = allocateSpaceIndex(nextCap, index.epoch, index.hasV82Columns, index.semanticDim);
  next.count = index.count;
  next.ids.set(index.ids.subarray(0, index.count));
  next.byId = new Map(index.byId);
  next.mediaTypes.set(index.mediaTypes.subarray(0, index.count));
  next.widths.set(index.widths.subarray(0, index.count));
  next.heights.set(index.heights.subarray(0, index.count));
  next.dominantHue.set(index.dominantHue.subarray(0, index.count));
  next.pHashHi.set(index.pHashHi.subarray(0, index.count));
  next.pHashLo.set(index.pHashLo.subarray(0, index.count));
  next.pHashFlipHi.set(index.pHashFlipHi.subarray(0, index.count));
  next.pHashFlipLo.set(index.pHashFlipLo.subarray(0, index.count));
  next.hasPHash.set(index.hasPHash.subarray(0, index.count));
  next.dHashHi.set(index.dHashHi.subarray(0, index.count));
  next.dHashLo.set(index.dHashLo.subarray(0, index.count));
  next.hasDHash.set(index.hasDHash.subarray(0, index.count));
  next.cldL.set(index.cldL.subarray(0, index.count * 16));
  next.hasCldL.set(index.hasCldL.subarray(0, index.count));
  next.cldAb.set(index.cldAb.subarray(0, index.count * 32));
  next.hasCldAb.set(index.hasCldAb.subarray(0, index.count));
  next.miniEhd.set(index.miniEhd.subarray(0, index.count * 16));
  next.hasMiniEhd.set(index.hasMiniEhd.subarray(0, index.count));
  next.paletteData.set(index.paletteData.subarray(0, index.count * 20));
  next.hasPalette.set(index.hasPalette.subarray(0, index.count));
  if (
    index.semanticDim > 0 &&
    index.semanticVectors &&
    index.hasSemantic &&
    next.semanticVectors &&
    next.hasSemantic
  ) {
    next.semanticVectors.set(index.semanticVectors.subarray(0, index.count * index.semanticDim));
    next.hasSemantic.set(index.hasSemantic.subarray(0, index.count));
  }
  return next;
}

function writeRowIntoSlot(index: SpaceFeatureIndex, slot: number, row: RawVisualFeatureRow): void {
  index.ids[slot] = row.id;
  index.mediaTypes[slot] = row.mediaType === 'video' ? 1 : 0;
  index.widths[slot] = row.width ?? 0;
  index.heights[slot] = row.height ?? 0;
  index.dominantHue[slot] = row.dominantHue != null ? row.dominantHue : Number.NaN;

  const dWords = parseHex64ToWords(row.visualHash);
  if (dWords) {
    index.dHashHi[slot] = dWords[0];
    index.dHashLo[slot] = dWords[1];
    index.hasDHash[slot] = 1;
  } else {
    index.hasDHash[slot] = 0;
  }

  const pWords = parseHex64ToWords(row.visualPHash);
  const pFlipWords = parseHex64ToWords(row.visualPHashFlip);
  if (pWords && pFlipWords) {
    index.pHashHi[slot] = pWords[0];
    index.pHashLo[slot] = pWords[1];
    index.pHashFlipHi[slot] = pFlipWords[0];
    index.pHashFlipLo[slot] = pFlipWords[1];
    index.hasPHash[slot] = 1;
  } else {
    index.hasPHash[slot] = 0;
  }

  const cldLBytes = decodeHexBytes(row.visualCldL, 16);
  if (cldLBytes) {
    index.cldL.set(cldLBytes, slot * 16);
    index.hasCldL[slot] = 1;
  } else {
    index.hasCldL[slot] = 0;
  }

  const cldAbBytes = decodeHexBytes(row.visualCldAb, 32);
  if (cldAbBytes) {
    index.cldAb.set(cldAbBytes, slot * 32);
    index.hasCldAb[slot] = 1;
  } else {
    index.hasCldAb[slot] = 0;
  }

  const ehdNibbles = decodeMiniEhdNibbles(row.visualMiniEhd);
  if (ehdNibbles) {
    index.miniEhd.set(ehdNibbles, slot * 16);
    index.hasMiniEhd[slot] = 1;
  } else {
    index.hasMiniEhd[slot] = 0;
  }

  const palBytes = decodeHexBytes(row.paletteVec, 20);
  if (palBytes) {
    index.paletteData.set(palBytes, slot * 20);
    index.hasPalette[slot] = 1;
  } else {
    index.hasPalette[slot] = 0;
  }
}

async function buildIndexFromDatabase(
  db: SQLiteDatabase,
  epoch: number,
  space: PixorySpace | null,
): Promise<SpaceFeatureIndex> {
  const hasV82 = await hasV82VisualColumns(db);
  const sql = hasV82
    ? `SELECT id, mediaType, width, height, visualHash, dominantHue,
              visualPHash, visualPHashFlip, visualCldL, visualCldAb, visualMiniEhd, paletteVec
       FROM image_assets
       WHERE deletedAt IS NULL`
    : `SELECT id, mediaType, width, height, visualHash, dominantHue
       FROM image_assets
       WHERE deletedAt IS NULL`;
  const rows = await db.getAllAsync<RawVisualFeatureRow>(sql);
  const provider = registeredSemanticProvider;
  const semanticDim = provider && provider.dimension > 0 ? Math.floor(provider.dimension) : 0;
  const semanticMap =
    provider && semanticDim > 0
      ? await provider.loadEmbeddingsForSpace(db, space).catch(() => null)
      : null;

  const index = allocateSpaceIndex(rows.length + 32, epoch, hasV82, semanticMap ? semanticDim : 0);
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    index.byId.set(row.id, i);
    writeRowIntoSlot(index, i, row);
    if (semanticMap && index.semanticVectors && index.hasSemantic && index.semanticDim > 0) {
      const vec = semanticMap.get(row.id);
      if (vec && vec.length === index.semanticDim) {
        index.semanticVectors.set(vec, i * index.semanticDim);
        index.hasSemantic[i] = 1;
      }
    }
  }
  index.count = rows.length;
  return index;
}

async function getOrBuildSpaceIndex(db: SQLiteDatabase): Promise<SpaceFeatureIndex> {
  const space = getRegisteredDatabaseSpace(db);
  if (!space) {
    // Ephemeral / unregistered test DBs build a clean uncached index to avoid cross-test pollution.
    return buildIndexFromDatabase(db, 0, null);
  }
  const currentEpoch = getCombinedSpaceEpoch(space);
  const existing = spaceIndexes.get(space);
  if (existing && existing.epoch === currentEpoch) {
    return existing;
  }
  const rebuilt = await buildIndexFromDatabase(db, currentEpoch, space);
  spaceIndexes.set(space, rebuilt);
  return rebuilt;
}

/**
 * Incrementally patches an active in-memory feature index after batch writes so newly
 * extracted features are immediately queryable without forcing a full-table reload.
 */
export function upsertVisualFeatureRecords(
  space: PixorySpace,
  entries: ReadonlyArray<VisualFeatureUpsertEntry>,
): void {
  if (entries.length === 0) return;
  let index = spaceIndexes.get(space);
  if (!index) {
    localEpochs[space] += 1;
    return;
  }
  const currentCombinedEpoch = getCombinedSpaceEpoch(space);
  if (index.epoch !== currentCombinedEpoch) {
    // Prior mutations (e.g. deletes/updates) dirtied SQLite after this index was built;
    // force clean rebuild instead of falsely advancing epoch.
    invalidateVisualFeatureIndex(space);
    return;
  }

  for (const entry of entries) {
    let slot = index.byId.get(entry.id);
    if (slot === undefined) {
      if (entry.mediaType === undefined || entry.width === undefined || entry.height === undefined) {
        invalidateVisualFeatureIndex(space);
        return;
      }
      if (index.count >= index.capacity) {
        index = growSpaceIndex(index, index.count + entries.length + 16);
        spaceIndexes.set(space, index);
      }
      slot = index.count;
      index.count += 1;
      index.byId.set(entry.id, slot);
      index.ids[slot] = entry.id;
    }

    if (entry.id != null) index.ids[slot] = entry.id;
    if (entry.mediaType !== undefined) index.mediaTypes[slot] = entry.mediaType === 'video' ? 1 : 0;
    if (entry.width !== undefined) index.widths[slot] = entry.width;
    if (entry.height !== undefined) index.heights[slot] = entry.height;
    if (entry.dominantHue !== undefined) {
      index.dominantHue[slot] = entry.dominantHue != null ? entry.dominantHue : Number.NaN;
    }
    if (entry.visualHash !== undefined) {
      const dWords = parseHex64ToWords(entry.visualHash);
      if (dWords) {
        index.dHashHi[slot] = dWords[0];
        index.dHashLo[slot] = dWords[1];
        index.hasDHash[slot] = 1;
      } else {
        index.hasDHash[slot] = 0;
      }
    }
    if (entry.visualPHash !== undefined || entry.visualPHashFlip !== undefined) {
      const pWords = parseHex64ToWords(entry.visualPHash);
      const pFlipWords = parseHex64ToWords(entry.visualPHashFlip);
      if (pWords && pFlipWords) {
        index.pHashHi[slot] = pWords[0];
        index.pHashLo[slot] = pWords[1];
        index.pHashFlipHi[slot] = pFlipWords[0];
        index.pHashFlipLo[slot] = pFlipWords[1];
        index.hasPHash[slot] = 1;
      } else {
        index.hasPHash[slot] = 0;
      }
    }
    if (entry.visualCldL !== undefined) {
      const cldLBytes = decodeHexBytes(entry.visualCldL, 16);
      if (cldLBytes) {
        index.cldL.set(cldLBytes, slot * 16);
        index.hasCldL[slot] = 1;
      } else {
        index.hasCldL[slot] = 0;
      }
    }
    if (entry.visualCldAb !== undefined) {
      const cldAbBytes = decodeHexBytes(entry.visualCldAb, 32);
      if (cldAbBytes) {
        index.cldAb.set(cldAbBytes, slot * 32);
        index.hasCldAb[slot] = 1;
      } else {
        index.hasCldAb[slot] = 0;
      }
    }
    if (entry.visualMiniEhd !== undefined) {
      const ehdNibbles = decodeMiniEhdNibbles(entry.visualMiniEhd);
      if (ehdNibbles) {
        index.miniEhd.set(ehdNibbles, slot * 16);
        index.hasMiniEhd[slot] = 1;
      } else {
        index.hasMiniEhd[slot] = 0;
      }
    }
    if (entry.paletteVec !== undefined) {
      const palBytes = decodeHexBytes(entry.paletteVec, 20);
      if (palBytes) {
        index.paletteData.set(palBytes, slot * 20);
        index.hasPalette[slot] = 1;
      } else {
        index.hasPalette[slot] = 0;
      }
    }
    if (entry.semanticVec !== undefined && index.semanticVectors && index.hasSemantic && index.semanticDim > 0) {
      if (entry.semanticVec && entry.semanticVec.length === index.semanticDim) {
        index.semanticVectors.set(entry.semanticVec, slot * index.semanticDim);
        index.hasSemantic[slot] = 1;
      } else {
        index.hasSemantic[slot] = 0;
      }
    }
  }

  index.epoch = getCombinedSpaceEpoch(space);
}

function decodePaletteBytesInto(
  bytes: Uint8Array,
  byteOffset: number,
  out: Float32Array,
): number {
  let count = 0;
  let weightSum = 0;
  for (let i = 0; i < PALETTE_SLOT_COUNT; i += 1) {
    const off = byteOffset + i * 4;
    const qW = bytes[off + 3];
    if (qW <= 0) continue;
    const base = count * 4;
    out[base] = bytes[off] / 255;
    out[base + 1] = dequantizeOklabAb(bytes[off + 1]);
    out[base + 2] = dequantizeOklabAb(bytes[off + 2]);
    out[base + 3] = qW;
    weightSum += qW;
    count += 1;
  }
  if (count === 0 || weightSum <= 0) return 0;
  for (let i = 0; i < count; i += 1) {
    out[i * 4 + 3] /= weightSum;
  }
  return count;
}

const candPaletteScratch = new Float32Array(20);
const slotCandidateView: VisualCandidateView = {
  width: 0,
  height: 0,
  dominantHue: null,
  hasDHash: false,
  dHashHi: 0,
  dHashLo: 0,
  hasPHash: false,
  pHashHi: 0,
  pHashLo: 0,
  hasCldL: false,
  cldL: null,
  cldLOffset: 0,
  hasCldAb: false,
  cldAb: null,
  cldAbOffset: 0,
  hasMiniEhd: false,
  miniEhd: null,
  miniEhdOffset: 0,
  hasPalette: false,
  paletteBuf: candPaletteScratch,
  paletteCount: 0,
  hasSemantic: false,
  semanticVec: null,
  semanticOffset: 0,
  semanticDim: 0,
};

function encodePaletteBytesToHex(bytes: Uint8Array, byteOffset: number): string {
  let hex = '';
  for (let i = 0; i < 20; i += 1) {
    const value = bytes[byteOffset + i];
    hex += value < 16 ? `0${value.toString(16)}` : value.toString(16);
  }
  return hex;
}

function getSlotPaletteVec(index: SpaceFeatureIndex, slot: number): string | null {
  return index.hasPalette[slot] === 1
    ? encodePaletteBytesToHex(index.paletteData, slot * 20)
    : null;
}

function slotToDecodedCandidate(index: SpaceFeatureIndex, slot: number): DecodedSpatialCandidate {
  const hueVal = index.dominantHue[slot];
  const semanticVec =
    index.semanticDim > 0 &&
    index.semanticVectors &&
    index.hasSemantic &&
    index.hasSemantic[slot] === 1
      ? index.semanticVectors.subarray(slot * index.semanticDim, (slot + 1) * index.semanticDim)
      : null;
  return {
    id: index.ids[slot],
    mediaType: index.mediaTypes[slot] === 1 ? 'video' : 'image',
    width: index.widths[slot],
    height: index.heights[slot],
    visualHash: null,
    dominantHue: Number.isNaN(hueVal) ? null : hueVal,
    pHashHi: index.pHashHi[slot],
    pHashLo: index.pHashLo[slot],
    pHashFlipHi: index.pHashFlipHi[slot],
    pHashFlipLo: index.pHashFlipLo[slot],
    hasPHash: index.hasPHash[slot] === 1,
    cldL: index.hasCldL[slot] === 1 ? index.cldL.subarray(slot * 16, slot * 16 + 16) : null,
    cldAb: index.hasCldAb[slot] === 1 ? index.cldAb.subarray(slot * 32, slot * 32 + 32) : null,
    miniEhd: index.hasMiniEhd[slot] === 1 ? index.miniEhd.subarray(slot * 16, slot * 16 + 16) : null,
    paletteVec: getSlotPaletteVec(index, slot),
    semanticVec,
  };
}

function buildSeedFromInputAndIndex(
  seedInput: Pick<
    ImageListItem,
    | 'id'
    | 'mediaType'
    | 'width'
    | 'height'
    | 'visualHash'
    | 'dominantHue'
    | 'visualPHash'
    | 'visualPHashFlip'
    | 'visualCldL'
    | 'visualCldAb'
    | 'visualMiniEhd'
    | 'paletteVec'
  > & { semanticVec?: Float32Array | null },
  index: SpaceFeatureIndex,
): DecodedSpatialCandidate {
  const slot = index.byId.get(seedInput.id);
  const indexedSemantic =
    slot !== undefined &&
    index.semanticDim > 0 &&
    index.semanticVectors &&
    index.hasSemantic &&
    index.hasSemantic[slot] === 1
      ? index.semanticVectors.subarray(slot * index.semanticDim, (slot + 1) * index.semanticDim)
      : null;
  const resolvedSemantic = seedInput.semanticVec ?? indexedSemantic;
  const pWords = parseHex64ToWords(seedInput.visualPHash);
  const pFlipWords = parseHex64ToWords(seedInput.visualPHashFlip);
  const cldL = decodeHexBytes(seedInput.visualCldL, 16);
  const cldAb = decodeHexBytes(seedInput.visualCldAb, 32);
  const miniEhd = decodeMiniEhdNibbles(seedInput.visualMiniEhd);

  if (pWords && pFlipWords) {
    return {
      id: seedInput.id,
      mediaType: seedInput.mediaType ?? 'image',
      width: seedInput.width ?? (slot !== undefined ? index.widths[slot] : 0),
      height: seedInput.height ?? (slot !== undefined ? index.heights[slot] : 0),
      visualHash: seedInput.visualHash ?? null,
      dominantHue: seedInput.dominantHue ?? null,
      pHashHi: pWords[0],
      pHashLo: pWords[1],
      pHashFlipHi: pFlipWords[0],
      pHashFlipLo: pFlipWords[1],
      hasPHash: true,
      cldL,
      cldAb,
      miniEhd,
      paletteVec: seedInput.paletteVec ?? (slot !== undefined ? getSlotPaletteVec(index, slot) : null),
      semanticVec: resolvedSemantic,
    };
  }

  if (slot !== undefined) {
    const indexed = slotToDecodedCandidate(index, slot);
    return {
      ...indexed,
      visualHash: seedInput.visualHash ?? null,
      dominantHue: seedInput.dominantHue ?? indexed.dominantHue,
      paletteVec: seedInput.paletteVec ?? indexed.paletteVec,
      semanticVec: resolvedSemantic,
    };
  }

  return {
    id: seedInput.id,
    mediaType: seedInput.mediaType ?? 'image',
    width: seedInput.width ?? 0,
    height: seedInput.height ?? 0,
    visualHash: seedInput.visualHash ?? null,
    dominantHue: seedInput.dominantHue ?? null,
    pHashHi: 0,
    pHashLo: 0,
    pHashFlipHi: 0,
    pHashFlipLo: 0,
    hasPHash: false,
    cldL,
    cldAb,
    miniEhd,
    paletteVec: seedInput.paletteVec ?? null,
    semanticVec: resolvedSemantic,
  };
}

/**
 * Fast zero-allocation visual similarity scoring using space-isolated TypedArrays.
 * Evaluates full candidate pool (no discrete hue-bucket coarse pruning that breaks complementary mode),
 * applies two-stage Tag Jaccard refinement on Top-300 candidates, and backfills scarce results
 * smoothly from [softFloor, minThreshold) while preserving achromatic/chromatic safety gates.
 */
export async function rankSimilarVisualMatches(
  db: SQLiteDatabase,
  seedInput: Pick<
    ImageListItem,
    | 'id'
    | 'mediaType'
    | 'width'
    | 'height'
    | 'visualHash'
    | 'dominantHue'
    | 'visualPHash'
    | 'visualPHashFlip'
    | 'visualCldL'
    | 'visualCldAb'
    | 'visualMiniEhd'
    | 'paletteVec'
  > & { semanticVec?: Float32Array | null },
  allowedCandidateIds: Set<number> | null,
  options?: {
    mode?: VisualSimilarityMode;
    paletteToneVariant?: PaletteToneVariant;
    limit?: number;
  },
): Promise<VisualSimilarityMatch[]> {
  const mode = options?.mode ?? 'balanced';
  const paletteToneVariant = options?.paletteToneVariant ?? 'similar';
  const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 80)));

  const index = await getOrBuildSpaceIndex(db);
  const seedDecoded = buildSeedFromInputAndIndex(seedInput, index);
  const seedCtx = buildSeedScoringContext(seedDecoded, mode, paletteToneVariant);
  const modeSpec = getVisualSimilarityModeSpec(mode);
  const profile = modeSpec.weights;
  const softOptions = { useSoftFloor: true } as const;

  // Zero-allocation scan over TypedArrays using shared scoreVisualDescriptorsCore
  const scored: Array<{
    slot: number;
    id: number;
    parts: VisualCoreScoreParts;
    coreScore: number;
  }> = [];

  for (let slot = 0; slot < index.count; slot += 1) {
    const id = index.ids[slot];
    if (id === seedCtx.id) continue;
    if (allowedCandidateIds && !allowedCandidateIds.has(id)) continue;
    if (!modeSpec.allowVideo && index.mediaTypes[slot] !== 0) continue;

    const hueVal = index.dominantHue[slot];
    const candHue = Number.isNaN(hueVal) ? null : hueVal;
    const hasSemanticSlot =
      index.semanticDim > 0 && index.hasSemantic !== null && index.hasSemantic[slot] === 1;
    if (
      candHue === -2 &&
      index.hasPHash[slot] === 0 &&
      index.hasDHash[slot] === 0 &&
      !hasSemanticSlot
    ) {
      continue;
    }

    slotCandidateView.width = index.widths[slot];
    slotCandidateView.height = index.heights[slot];
    slotCandidateView.dominantHue = candHue;
    slotCandidateView.hasDHash = index.hasDHash[slot] === 1;
    slotCandidateView.dHashHi = index.dHashHi[slot];
    slotCandidateView.dHashLo = index.dHashLo[slot];
    slotCandidateView.hasPHash = index.hasPHash[slot] === 1;
    slotCandidateView.pHashHi = index.pHashHi[slot];
    slotCandidateView.pHashLo = index.pHashLo[slot];
    slotCandidateView.hasCldL = index.hasCldL[slot] === 1;
    slotCandidateView.cldL = index.hasCldL[slot] === 1 ? index.cldL : null;
    slotCandidateView.cldLOffset = slot * 16;
    slotCandidateView.hasCldAb = index.hasCldAb[slot] === 1;
    slotCandidateView.cldAb = index.hasCldAb[slot] === 1 ? index.cldAb : null;
    slotCandidateView.cldAbOffset = slot * 32;
    slotCandidateView.hasMiniEhd = index.hasMiniEhd[slot] === 1;
    slotCandidateView.miniEhd = index.hasMiniEhd[slot] === 1 ? index.miniEhd : null;
    slotCandidateView.miniEhdOffset = slot * 16;
    const candCount =
      profile.palette > 0 && (seedCtx.paletteCount > 0 || modeSpec.enforceChromaticParity) && index.hasPalette[slot] === 1
        ? decodePaletteBytesInto(index.paletteData, slot * 20, candPaletteScratch)
        : 0;
    slotCandidateView.hasPalette = candCount > 0;
    slotCandidateView.paletteCount = candCount;
    slotCandidateView.hasSemantic = hasSemanticSlot;
    slotCandidateView.semanticVec = hasSemanticSlot ? index.semanticVectors : null;
    slotCandidateView.semanticOffset = hasSemanticSlot ? slot * index.semanticDim : 0;
    slotCandidateView.semanticDim = hasSemanticSlot ? index.semanticDim : 0;

    const parts = scoreVisualDescriptorsCore(
      seedCtx,
      slotCandidateView,
      mode,
      paletteToneVariant,
      softOptions,
    );
    if (parts) {
      scored.push({
        slot,
        id,
        parts,
        coreScore: parts.coreWeightedSum / parts.coreActiveWeight,
      });
    }
  }

  scored.sort((a, b) => b.coreScore - a.coreScore || b.id - a.id);

  // Two-stage Tag Jaccard refinement strictly on Top-300 visual matches
  const rerankPool = scored.slice(0, TAG_RERANK_TOP_K);
  let seedTags: Set<number> | null = null;
  let tagsByAsset: Map<number, Set<number>> | null = null;
  if (profile.tag > 0 && rerankPool.length > 0) {
    const queryIds = [seedCtx.id, ...rerankPool.map((m) => m.id)];
    const tagIn = buildSafeSqliteInClause('imageAssetId', queryIds, { numeric: true });
    const tagRows = await db.getAllAsync<{ imageAssetId: number; tagId: number }>(
      `SELECT imageAssetId, tagId FROM image_tags WHERE ${tagIn.clause}`,
      ...tagIn.values,
    );
    seedTags = new Set<number>();
    tagsByAsset = new Map<number, Set<number>>();
    for (const row of tagRows) {
      if (row.imageAssetId === seedCtx.id) {
        seedTags.add(row.tagId);
      } else {
        let set = tagsByAsset.get(row.imageAssetId);
        if (!set) {
          set = new Set<number>();
          tagsByAsset.set(row.imageAssetId, set);
        }
        set.add(row.tagId);
      }
    }
  }

  const primaryMatches: VisualSimilarityMatch[] = [];
  const softMatches: VisualSimilarityMatch[] = [];
  for (const item of rerankPool) {
    let jaccard = 0;
    if (seedTags && seedTags.size > 0 && tagsByAsset) {
      const candTags = tagsByAsset.get(item.id);
      if (candTags && candTags.size > 0) {
        let inter = 0;
        for (const t of seedTags) {
          if (candTags.has(t)) inter += 1;
        }
        if (inter > 0) {
          jaccard = inter / (seedTags.size + candTags.size - inter);
        }
      }
    }
    const finalized = finalizeTagRerankedScore(item.parts, mode, jaccard, softOptions);
    if (!finalized) continue;
    const match: VisualSimilarityMatch = {
      id: item.id,
      score: finalized.score,
      reason: finalized.reason,
      flipped: finalized.flipped,
    };
    if (finalized.tier === 'primary') {
      primaryMatches.push(match);
    } else {
      softMatches.push(match);
    }
  }

  primaryMatches.sort((a, b) => b.score - a.score || b.id - a.id);
  let finalNeighbors: VisualSimilarityMatch[];
  const softTarget = Math.min(limit, profile.softRecallTarget);
  if (primaryMatches.length >= softTarget || softMatches.length === 0) {
    finalNeighbors = primaryMatches.slice(0, limit);
  } else {
    softMatches.sort((a, b) => b.score - a.score || b.id - a.id);
    const needed = softTarget - primaryMatches.length;
    finalNeighbors = [...primaryMatches, ...softMatches.slice(0, needed)];
  }
  if (!allowedCandidateIds || allowedCandidateIds.has(seedCtx.id)) {
    return [
      { id: seedCtx.id, score: 1, reason: 'balanced', flipped: false },
      ...finalNeighbors,
    ];
  }
  return finalNeighbors;
}

export interface RankedRecipePaletteResult {
  ids: number[];
  exactCount: number;
  fallbackCount: number;
}

const RECIPE_SOFT_FALLBACK_MIN_TARGET = 18;

/**
 * Weighted multi-color recipe lookup with Tier-1 exact + Tier-2 high-weight partial soft fallback.
 * - Full matches always rank first by weighted OKLab distance + area proportion deviation.
 * - When a 2-3 color recipe yields fewer than 18 full matches (including 0), gracefully appends
 *   the closest high-weight partial matches so users never hit an abrupt empty screen.
 */
export async function rankRecipePaletteMatchesDetailed(
  db: SQLiteDatabase,
  targets: ReadonlyArray<OklabWeightedTarget>,
  allowedCandidateIds: Set<number> | null,
  limit = 160,
): Promise<RankedRecipePaletteResult> {
  if (targets.length === 0) {
    return { ids: [], exactCount: 0, fallbackCount: 0 };
  }
  const index = await getOrBuildSpaceIndex(db);
  const exactMatches: Array<{ id: number; score: number }> = [];
  const partialMatches: Array<{ id: number; matchedWeightSum: number; score: number }> = [];
  const hasExplicitWeights = targets.some((t) => typeof t.weight === 'number' && Number.isFinite(t.weight));

  for (let slot = 0; slot < index.count; slot += 1) {
    if (index.hasPalette[slot] !== 1) continue;
    const id = index.ids[slot];
    if (allowedCandidateIds && !allowedCandidateIds.has(id)) continue;

    const candCount = decodePaletteBytesInto(index.paletteData, slot * 20, candPaletteScratch);
    if (candCount <= 0) continue;

    if (!hasExplicitWeights && targets.length === 1) {
      const worstDist = computeRecipePaletteDistance(
        targets,
        candPaletteScratch,
        candCount,
        RECIPE_MIN_WEIGHT,
      );
      if (worstDist <= RECIPE_MAX_DELTA_E) {
        exactMatches.push({ id, score: worstDist });
      }
      continue;
    }

    const evaluated = evaluateWeightedRecipeMatch(targets, candPaletteScratch, candCount, {
      maxDeltaE: Math.max(RECIPE_MAX_DELTA_E, 0.16),
      minCandidateWeight: 0.06,
    });
    if (!evaluated) continue;

    if (evaluated.isFullMatch) {
      exactMatches.push({ id, score: evaluated.score });
    } else if (targets.length >= 2) {
      partialMatches.push({
        id,
        matchedWeightSum: evaluated.matchedWeightSum,
        score: evaluated.score,
      });
    }
  }

  exactMatches.sort((a, b) => a.score - b.score || b.id - a.id);
  const safeLimit = Math.max(1, limit);

  if (exactMatches.length >= Math.min(safeLimit, RECIPE_SOFT_FALLBACK_MIN_TARGET) || partialMatches.length === 0) {
    const sliced = exactMatches.slice(0, safeLimit);
    return {
      ids: sliced.map((m) => m.id),
      exactCount: sliced.length,
      fallbackCount: 0,
    };
  }

  partialMatches.sort(
    (a, b) => b.matchedWeightSum - a.matchedWeightSum || a.score - b.score || b.id - a.id,
  );
  const desiredFallback = Math.min(
    safeLimit - exactMatches.length,
    Math.max(24, RECIPE_SOFT_FALLBACK_MIN_TARGET - exactMatches.length),
  );
  const chosenPartial = desiredFallback > 0 ? partialMatches.slice(0, desiredFallback) : [];

  return {
    ids: [...exactMatches.map((m) => m.id), ...chosenPartial.map((m) => m.id)],
    exactCount: exactMatches.length,
    fallbackCount: chosenPartial.length,
  };
}

/**
 * Multi-color recipe lookup over the space-isolated memory index.
 * Backwards-compatible wrapper returning ranked IDs.
 */
export async function rankRecipePaletteMatches(
  db: SQLiteDatabase,
  targets: ReadonlyArray<OklabWeightedTarget>,
  allowedCandidateIds: Set<number> | null,
  limit = 160,
): Promise<number[]> {
  const result = await rankRecipePaletteMatchesDetailed(db, targets, allowedCandidateIds, limit);
  return result.ids;
}
