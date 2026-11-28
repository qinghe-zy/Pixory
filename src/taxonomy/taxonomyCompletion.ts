import pinyinMatch from 'pinyin-match';

export type HighlightRange = readonly [number, number];

export type CompletionMatchKind =
  | 'exact'
  | 'prefix'
  | 'substring'
  | 'pinyin'
  | 'fuzzy'
  | 'typo'
  | 'default';

export type CompletionBadgeTone = 'neutral' | 'accent' | 'warning' | 'danger';

export interface CompletionCandidate<T = unknown> {
  id: string;
  label: string;
  aliases?: readonly string[];
  meta?: string;
  badge?: string;
  badgeTone?: CompletionBadgeTone;
  count?: number;
  priorityBoost?: number;
  isConflict?: boolean;
  data: T;
}

export interface CompletionResultItem<T = unknown> {
  candidate: CompletionCandidate<T>;
  matchKind: CompletionMatchKind;
  score: number;
  isExact: boolean;
  highlightRanges: HighlightRange[];
}

export interface SmartCompletionOptions {
  maxResults?: number;
  maxSimilarWarnings?: number;
}

export interface SmartCompletionOutput<T = unknown> {
  query: string;
  normalizedQuery: string;
  items: CompletionResultItem<T>[];
  exactMatch: CompletionResultItem<T> | null;
  topAutocomplete: CompletionResultItem<T> | null;
  similarWarnings: CompletionResultItem<T>[];
}

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

interface NormalizedIndexMap {
  normalized: string;
  normalizedLower: string;
  normToRawStart: number[];
  normToRawEnd: number[];
}

interface CodePointToken {
  lowerChar: string;
  rawStart: number;
  rawEnd: number;
}

const MAX_PINYIN_QUERY_LENGTH = 32;
const MAX_PINYIN_TARGET_LENGTH = 128;

export function normalizeTaxonomyText(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

function buildNormalizedIndexMap(raw: string): NormalizedIndexMap {
  const normChars: string[] = [];
  const normToRawStart: number[] = [];
  const normToRawEnd: number[] = [];

  let i = 0;
  while (i < raw.length && /\s/.test(raw[i])) {
    i += 1;
  }
  let endTrim = raw.length;
  while (endTrim > i && /\s/.test(raw[endTrim - 1])) {
    endTrim -= 1;
  }

  let prevSpace = false;
  while (i < endTrim) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      if (!prevSpace) {
        normChars.push(' ');
        normToRawStart.push(i);
        normToRawEnd.push(i + 1);
        prevSpace = true;
      } else if (normToRawEnd.length > 0) {
        normToRawEnd[normToRawEnd.length - 1] = i + 1;
      }
      i += 1;
      continue;
    }
    prevSpace = false;
    const codePoint = raw.codePointAt(i);
    const step = codePoint !== undefined && codePoint > 0xffff ? 2 : 1;
    const slice = raw.slice(i, i + step);
    normChars.push(slice);
    normToRawStart.push(i);
    normToRawEnd.push(i + step);
    i += step;
  }

  const normalized = normChars.join('');
  return {
    normalized,
    normalizedLower: normalized.toLowerCase(),
    normToRawStart,
    normToRawEnd,
  };
}

function toCodePointTokens(raw: string): CodePointToken[] {
  const tokens: CodePointToken[] = [];
  let offset = 0;
  for (const ch of raw) {
    const rawStart = offset;
    const rawEnd = offset + ch.length;
    tokens.push({
      lowerChar: ch.toLowerCase(),
      rawStart,
      rawEnd,
    });
    offset = rawEnd;
  }
  return tokens;
}

