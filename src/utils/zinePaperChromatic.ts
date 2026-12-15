/**
 * Pure deterministic chromatic multi-paper assignment & pool state engine for Zine Monograph Reader.
 *
 * Architectural invariants (zero React Native imports — fully unit-testable in Node):
 * 1. Curated 10-paper archival palette; outer bottom bar exposes only warm / cool / obsidian beside
 *    the dynamic chromatic orb, while all 10 papers live inside the chromatic swatch card.
 * 2. Unset default selection is `'chromatic'` with default pool `['warm', 'cool', 'obsidian']`.
 * 3. Clearing the pool to 0 items silently falls back to `'cool'` (冷白卡 / 冷棉纸); keeping 1 item
 *    remains in `'chromatic'` without altering the chromatic orb's appearance.
 * 4. Every page receives a pre-bound paper finish for the reading session so adjacent pages never
 *    repeat consecutively (when pool >= 2) and incoming pages NEVER jump color mid-turn.
 */

import { createSeededRng } from './zineCurationEngine';
import type { ZinePage, ZinePaperFinish, ZinePaperSelection } from './zineLayoutEngine';

/** All 10 curated museum archival paper finishes (rendered in 2-column × 5-row swatch grid). */
export const ZINE_ALL_PAPER_FINISHES: ReadonlyArray<ZinePaperFinish> = [
  'warm',
  'cool',
  'blush',
  'ochre',
  'sage',
  'mist',
  'linen',
  'forest',
  'dusk',
  'obsidian',
];

/** Minimalist 3 quick-switch finishes shown on the outer bottom bar beside the chromatic orb. */
export const ZINE_OUTER_BAR_PAPER_FINISHES: ReadonlyArray<ZinePaperFinish> = [
  'warm',
  'cool',
  'obsidian',
];

/** Default multi-paper pool when the user has not customized any selection yet. */
export const DEFAULT_ZINE_CHROMATIC_POOL: ReadonlyArray<ZinePaperFinish> = [
  'warm',
  'cool',
  'obsidian',
];

/** Silent fallback finish when the user unchecks all items in the chromatic swatch card. */
export const EMPTY_POOL_FALLBACK_FINISH: ZinePaperFinish = 'cool';

const ALL_FINISH_SET = new Set<string>(ZINE_ALL_PAPER_FINISHES);

export function isZinePaperFinish(value: unknown): value is ZinePaperFinish {
  return typeof value === 'string' && ALL_FINISH_SET.has(value);
}

export function normalizeZinePaperSelection(raw: unknown): ZinePaperSelection {
  if (raw === 'chromatic') return 'chromatic';
  if (isZinePaperFinish(raw)) return raw;
  return 'chromatic';
}

/**
 * Normalizes a persisted chromatic pool:
 * - `undefined` / non-array (never customized) -> returns default 3-paper pool (`warm`, `cool`, `obsidian`).
 * - Explicit array (including `[]` after user cleared all) -> deduplicated & ordered along curated order.
 */
export function normalizeZineChromaticPool(raw: unknown): ZinePaperFinish[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_ZINE_CHROMATIC_POOL];
  }
  const seen = new Set<ZinePaperFinish>();
  for (const item of raw) {
    if (isZinePaperFinish(item)) {
      seen.add(item);
    }
  }
  return ZINE_ALL_PAPER_FINISHES.filter((finish) => seen.has(finish));
}

export interface ChromaticPoolToggleResult {
  nextPool: ZinePaperFinish[];
  nextSelection: ZinePaperSelection;
}

/**
 * Toggles a single paper finish inside the chromatic pool:
 * - Adding an unselected color selects it and activates `'chromatic'`.
 * - Removing a selected color keeps `'chromatic'` while >= 1 color remains.
 * - Removing the last remaining color (0 selected) silently switches selection to `'cool'`.
 */
export function applyChromaticPoolToggle(
  currentPool: ReadonlyArray<ZinePaperFinish>,
  finish: ZinePaperFinish,
): ChromaticPoolToggleResult {
  const nextSet = new Set<ZinePaperFinish>(currentPool);
  if (nextSet.has(finish)) {
    nextSet.delete(finish);
  } else {
    nextSet.add(finish);
  }
  const nextPool = ZINE_ALL_PAPER_FINISHES.filter((item) => nextSet.has(item));
  return {
    nextPool,
    nextSelection: nextPool.length > 0 ? 'chromatic' : EMPTY_POOL_FALLBACK_FINISH,
  };
}

/**
 * Resolves the pool to activate when the user taps the chromatic orb while not currently in chromatic mode:
 * preserves their existing custom selection if non-empty, otherwise restores the default 3-color pool.
 */
