import type {
  JournalAchievementCategory,
  JournalAchievementRouteKind,
} from '../../services/journalAchievementDefinitions';
import type {
  JournalAchievementProjection,
  JournalAchievementRecord,
} from '../../services/journalAchievementService';

export const MS_PER_DAY = 86_400_000;

export interface PlaybackAchievement {
  day: number;
  title: string;
  description: string;
  requirement: string;
  occurredAt: number;
  category: JournalAchievementCategory;
  routeKind: JournalAchievementRouteKind;
  isNavigable: boolean;
  original: JournalAchievementRecord;
}

const HANKO_GLYPH_BY_CATEGORY: Record<JournalAchievementCategory, string> = {
  journey: '启',
  connection: '心',
  time: '时',
  world: '境',
  organize: '影',
};

/**
 * Normalizes any millisecond timestamp to its local calendar midnight represented
 * in UTC milliseconds. Using `Date.UTC(y, m, d)` avoids 23-hour/25-hour DST drift
 * when computing inclusive calendar day counts.
 */
export function toLocalCalendarUtcMs(timestamp: number): number {
  const safeTs = Number.isFinite(timestamp) ? timestamp : Date.now();
  const d = new Date(safeTs);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Computes the 1-indexed inclusive local calendar day index relative to `firstUseDate`.
 * Example: May 6 22:00 -> May 7 09:00 resolves to Day 2; May 6 -> May 12 resolves to Day 7.
 */
export function resolveLocalCalendarDayIndex(
  targetTimestamp: number,
  firstUseDate: number,
  maxDay?: number,
): number {
  const diffDays = Math.round(
    (toLocalCalendarUtcMs(targetTimestamp) - toLocalCalendarUtcMs(firstUseDate)) / MS_PER_DAY,
  );
  const rawDay = Math.max(1, diffDays + 1);
  if (typeof maxDay === 'number' && Number.isFinite(maxDay)) {
    return Math.min(Math.max(1, Math.floor(maxDay)), rawDay);
  }
  return rawDay;
}

/**
 * Single source of truth for whether an achievement has a valid in-app route target.
 */
export function isAchievementNavigable(achievement: {
  routeKind: JournalAchievementRouteKind;
  sourceId?: string | null;
  sourcePayload?: Record<string, unknown>;
}): boolean {
  if (achievement.routeKind === 'calculation') {
    return false;
  }
  if (achievement.routeKind === 'all-assets') {
    return true;
  }
  if (achievement.routeKind === 'memory-board') {
    return typeof achievement.sourcePayload?.threadId === 'string' && achievement.sourcePayload.threadId.length > 0;
  }
  if (achievement.routeKind === 'group') {
    return Boolean(achievement.sourceId) && typeof achievement.sourcePayload?.ipId === 'number';
  }
  return Boolean(achievement.sourceId);
}

/**
 * Groups all projected achievements by their 1-indexed local calendar day,
 * preserving multiple achievements unlocked on the same day in chronological order.
 */
export function groupAchievementsByDay(
  journal: JournalAchievementProjection | null,
  firstUseDate: number,
  totalDays: number,
): Map<number, PlaybackAchievement[]> {
  const byDay = new Map<number, PlaybackAchievement[]>();
  if (!journal) {
    return byDay;
  }
  const safeTotalDays = Math.max(1, totalDays);
  for (const category of journal.categories) {
    for (const achievement of category.achievements) {
      const day = resolveLocalCalendarDayIndex(achievement.occurredAt, firstUseDate, safeTotalDays);
      const entry: PlaybackAchievement = {
        day,
        title: achievement.title,
        description: achievement.description,
        requirement: achievement.requirement,
        occurredAt: achievement.occurredAt,
        category: achievement.category,
        routeKind: achievement.routeKind,
        isNavigable: isAchievementNavigable(achievement),
        original: achievement,
      };
      const existing = byDay.get(day);
      if (existing) {
        existing.push(entry);
      } else {
        byDay.set(day, [entry]);
      }
    }
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => a.occurredAt - b.occurredAt || a.title.localeCompare(b.title));
  }
  return byDay;
}

/**
 * Maps each journal category to its single-character carved hanko seal glyph.
 */
export function resolveHankoGlyph(category: JournalAchievementCategory): string {
  return HANKO_GLYPH_BY_CATEGORY[category] ?? '印';
}

/**
 * Produces a deterministic subtle hand-stamped tilt angle in [-2.6, +2.6] degrees
 * from `achievementId` so seals look hand-inked without jittering across renders.
 */
export function resolveDeterministicStampAngle(achievementId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < achievementId.length; i += 1) {
    hash ^= achievementId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const normalized = ((hash >>> 0) % 1001) / 1000; // [0, 1]
  return Number(((normalized * 2 - 1) * 2.6).toFixed(2));
}

export function formatJournalDateZh(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function formatArchivalDateDot(timestamp: number): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}.${m}.${day}`;
}

/**
 * Resolves the local calendar date timestamp corresponding to a 1-indexed day offset
 * from `firstUseDate` without DST or late-night hour drift.
 */
export function resolveLocalDateForDayIndex(firstUseDate: number, dayIndex: number): number {
  const base = new Date(firstUseDate);
  const safeOffset = Math.max(0, Math.floor(dayIndex) - 1);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + safeOffset).getTime();
}