function mergeRanges(ranges: HighlightRange[]): HighlightRange[] {
  if (ranges.length <= 1) {
    return ranges;
  }
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const [start, end] = sorted[i];
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function clampUtf16RangeSafe(text: string, rawStart: number, rawEnd: number): [number, number] {
  let start = Math.max(0, Math.min(text.length, rawStart));
  let end = Math.max(start, Math.min(text.length, rawEnd));

  // Avoid splitting surrogate pairs when clamping arbitrary highlight indices
  if (start > 0 && start < text.length) {
    const code = text.charCodeAt(start);
    const prevCode = text.charCodeAt(start - 1);
    if (code >= 0xdc00 && code <= 0xdfff && prevCode >= 0xd800 && prevCode <= 0xdbff) {
      start -= 1;
    }
  }
  if (end > 0 && end < text.length) {
    const code = text.charCodeAt(end);
    const prevCode = text.charCodeAt(end - 1);
    if (code >= 0xdc00 && code <= 0xdfff && prevCode >= 0xd800 && prevCode <= 0xdbff) {
      end += 1;
    }
  }
  return [start, end];
}

export function splitHighlightSegments(text: string, ranges: readonly HighlightRange[]): HighlightSegment[] {
  if (!text) {
    return [];
  }
  if (!ranges || ranges.length === 0) {
    return [{ text, highlighted: false }];
  }

  const merged = mergeRanges([...ranges]);
  const segments: HighlightSegment[] = [];
  let cursor = 0;

  for (const [rawStart, rawEnd] of merged) {
    const [start, end] = clampUtf16RangeSafe(text, rawStart, rawEnd);
    const safeStart = Math.max(cursor, start);
    if (safeStart > cursor) {
      segments.push({ text: text.slice(cursor, safeStart), highlighted: false });
    }
    if (end > safeStart) {
      segments.push({ text: text.slice(safeStart, end), highlighted: true });
    }
    cursor = Math.max(cursor, end);
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlighted: false });
  }

  return segments;
}

function mapTokenRangeToRaw(
  tokens: readonly CodePointToken[],
  tokenStartIdx: number,
  tokenEndInclusiveIdx: number
): HighlightRange {
  return [tokens[tokenStartIdx].rawStart, tokens[tokenEndInclusiveIdx].rawEnd];
}

function computeFuzzySubsequenceRanges(
  targetTokens: readonly CodePointToken[],
  queryTokens: readonly CodePointToken[]
): HighlightRange[] | null {
  if (queryTokens.length === 0 || queryTokens.length > targetTokens.length) {
    return null;
  }
  const matchedRanges: HighlightRange[] = [];
  let cursor = 0;
  for (let i = 0; i < queryTokens.length; i += 1) {
    const wanted = queryTokens[i].lowerChar;
    let found = -1;
    for (let j = cursor; j < targetTokens.length; j += 1) {
      if (targetTokens[j].lowerChar === wanted) {
        found = j;
        break;
      }
    }
    if (found < 0) {
      return null;
    }
    matchedRanges.push([targetTokens[found].rawStart, targetTokens[found].rawEnd]);
    cursor = found + 1;
  }
  return mergeRanges(matchedRanges);
}

function levenshteinDistanceCodePoints(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) {
    prev[j] = j;
  }
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) {
      prev[j] = curr[j];
    }
  }
  return prev[b.length];
}

function safePinyinMatch(target: string, query: string): HighlightRange[] | null {
  if (
    !query ||
    !target ||
    query.length > MAX_PINYIN_QUERY_LENGTH ||
    target.length > MAX_PINYIN_TARGET_LENGTH ||
    !/[a-zA-Z]/.test(query)
  ) {
    return null;
  }
  try {
    const matched = pinyinMatch.match(target, query);
    if (Array.isArray(matched) && matched.length >= 2) {
      const start = Number(matched[0]);
      const endInclusive = Number(matched[1]);
      if (
        Number.isInteger(start) &&
        Number.isInteger(endInclusive) &&
        start >= 0 &&
        endInclusive >= start &&
        endInclusive < target.length
      ) {
        return [clampUtf16RangeSafe(target, start, endInclusive + 1)];
      }
    }
  } catch {
    // Ignore pinyin-match edge exceptions on unusual symbols.
  }
  return null;
}

