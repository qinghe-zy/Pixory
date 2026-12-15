import type { SQLiteDatabase } from 'expo-sqlite';

import type { ImageListItem, PixorySpace } from '../database';
import {
  decodeMiniEhdNibbles,
  parseHex64ToWords,
} from '../utils/visualSimilarity';

export type DiptychChapterMode = 'composition' | 'complementary' | 'darkroom';

export interface DiptychCandidate extends ImageListItem {
  dominantOkHue?: number | null;
  dominantHue?: number | null;
  dominantS?: number | null;
  dominantL?: number | null;
  visualPHash?: string | null;
  visualPHashFlip?: string | null;
  visualMiniEhd?: string | null;
}

export interface DiptychPairSpread {
  id: string;
  mode: 'composition' | 'complementary';
  left: DiptychCandidate;
  right: DiptychCandidate;
  score: number;
  matchPercent?: number;
  isMirror?: boolean;
  hueDeltaDeg?: number;
  isCrossIp: boolean;
  daysApart: number;
  archivalCaption: string;
}

export interface DarkroomArchiveSpread {
  id: string;
  mode: 'darkroom';
  image: DiptychCandidate;
  daysDormant: number;
  archivalCaption: string;
}

export interface DiptychCollectionBundle {
  composition: DiptychPairSpread[];
  complementary: DiptychPairSpread[];
  darkroom: DarkroomArchiveSpread[];
}

