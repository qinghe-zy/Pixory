import { TAG_NAME_MAX_LENGTH } from '../constants/limits';
import {
  runWithDatabaseSpace,
  tagRepository,
  withScopedTransaction,
  type PixorySpace,
  type TagRecord,
  type TagUsageItem,
} from '../database';
import {
  normalizeTaxonomyText,
  type CompletionCandidate,
} from './taxonomyCompletion';
import { emitTaxonomyChanged } from './taxonomyEvents';

export interface GlobalTagSuggestionItem extends TagUsageItem {
  ipImageCount: number;
  isRecent: boolean;
}

export interface GlobalTagCatalog {
  allTags: GlobalTagSuggestionItem[];
  ipFrequentTags: GlobalTagSuggestionItem[];
  recentTags: GlobalTagSuggestionItem[];
}

export async function loadGlobalTagCatalog(
  space: PixorySpace,
  options?: { ipId?: number | null }
): Promise<GlobalTagCatalog> {
  const ipId = options?.ipId ?? null;
  const [globalTags, ipTags, recentRows] = await runWithDatabaseSpace(space, (db) =>
    Promise.all([
      tagRepository.findUsageOverview(db),
      ipId != null ? tagRepository.findUsageOverviewByIpId(db, ipId) : Promise.resolve<TagUsageItem[]>([]),
      tagRepository.findRecentlyUsed(db, 10),
    ])
  );

  const ipCountMap = new Map<number, number>(ipTags.map((tag) => [tag.id, tag.imageCount]));
  const recentIdSet = new Set<number>(recentRows.map((tag) => tag.id));

  const enriched: GlobalTagSuggestionItem[] = globalTags.map((tag) => ({
    ...tag,
    ipImageCount: ipCountMap.get(tag.id) ?? 0,
    isRecent: recentIdSet.has(tag.id),
  }));

  enriched.sort(
    (left, right) =>
      (right.ipImageCount > 0 ? 1 : 0) - (left.ipImageCount > 0 ? 1 : 0) ||
      right.ipImageCount - left.ipImageCount ||
      right.imageCount - left.imageCount ||
      (right.lastUsedAt ?? '').localeCompare(left.lastUsedAt ?? '') ||
      left.name.localeCompare(right.name)
  );

  const enrichedById = new Map<number, GlobalTagSuggestionItem>(enriched.map((item) => [item.id, item]));
  const ipFrequentTags = enriched.filter((item) => item.ipImageCount > 0).slice(0, 12);
  const recentTags = recentRows
    .map((row) => enrichedById.get(row.id))
    .filter((item): item is GlobalTagSuggestionItem => Boolean(item));

  return {
    allTags: enriched,
    ipFrequentTags,
    recentTags,
  };
}

export function buildTagCompletionCandidates(
  tags: readonly GlobalTagSuggestionItem[],
  options?: {
    excludeNames?: readonly string[];
    showIpBadge?: boolean;
    markAllAsConflict?: boolean;
    conflictLabel?: string;
  }
): CompletionCandidate<GlobalTagSuggestionItem>[] {
  const excluded = new Set((options?.excludeNames ?? []).map((name) => name.trim().toLowerCase()));
  const showIpBadge = options?.showIpBadge ?? true;
  const markAllAsConflict = options?.markAllAsConflict ?? false;
  const conflictLabel = options?.conflictLabel ?? '已存在';

  const result: CompletionCandidate<GlobalTagSuggestionItem>[] = [];
  for (const tag of tags) {
    if (excluded.has(tag.name.toLowerCase())) {
      continue;
    }
    const inCurrentIp = showIpBadge && tag.ipImageCount > 0;
    const priorityBoost = (inCurrentIp ? 36 : 0) + (tag.isRecent ? 12 : 0);
    const badge = markAllAsConflict
      ? conflictLabel
      : inCurrentIp
        ? '本IP常用'
        : tag.isRecent
          ? '最近'
          : undefined;
    const meta = inCurrentIp
      ? `本IP ${tag.ipImageCount} · 全局 ${tag.imageCount}`
      : tag.imageCount > 0
        ? `${tag.imageCount} 项`
        : '未使用';

    result.push({
      id: `tag:${tag.id}`,
      label: tag.name,
      badge,
      badgeTone: markAllAsConflict ? 'warning' : inCurrentIp ? 'accent' : 'neutral',
      meta,
      count: tag.imageCount,
      priorityBoost,
      isConflict: markAllAsConflict,
      data: tag,
    });
  }
  return result;
}

export type RenameTagResult =
  | { status: 'unchanged'; tag: TagRecord }
  | { status: 'renamed'; tag: TagRecord }
  | { status: 'conflict'; existingTag: TagRecord };