function evaluateTextMatch(
  target: string,
  normalizedQuery: string,
  queryLower: string,
  queryCodePoints: readonly CodePointToken[],
  isPrimaryLabel: boolean
): { matchKind: CompletionMatchKind; score: number; isExact: boolean; highlightRanges: HighlightRange[] } | null {
  const indexMap = buildNormalizedIndexMap(target);
  const targetTokens = toCodePointTokens(target);

  if (!indexMap.normalizedLower || !queryLower) {
    return null;
  }

  // 1. Exact match
  if (indexMap.normalizedLower === queryLower) {
    return {
      matchKind: 'exact',
      score: isPrimaryLabel ? 1000 : 940,
      isExact: true,
      highlightRanges: isPrimaryLabel ? [[0, target.length]] : [],
    };
  }

  // 2. Direct prefix match
  const queryLen = queryCodePoints.length;
  if (
    indexMap.normalizedLower.startsWith(queryLower) &&
    targetTokens.length >= queryLen
  ) {
    const brevityBonus = Math.max(0, 40 - (indexMap.normalizedLower.length - queryLower.length) * 2);
    // Find exact raw end matching normalized prefix length when lengths align safely
    const rawRange: HighlightRange =
      indexMap.normToRawStart.length > 0 &&
      queryLower.length <= indexMap.normToRawEnd.length &&
      indexMap.normalizedLower.length === indexMap.normToRawStart.length
        ? [indexMap.normToRawStart[0], indexMap.normToRawEnd[queryLower.length - 1]]
        : [0, targetTokens[Math.min(targetTokens.length, queryLen) - 1].rawEnd];
    return {
      matchKind: 'prefix',
      score: (isPrimaryLabel ? 860 : 800) + brevityBonus,
      isExact: false,
      highlightRanges: isPrimaryLabel ? [rawRange] : [],
    };
  }

  // 3. Contiguous substring match
  const normTokenChars = toCodePointTokens(indexMap.normalized);
  if (queryLen > 0 && normTokenChars.length >= queryLen) {
    let matchedTokenIdx = -1;
    for (let i = 0; i <= normTokenChars.length - queryLen; i += 1) {
      let ok = true;
      for (let j = 0; j < queryLen; j += 1) {
        if (normTokenChars[i + j].lowerChar !== queryCodePoints[j].lowerChar) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matchedTokenIdx = i;
        break;
      }
    }
    if (matchedTokenIdx >= 0) {
      const positionBonus = Math.max(0, 30 - matchedTokenIdx * 3);
      let rawHighlight: HighlightRange;
      if (indexMap.normToRawStart.length === normTokenChars.length) {
        rawHighlight = [
          indexMap.normToRawStart[matchedTokenIdx],
          indexMap.normToRawEnd[matchedTokenIdx + queryLen - 1],
        ];
      } else {
        rawHighlight = mapTokenRangeToRaw(
          targetTokens,
          Math.min(matchedTokenIdx, targetTokens.length - 1),
          Math.min(matchedTokenIdx + queryLen - 1, targetTokens.length - 1)
        );
      }
      return {
        matchKind: 'substring',
        score: (isPrimaryLabel ? 740 : 690) + positionBonus,
        isExact: false,
        highlightRanges: isPrimaryLabel ? [rawHighlight] : [],
      };
    }
  }

  // 4. Pinyin match (full pinyin or initials, e.g. jslh -> 角色立绘)
  const pinyinRanges = safePinyinMatch(target, normalizedQuery);
  if (pinyinRanges && pinyinRanges.length > 0) {
    const startsAtZero = pinyinRanges[0][0] === 0;
    return {
      matchKind: 'pinyin',
      score: isPrimaryLabel ? (startsAtZero ? 780 : 680) : 640,
      isExact: false,
      highlightRanges: isPrimaryLabel ? pinyinRanges : [],
    };
  }

  // 5. IDE-style fuzzy subsequence match (e.g. 角立 -> 角色立绘, 夏活 -> 2026夏季活动)
  if (queryCodePoints.length >= 2) {
    const fuzzyRanges = computeFuzzySubsequenceRanges(targetTokens, queryCodePoints);
    if (fuzzyRanges) {
      const span = fuzzyRanges[fuzzyRanges.length - 1][1] - fuzzyRanges[0][0];
      const compactnessBonus = Math.max(0, 30 - Math.max(0, span - queryLower.length) * 3);
      return {
        matchKind: 'fuzzy',
        score: (isPrimaryLabel ? 560 : 510) + compactnessBonus,
        isExact: false,
        highlightRanges: isPrimaryLabel ? fuzzyRanges : [],
      };
    }
  }

  // 6. Reverse containment & short-word typo tolerance (e.g. 人设图 <-> 人设, 立绘图 <-> 立绘)
  const normCharsOnly = normTokenChars.map((t) => t.lowerChar);
  const queryCharsOnly = queryCodePoints.map((t) => t.lowerChar);
  if (queryCharsOnly.length >= 2 && normCharsOnly.length >= 2) {
    if (queryLower.includes(indexMap.normalizedLower)) {
      return {
        matchKind: 'typo',
        score: isPrimaryLabel ? 460 : 410,
        isExact: false,
        highlightRanges: isPrimaryLabel ? [[0, target.length]] : [],
      };
    }

    const maxLen = Math.max(queryCharsOnly.length, normCharsOnly.length);
    const minLen = Math.min(queryCharsOnly.length, normCharsOnly.length);
    if (Math.abs(queryCharsOnly.length - normCharsOnly.length) <= 1 && minLen >= 2 && maxLen <= 12) {
      const dist = levenshteinDistanceCodePoints(queryCharsOnly, normCharsOnly);
      if (dist === 1) {
        return {
          matchKind: 'typo',
          score: isPrimaryLabel ? 430 : 390,
          isExact: false,
          highlightRanges: [],
        };
      }
    }
  }

  return null;
}