function popcount32(x: number): number {
  let v = x >>> 0;
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function hamming64(aHi: number, aLo: number, bHi: number, bLo: number): number {
  return popcount32(aHi ^ bHi) + popcount32(aLo ^ bLo);
}

function computeDaysBetween(isoA?: string | null, isoB?: string | null): number {
  const tA = isoA ? Date.parse(isoA) : Number.NaN;
  const tB = isoB ? Date.parse(isoB) : Number.NaN;
  if (!Number.isFinite(tA) || !Number.isFinite(tB)) return 0;
  return Math.max(0, Math.round(Math.abs(tA - tB) / 86_400_000));
}

function computeHueDeltaDeg(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function formatYearMonth(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}.${m}`;
}

/**
 * Pure algorithm: finds striking composition / mirror twin pairs across the archive,
 * prioritizing cross-IP matches using 63-bit pHash (with mirror flip) & Mini-EHD.
 */
export function buildCompositionDiptychs(
  candidates: readonly DiptychCandidate[],
  maxSpreads = 16,
): DiptychPairSpread[] {
  if (candidates.length < 2) return [];

  const prepared = candidates
    .filter((c) => c.mediaType !== 'video')
    .map((item) => {
      const p = parseHex64ToWords(item.visualPHash ?? item.visualHash);
      const pf = parseHex64ToWords(item.visualPHashFlip);
      const ehd = decodeMiniEhdNibbles(item.visualMiniEhd);
      const aspect = item.width > 0 && item.height > 0 ? item.width / item.height : 1;
      return { item, p, pf, ehd, aspect };
    })
    .filter((entry) => entry.p !== null || entry.ehd !== null);

  if (prepared.length < 2) return [];

  const scoredPairs: DiptychPairSpread[] = [];
  const cap = Math.min(prepared.length, 160);

  for (let i = 0; i < cap; i += 1) {
    const a = prepared[i];
    for (let j = i + 1; j < cap; j += 1) {
      const b = prepared[j];

      // Skip near-identical aspect extremes
      const aspectRatioDiff = Math.max(a.aspect, b.aspect) / Math.max(0.01, Math.min(a.aspect, b.aspect));
      if (aspectRatioDiff > 2.2) continue;

      let pScore = 0;
      let isMirror = false;
      if (a.p && b.p) {
        const directDist = hamming64(a.p[0], a.p[1], b.p[0], b.p[1]);
        let bestDist = directDist;
        if (b.pf) {
          const flipDist = hamming64(a.p[0], a.p[1], b.pf[0], b.pf[1]);
          if (flipDist + 2 < directDist) {
            bestDist = flipDist;
            isMirror = true;
          }
        }
        // Reject exact duplicates (distance <= 2) so Diptych surfaces creative resonance, not duplicates
        if (bestDist <= 2 && a.item.ipId === b.item.ipId) continue;
        pScore = Math.max(0, 1 - bestDist / 32);
      }

      let ehdScore = 0;
      if (a.ehd && b.ehd) {
        let l1 = 0;
        for (let k = 0; k < 16; k += 1) {
          l1 += Math.abs(a.ehd[k] - b.ehd[k]);
        }
        ehdScore = Math.max(0, 1 - l1 / 120);
      }

      const rawScore = a.p && b.p && a.ehd && b.ehd ? pScore * 0.68 + ehdScore * 0.32 : Math.max(pScore, ehdScore);
      if (rawScore < 0.42) continue;

      const isCrossIp = a.item.ipId !== b.item.ipId;
      const finalScore = rawScore + (isCrossIp ? 0.14 : 0) + (isMirror ? 0.04 : 0);
      const matchPercent = Math.min(99, Math.max(52, Math.round(rawScore * 100)));
      const daysApart = computeDaysBetween(a.item.createdAt, b.item.createdAt);

      const parts = [
        `Δ ${isMirror ? '镜像构图' : '构图匹配'} ${matchPercent}%`,
        isCrossIp ? '跨 IP' : null,
        daysApart > 0 ? `相隔 ${daysApart} 天` : null,
      ].filter(Boolean);

      scoredPairs.push({
        id: `comp-${a.item.id}-${b.item.id}`,
        mode: 'composition',
        left: a.item,
        right: b.item,
        score: finalScore,
        matchPercent,
        isMirror,
        isCrossIp,
        daysApart,
        archivalCaption: parts.join(' · '),
      });
    }
  }

  scoredPairs.sort((a, b) => b.score - a.score);

  // Deduplicate so each artwork appears at most once across the deck
  const usedIds = new Set<number>();
  const picked: DiptychPairSpread[] = [];
  for (const spread of scoredPairs) {
    if (usedIds.has(spread.left.id) || usedIds.has(spread.right.id)) continue;
    usedIds.add(spread.left.id);
    usedIds.add(spread.right.id);
    picked.push(spread);
    if (picked.length >= maxSpreads) break;
  }
  return picked;
}

/**
 * Pure algorithm: pairs chromatic artworks with perceptual complementary hue separation (~180° in OKLCh).
 */
export function buildComplementaryDiptychs(
  candidates: readonly DiptychCandidate[],
  maxSpreads = 16,
): DiptychPairSpread[] {
  if (candidates.length < 2) return [];

  const chromatic = candidates
    .filter((c) => {
      if (c.mediaType === 'video') return false;
      const hue = c.dominantOkHue ?? c.dominantHue;
      if (hue == null || !Number.isFinite(hue)) return false;
      const sat = c.dominantS ?? 0.45;
      return sat >= 0.2;
    })
    .slice(0, 160);

  if (chromatic.length < 2) return [];

  const scored: DiptychPairSpread[] = [];
  for (let i = 0; i < chromatic.length; i += 1) {
    const a = chromatic[i];
    const hA = (a.dominantOkHue ?? a.dominantHue)!;
    const lA = a.dominantL ?? 0.55;

    for (let j = i + 1; j < chromatic.length; j += 1) {
      const b = chromatic[j];
      const hB = (b.dominantOkHue ?? b.dominantHue)!;
      const delta = computeHueDeltaDeg(hA, hB);
      if (delta < 152 || delta > 208) continue;

      const lB = b.dominantL ?? 0.55;
      const complementScore = 1 - Math.abs(180 - delta) / 28;
      const lumHarmony = 1 - Math.min(1, Math.abs(lA - lB) * 1.4);
      const isCrossIp = a.ipId !== b.ipId;
      const finalScore = complementScore * 0.72 + lumHarmony * 0.28 + (isCrossIp ? 0.14 : 0);
      const roundedDeg = Math.round(delta);
      const daysApart = computeDaysBetween(a.createdAt, b.createdAt);

      const hexPair =
        a.dominantHex && b.dominantHex ? `${a.dominantHex} / ${b.dominantHex}` : null;
      const parts = [
        `Δ 互补色差 ${roundedDeg}°`,
        isCrossIp ? '跨 IP' : null,
        hexPair,
      ].filter(Boolean);

      scored.push({
        id: `chroma-${a.id}-${b.id}`,
        mode: 'complementary',
        left: a,
        right: b,
        score: finalScore,
        hueDeltaDeg: roundedDeg,
        isCrossIp,
        daysApart,
        archivalCaption: parts.join(' · '),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const usedIds = new Set<number>();
  const picked: DiptychPairSpread[] = [];
  for (const spread of scored) {
    if (usedIds.has(spread.left.id) || usedIds.has(spread.right.id)) continue;
    usedIds.add(spread.left.id);
    usedIds.add(spread.right.id);
    picked.push(spread);
    if (picked.length >= maxSpreads) break;
  }
  return picked;
}

/**
 * Pure algorithm: curates dormant archive works for quiet 1.2s silver-gelatin darkroom develop.
 */
export function buildDarkroomArchiveSpreads(
  candidates: readonly DiptychCandidate[],
  nowMs = Date.now(),
  maxSpreads = 18,
): DarkroomArchiveSpread[] {
  const images = candidates.filter((c) => c.mediaType !== 'video');
  if (images.length === 0) return [];

  const ranked = images
    .map((image) => {
      const refIso = image.lastViewedAt || image.createdAt;
      const refMs = refIso ? Date.parse(refIso) : nowMs;
      const daysDormant = Number.isFinite(refMs)
        ? Math.max(0, Math.floor((nowMs - refMs) / 86_400_000))
        : 0;
      const favBoost = image.isFavorite ? 20 : 0;
      return { image, daysDormant, rankScore: daysDormant + favBoost };
    })
    .sort((a, b) => b.rankScore - a.rankScore);

  return ranked.slice(0, maxSpreads).map(({ image, daysDormant }) => {
    const ym = formatYearMonth(image.createdAt);
    const parts = [
      daysDormant > 0 ? `封存 ${daysDormant} 天` : '暗房显影',
      ym || null,
      `${image.width}×${image.height}`,
    ].filter(Boolean);

    return {
      id: `darkroom-${image.id}`,
      mode: 'darkroom',
      image,
      daysDormant,
      archivalCaption: parts.join(' · '),
    };
  });
}

/**
 * Loads space-isolated image candidates from SQLite and builds the three quiet Diptych chapters.
 */
export async function loadDiptychCollection(
  db: SQLiteDatabase,
  options: { space: PixorySpace; ipId?: number | null },
): Promise<DiptychCollectionBundle> {
  const hasIpScope = options.ipId != null && Number.isInteger(options.ipId);
  const whereIp = hasIpScope ? 'AND image_assets.ipId = ?' : '';
  const params: Array<number> = hasIpScope ? [options.ipId!] : [];

  let rows: DiptychCandidate[] = [];
  try {
    rows = await db.getAllAsync<DiptychCandidate>(
      `
        SELECT
          image_assets.id,
          image_assets.ipId,
          image_assets.groupId,
          image_assets.mediaType,
          image_assets.originalFileUri,
          image_assets.thumbnailFileUri,
          image_assets.originalFilename,
          image_assets.internalFilename,
          image_assets.width,
          image_assets.height,
          image_assets.mimeType,
          image_assets.fileSize,
          image_assets.durationMs,
          image_assets.isFavorite,
          image_assets.note,
          image_assets.dominantHex,
          image_assets.dominantHue,
          image_assets.dominantOkHue,
          image_assets.dominantS,
          image_assets.dominantL,
          image_assets.paletteJson,
          image_assets.visualHash,
          image_assets.visualPHash,
          image_assets.visualPHashFlip,
          image_assets.visualMiniEhd,
          image_assets.deletedAt,
          image_assets.createdAt,
          image_assets.updatedAt,
          image_assets.lastViewedAt,
          ips.name AS ipName
        FROM image_assets
        INNER JOIN ips ON ips.id = image_assets.ipId AND ips.deletedAt IS NULL
        WHERE image_assets.deletedAt IS NULL
          AND image_assets.mediaType = 'image'
          ${whereIp}
        ORDER BY image_assets.isFavorite DESC, image_assets.updatedAt DESC, image_assets.id DESC
        LIMIT 220
      `,
      ...params,
    );
  } catch {
    // Fallback query if older schema lacks V82 columns
    rows = await db.getAllAsync<DiptychCandidate>(
      `
        SELECT
          image_assets.id,
          image_assets.ipId,
          image_assets.groupId,
          image_assets.mediaType,
          image_assets.originalFileUri,
          image_assets.thumbnailFileUri,
          image_assets.originalFilename,
          image_assets.internalFilename,
          image_assets.width,
          image_assets.height,
          image_assets.mimeType,
          image_assets.fileSize,
          image_assets.durationMs,
          image_assets.isFavorite,
          image_assets.note,
          image_assets.dominantHex,
          image_assets.dominantHue,
          image_assets.paletteJson,
          image_assets.visualHash,
          image_assets.deletedAt,
          image_assets.createdAt,
          image_assets.updatedAt,
          image_assets.lastViewedAt,
          ips.name AS ipName
        FROM image_assets
        INNER JOIN ips ON ips.id = image_assets.ipId AND ips.deletedAt IS NULL
        WHERE image_assets.deletedAt IS NULL
          AND image_assets.mediaType = 'image'
          ${whereIp}
        ORDER BY image_assets.isFavorite DESC, image_assets.updatedAt DESC, image_assets.id DESC
        LIMIT 220
      `,
      ...params,
    );
  }

  const normalized = rows.map((row) => ({
    ...row,
    ipName: row.ipName ?? '',
    isFavorite: Boolean(row.isFavorite),
    tagNames: [],
    groupNames: [],
  }));

  return {
    composition: buildCompositionDiptychs(normalized, 16),
    complementary: buildComplementaryDiptychs(normalized, 16),
    darkroom: buildDarkroomArchiveSpreads(normalized, Date.now(), 18),
  };
}