export function resolveChromaticEntryPool(
  currentPool: ReadonlyArray<ZinePaperFinish>,
): ZinePaperFinish[] {
  const valid = normalizeZineChromaticPool(currentPool);
  return valid.length > 0 ? valid : [...DEFAULT_ZINE_CHROMATIC_POOL];
}

function hashStringSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface ZinePageMoodProfile {
  /** OKLab lightness in [0, 1] */
  avgL: number;
  /** OKLab red-green axis */
  avgA: number;
  /** OKLab yellow-blue axis (>0 warm, <0 cool) */
  avgB: number;
  /** OKLCh chroma */
  avgC: number;
}

interface PaperToneAnchor {
  isDark: boolean;
  /** Warmth bias: +1 warm, -1 cool, 0 neutral */
  warmth: number;
  /** Paper saturation: 0 neutral, 1 tinted */
  tinted: number;
}

const PAPER_TONE_ANCHORS: Record<ZinePaperFinish, PaperToneAnchor> = {
  warm: { isDark: false, warmth: 0.45, tinted: 0.25 },
  cool: { isDark: false, warmth: -0.25, tinted: 0.1 },
  blush: { isDark: false, warmth: 0.75, tinted: 0.7 },
  ochre: { isDark: false, warmth: 0.9, tinted: 0.75 },
  sage: { isDark: false, warmth: -0.35, tinted: 0.65 },
  mist: { isDark: false, warmth: -0.8, tinted: 0.68 },
  linen: { isDark: false, warmth: 0.35, tinted: 0.4 },
  forest: { isDark: true, warmth: -0.3, tinted: 0.6 },
  dusk: { isDark: true, warmth: -0.7, tinted: 0.6 },
  obsidian: { isDark: true, warmth: 0, tinted: 0.05 },
};

/**
 * Computes a soft harmony preference score in [0, 1] between an archival paper finish
 * and the spread's dominant OKLab mood profile. Used to bias bag-shuffle picks without
 * ever breaking bag coverage or anti-consecutive-repeat guarantees.
 */
export function scorePaperMoodHarmony(
  finish: ZinePaperFinish,
  mood: ZinePageMoodProfile | undefined,
): number {
  if (!mood) return 0.5;
  const paper = PAPER_TONE_ANCHORS[finish];
  let score = 0.5;

  // Luminance resonance: dark nocturnal frames look dramatic on dark papers; airy bright frames shine on light papers
  if (mood.avgL < 0.38) {
    score += paper.isDark ? 0.3 : -0.05;
  } else if (mood.avgL > 0.66) {
    score += paper.isDark ? -0.1 : 0.22;
  }

  // Warmth alignment along OKLab b/a axis
  const artWarmth = Math.max(-1, Math.min(1, (mood.avgB * 4.5 + mood.avgA * 2.2)));
  score += artWarmth * paper.warmth * 0.22;

  // Very vivid artworks stay calmer on lower-tint neutral papers
  if (mood.avgC > 0.13) {
    score += (1 - paper.tinted) * 0.14;
  } else if (mood.avgC < 0.05) {
    // Low-chroma / monochrome artworks benefit from subtle tinted museum papers
    score += paper.tinted * 0.12;
  }

  return Math.max(0, Math.min(1, score));
}

export interface AssignZinePapersOptions {
  prevMap?: Readonly<Record<string, ZinePaperFinish>>;
  /**
   * When true (e.g. user added/removed colors in the swatch card mid-session),
   * ONLY lock `anchorPageId` (if still valid) to avoid flashing the currently visible spread,
   * while freshly redistributing all other pages across the full updated pool so newly added
   * colors appear immediately on the very next page turn.
   */
  redistributeOthers?: boolean;
  anchorPageId?: string | null;
  /** Optional per-page OKLab mood profiles for soft artwork-to-paper resonance. */
  pageMoods?: Readonly<Record<string, ZinePageMoodProfile>>;
}

/**
 * Pre-assigns a fixed archival paper finish to every page in the Zine book for the current session.
 * - Uses bag-shuffled rounds with strict anti-consecutive-repeat guarantee whenever `pool.length >= 2`.
 * - Supports full-map preservation (template cycle / resume) OR anchor-only preservation (live pool edit).
 */