export async function createTagSafely(
  space: PixorySpace,
  rawName: string
): Promise<TagRecord> {
  const nextName = normalizeTaxonomyText(rawName);
  if (!nextName) {
    throw new Error('请输入标签名称。');
  }
  if (nextName.length > TAG_NAME_MAX_LENGTH) {
    throw new Error(`标签名称最多 ${TAG_NAME_MAX_LENGTH} 个字符。`);
  }

  const created = await runWithDatabaseSpace(space, (db) =>
    tagRepository.create(db, { name: nextName })
  );
  emitTaxonomyChanged(space, 'tags');
  return created;
}

export async function renameTagSafely(
  space: PixorySpace,
  tagId: number,
  rawNextName: string
): Promise<RenameTagResult> {
  const nextName = normalizeTaxonomyText(rawNextName);
  if (!nextName) {
    throw new Error('请输入标签名称。');
  }
  if (nextName.length > TAG_NAME_MAX_LENGTH) {
    throw new Error(`标签名称最多 ${TAG_NAME_MAX_LENGTH} 个字符。`);
  }

  const outcome = await runWithDatabaseSpace(space, (db) =>
    withScopedTransaction(db, async (tx): Promise<RenameTagResult> => {
      const current = await tagRepository.findById(tx, tagId);
      if (!current) {
        throw new Error('标签不存在或已被删除。');
      }
      if (current.name === nextName) {
        return { status: 'unchanged', tag: current };
      }
      const existing = await tagRepository.findByName(tx, nextName);
      if (existing && existing.id !== tagId) {
        return { status: 'conflict', existingTag: existing };
      }
      const updated = await tagRepository.update(tx, tagId, { name: nextName });
      if (!updated) {
        throw new Error('标签不存在或已被删除。');
      }
      return { status: 'renamed', tag: updated };
    })
  );

  if (outcome.status === 'renamed') {
    emitTaxonomyChanged(space, 'tags');
  }
  return outcome;
}

export async function mergeTagsIntoNameAndNotify(
  space: PixorySpace,
  sourceTagIds: number[],
  rawTargetName: string
): Promise<{
  targetTagId: number;
  targetTagName: string;
  mergedTagCount: number;
  affectedImageCount: number;
}> {
  const targetName = normalizeTaxonomyText(rawTargetName);
  if (!targetName) {
    throw new Error('请输入目标标签名称。');
  }
  if (targetName.length > TAG_NAME_MAX_LENGTH) {
    throw new Error(`标签名称最多 ${TAG_NAME_MAX_LENGTH} 个字符。`);
  }

  const result = await runWithDatabaseSpace(space, (db) =>
    withScopedTransaction(db, async (tx) => {
      const existing = await tagRepository.findByName(tx, targetName);
      const targetTag = existing ?? (await tagRepository.create(tx, { name: targetName }));
      const effectiveSourceIds = [...new Set(sourceTagIds)].filter((id) => id !== targetTag.id);
      if (effectiveSourceIds.length === 0) {
        throw new Error('请选择不同的目标标签');
      }
      const mergeOutcome = await tagRepository.mergeTags(tx, effectiveSourceIds, targetTag.id);
      return {
        targetTagId: targetTag.id,
        targetTagName: targetTag.name,
        mergedTagCount: mergeOutcome.mergedTagCount,
        affectedImageCount: mergeOutcome.affectedImageCount,
      };
    })
  );

  emitTaxonomyChanged(space, 'tags');
  return result;
}

export async function mergeTagsAndNotify(
  space: PixorySpace,
  sourceTagIds: number[],
  targetTagId: number
): Promise<{ mergedTagCount: number; affectedImageCount: number }> {
  const result = await runWithDatabaseSpace(space, (db) =>
    tagRepository.mergeTags(db, sourceTagIds, targetTagId)
  );
  if (result.mergedTagCount > 0) {
    emitTaxonomyChanged(space, 'tags');
  }
  return result;
}

export async function removeTagsFromImagesAndNotify(
  space: PixorySpace,
  imageIds: number[],
  tagIds: number[]
): Promise<number> {
  const removedCount = await runWithDatabaseSpace(space, (db) =>
    tagRepository.removeTagsFromImages(db, imageIds, tagIds)
  );
  if (removedCount > 0) {
    emitTaxonomyChanged(space, 'tags');
  }
  return removedCount;
}

export async function deleteUnusedTagsAndNotify(space: PixorySpace): Promise<number> {
  const deletedCount = await runWithDatabaseSpace(space, (db) => tagRepository.deleteUnusedTags(db));
  if (deletedCount > 0) {
    emitTaxonomyChanged(space, 'tags');
  }
  return deletedCount;
}