export function computeSmartCompletions<T>(
  candidates: readonly CompletionCandidate<T>[],
  rawQuery: string,
  options?: SmartCompletionOptions
): SmartCompletionOutput<T> {
  const maxResults = options?.maxResults ?? 24;
  const maxSimilarWarnings = options?.maxSimilarWarnings ?? 3;
  const normalizedQuery = normalizeTaxonomyText(rawQuery);

  if (!normalizedQuery) {
    const defaultItems: CompletionResultItem<T>[] = [...candidates]
      .sort(
        (a, b) =>
          (b.priorityBoost ?? 0) - (a.priorityBoost ?? 0) ||
          (b.count ?? 0) - (a.count ?? 0) ||
          a.label.localeCompare(b.label) ||
          a.id.localeCompare(b.id)
      )
      .slice(0, maxResults)
      .map((candidate) => ({
        candidate,
        matchKind: 'default',
        score: (candidate.priorityBoost ?? 0) + Math.min(60, Math.log1p(candidate.count ?? 0) * 14),
        isExact: false,
        highlightRanges: [],
      }));

    return {
      query: rawQuery,
      normalizedQuery,
      items: defaultItems,
      exactMatch: null,
      topAutocomplete: null,
      similarWarnings: [],
    };
  }

  const queryLower = normalizedQuery.toLowerCase();
  const queryCodePoints = toCodePointTokens(normalizedQuery);
  const matched: CompletionResultItem<T>[] = [];
  for (const candidate of candidates) {
    let best = evaluateTextMatch(candidate.label, normalizedQuery, queryLower, queryCodePoints, true);
    if (candidate.aliases && candidate.aliases.length > 0) {
      for (const alias of candidate.aliases) {
        const aliasHit = evaluateTextMatch(alias, normalizedQuery, queryLower, queryCodePoints, false);
        if (aliasHit && (!best || aliasHit.score > best.score)) {
          best = aliasHit;
        }
      }
    }
    if (!best) {
      continue;
    }

    const usageBoost = Math.min(60, Math.log1p(Math.max(0, candidate.count ?? 0)) * 14);
    const contextBoost = candidate.priorityBoost ?? 0;
    matched.push({
      candidate,
      matchKind: best.matchKind,
      score: best.score + usageBoost + contextBoost,
      isExact: best.isExact,
      highlightRanges: best.highlightRanges,
    });
  }

  matched.sort(
    (a, b) =>
      (b.isExact ? 1 : 0) - (a.isExact ? 1 : 0) ||
      b.score - a.score ||
      (b.candidate.count ?? 0) - (a.candidate.count ?? 0) ||
      a.candidate.label.localeCompare(b.candidate.label) ||
      a.candidate.id.localeCompare(b.candidate.id)
  );

  const exactMatch = matched.find((item) => item.isExact) ?? null;
  const topAutocomplete =
    !exactMatch
      ? matched.find(
          (item) =>
            !item.isExact &&
            !item.candidate.isConflict &&
            (item.matchKind === 'prefix' ||
              item.matchKind === 'pinyin' ||
              item.matchKind === 'substring' ||
              item.matchKind === 'fuzzy')
        ) ?? null
      : null;

  const similarWarnings = !exactMatch
    ? matched
        .filter(
          (item) =>
            !item.isExact &&
            (item.matchKind === 'typo' ||
              item.matchKind === 'prefix' ||
              item.matchKind === 'substring' ||
              item.candidate.isConflict)
        )
        .slice(0, maxSimilarWarnings)
    : [];

  return {
    query: rawQuery,
    normalizedQuery,
    items: matched.slice(0, maxResults),
    exactMatch,
    topAutocomplete,
    similarWarnings,
  };
}