export function assignZineBookPagePapers(
  pages: ReadonlyArray<Pick<ZinePage, 'pageId'>>,
  pool: ReadonlyArray<ZinePaperFinish>,
  seed: number,
  options?: AssignZinePapersOptions | Readonly<Record<string, ZinePaperFinish>>,
): Record<string, ZinePaperFinish> {
  const effectivePool =
    pool.length > 0 ? ZINE_ALL_PAPER_FINISHES.filter((f) => pool.includes(f)) : [...DEFAULT_ZINE_CHROMATIC_POOL];
  const result: Record<string, ZinePaperFinish> = {};
  if (pages.length === 0) {
    return result;
  }

  if (effectivePool.length === 1) {
    const solo = effectivePool[0];
    for (const page of pages) {
      result[page.pageId] = solo;
    }
    return result;
  }

  // Accept either structured options or legacy raw prevMap record
  const isStructured =
    options != null &&
    ('prevMap' in options ||
      'redistributeOthers' in options ||
      'anchorPageId' in options ||
      'pageMoods' in options);
  const prevMap: Readonly<Record<string, ZinePaperFinish>> | undefined = isStructured
    ? (options as AssignZinePapersOptions).prevMap
    : (options as Readonly<Record<string, ZinePaperFinish>> | undefined);
  const redistributeOthers = isStructured
    ? Boolean((options as AssignZinePapersOptions).redistributeOthers)
    : false;
  const anchorPageId = isStructured ? (options as AssignZinePapersOptions).anchorPageId ?? null : null;
  const pageMoods = isStructured ? (options as AssignZinePapersOptions).pageMoods : undefined;

  const poolSet = new Set<ZinePaperFinish>(effectivePool);
  const rng = createSeededRng((seed || 1) ^ hashStringSeed(effectivePool.join(',')));

  let bag: ZinePaperFinish[] = [];
  const refillBag = (avoidFirst?: ZinePaperFinish) => {
    const nextBag = [...effectivePool];
    for (let i = nextBag.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = nextBag[i];
      nextBag[i] = nextBag[j];
      nextBag[j] = tmp;
    }
    if (avoidFirst && nextBag.length > 1 && nextBag[0] === avoidFirst) {
      const swapIdx = 1 + Math.floor(rng() * (nextBag.length - 1));
      const tmp = nextBag[0];
      nextBag[0] = nextBag[swapIdx];
      nextBag[swapIdx] = tmp;
    }
    bag = nextBag;
  };

  // Identify locked anchor page finish when editing the pool live mid-session
  const anchorIdx =
    redistributeOthers && anchorPageId ? pages.findIndex((p) => p.pageId === anchorPageId) : -1;
  const lockedAnchorFinish =
    anchorIdx >= 0 && prevMap?.[pages[anchorIdx].pageId] && poolSet.has(prevMap[pages[anchorIdx].pageId])
      ? prevMap[pages[anchorIdx].pageId]
      : undefined;

  let prevAssigned: ZinePaperFinish | undefined;

  for (let idx = 0; idx < pages.length; idx += 1) {
    const page = pages[idx];

    if (redistributeOthers) {
      if (idx === anchorIdx && lockedAnchorFinish) {
        result[page.pageId] = lockedAnchorFinish;
        prevAssigned = lockedAnchorFinish;
        continue;
      }
    } else {
      const preserved = prevMap?.[page.pageId];
      if (preserved && poolSet.has(preserved) && preserved !== prevAssigned) {
        result[page.pageId] = preserved;
        prevAssigned = preserved;
        continue;
      }
    }

    // Also avoid matching the immediately following locked anchor page so both sides stay distinct
    const avoidNext = idx + 1 === anchorIdx ? lockedAnchorFinish : undefined;
    const isAllowed = (item: ZinePaperFinish) => item !== prevAssigned && item !== avoidNext;

    if (bag.length === 0) {
      refillBag(prevAssigned);
    }

    const pickFromBag = (predicate: (item: ZinePaperFinish) => boolean): number => {
      const mood = pageMoods?.[page.pageId];
      if (!mood) {
        return bag.findIndex(predicate);
      }
      let bestIdx = -1;
      let bestScore = -Infinity;
      for (let b = 0; b < bag.length; b += 1) {
        if (!predicate(bag[b])) continue;
        // Soft mood affinity blended with seeded jitter so bag coverage stays rich & organic
        const s = scorePaperMoodHarmony(bag[b], mood) * 0.65 + rng() * 0.35;
        if (s > bestScore) {
          bestScore = s;
          bestIdx = b;
        }
      }
      return bestIdx;
    };

    let chosenIdx = pickFromBag(isAllowed);
    if (chosenIdx < 0) {
      refillBag(prevAssigned);
      chosenIdx = pickFromBag(isAllowed);
      if (chosenIdx < 0) {
        chosenIdx = pickFromBag((item) => item !== prevAssigned);
      }
      if (chosenIdx < 0) chosenIdx = 0;
    }
    const [chosen] = bag.splice(chosenIdx, 1);
    result[page.pageId] = chosen;
    prevAssigned = chosen;
  }

  return result;
}
