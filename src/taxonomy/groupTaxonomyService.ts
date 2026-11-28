import {
  BUILT_IN_GROUP_CATEGORY_OPTIONS,
  DEFAULT_GROUP_TYPE,
  getGroupTypeLabel,
  isBuiltInGroupCategory,
  isUncategorizedGroupType,
  normalizeGroupCategoryValue,
} from '../constants/groups';
import { GROUP_CATEGORY_MAX_LENGTH, GROUP_NAME_MAX_LENGTH } from '../constants/limits';
import {
  groupRepository,
  runWithDatabaseSpace,
  withScopedTransaction,
  type CreateGroupInput,
  type GroupCategorySummary,
  type GroupNameUsageItem,
  type GroupRecord,
  type PixorySpace,
  type UpdateGroupInput,
} from '../database';
import {
  normalizeTaxonomyText,
  type CompletionCandidate,
} from './taxonomyCompletion';
import { emitTaxonomyChanged } from './taxonomyEvents';

export interface GroupCategoryCatalog {
  builtInCategories: GroupCategorySummary[];
  customCategories: GroupCategorySummary[];
  allCategories: GroupCategorySummary[];
  uncategorizedCount: number;
}

export interface GroupNameSuggestionCatalog {
  currentIpGroups: GroupRecord[];
  otherIpNameStats: GroupNameUsageItem[];
}

export type GroupNameCandidatePayload =
  | {
      name: string;
      scope: 'current-ip';
      existingGroupId: number;
      existingType: string;
    }
  | {
      name: string;
      scope: 'other-ip';
      existingType: string;
      ipCount: number;
      groupCount: number;
    };

export function hasSameIpGroupNameConflict(
  currentIpGroups: readonly Pick<GroupRecord, 'name'>[],
  rawName: string
): boolean {
  const normalized = normalizeTaxonomyText(rawName).toLowerCase();
  if (!normalized) {
    return false;
  }
  return currentIpGroups.some(
    (item) => normalizeTaxonomyText(item.name).toLowerCase() === normalized
  );
}

export interface GroupCategoryBucketSection<T extends { type?: string | null }> {
  key: string;
  label: string;
  items: T[];
  isUncategorized: boolean;
}

/**
 * Shared category-bucketing helper for GlobalGroupsScreen and GroupOverviewScreen.
 * Uncategorized/custom groups go to a single "未分类" section at the bottom.
 */
export function buildGroupCategorySections<T extends { type?: string | null }>(
  items: readonly T[]
): GroupCategoryBucketSection<T>[] {
  if (items.length === 0) {
    return [];
  }
  const buckets = new Map<string, GroupCategoryBucketSection<T>>();
  for (const item of items) {
    const uncategorized = isUncategorizedGroupType(item.type);
    const normalizedValue = normalizeGroupCategoryValue(item.type);
    const bucketKey = uncategorized ? DEFAULT_GROUP_TYPE : normalizedValue.toLowerCase();
    const label = uncategorized ? '未分类' : getGroupTypeLabel(normalizedValue);
    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.items.push(item);
    } else {
      buckets.set(bucketKey, {
        key: bucketKey,
        label,
        items: [item],
        isUncategorized: uncategorized,
      });
    }
  }
  return [...buckets.values()].sort((a, b) => {
    if (a.isUncategorized !== b.isUncategorized) {
      return a.isUncategorized ? 1 : -1;
    }
    return a.label.localeCompare(b.label);
  });
}

export function composeGroupCategoryCatalog(
  rawSummaries: readonly { type: string; groupCount: number }[]
): GroupCategoryCatalog {
  const countByBuiltIn = new Map<string, number>();
  const customByLower = new Map<string, { value: string; groupCount: number }>();
  let uncategorizedCount = 0;

  for (const row of rawSummaries) {
    const raw = row.type?.trim() ?? '';
    const count = Number(row.groupCount ?? 0);
    if (isUncategorizedGroupType(raw)) {
      uncategorizedCount += count;
      continue;
    }
    if (isBuiltInGroupCategory(raw)) {
      countByBuiltIn.set(raw, (countByBuiltIn.get(raw) ?? 0) + count);
      continue;
    }
    const key = raw.toLowerCase();
    const existing = customByLower.get(key);
    if (existing) {
      existing.groupCount += count;
    } else {
      customByLower.set(key, { value: raw, groupCount: count });
    }
  }

  const builtInCategories: GroupCategorySummary[] = BUILT_IN_GROUP_CATEGORY_OPTIONS.map((option) => ({
    value: option.value,
    label: option.label,
    isBuiltIn: true,
    groupCount: countByBuiltIn.get(option.value) ?? 0,
  }));

  const customCategories: GroupCategorySummary[] = [...customByLower.values()].map((entry) => ({
    value: entry.value,
    label: getGroupTypeLabel(entry.value),
    isBuiltIn: false,
    groupCount: entry.groupCount,
  }));

  customCategories.sort(
    (left, right) => right.groupCount - left.groupCount || left.label.localeCompare(right.label)
  );

  return {
    builtInCategories,
    customCategories,
    allCategories: [...customCategories, ...builtInCategories],
    uncategorizedCount,
  };
}

export async function loadGroupCategoryCatalog(space: PixorySpace): Promise<GroupCategoryCatalog> {
  const rawSummaries = await runWithDatabaseSpace(space, (db) =>
    groupRepository.findCategorySummaries(db)
  );
  return composeGroupCategoryCatalog(rawSummaries);
}

export function buildGroupCategoryCandidates(
  catalog: GroupCategoryCatalog,
  options?: { excludeValues?: readonly string[] }
): CompletionCandidate<GroupCategorySummary>[] {
  const excluded = new Set((options?.excludeValues ?? []).map((item) => item.trim().toLowerCase()));
  return catalog.allCategories
    .filter((category) => !excluded.has(category.value.toLowerCase()) && !excluded.has(category.label.toLowerCase()))
    .map((category) => ({
      id: `group-cat:${category.value}`,
      label: category.label,
      aliases: category.isBuiltIn ? [category.value] : undefined,
      badge: category.isBuiltIn ? '内置' : '自定义分类',
      badgeTone: category.isBuiltIn ? 'neutral' : 'accent',
      meta: category.groupCount > 0 ? `${category.groupCount} 个分组` : undefined,
      count: category.groupCount,
      priorityBoost: category.isBuiltIn ? 8 : 24,
      data: category,
    }));
}

export async function loadGroupNameSuggestionCatalog(
  space: PixorySpace,
  ipId?: number | null,
  excludeGroupId?: number | null
): Promise<GroupNameSuggestionCatalog> {
  const [currentIpGroupsRaw, otherIpNameStats] = await runWithDatabaseSpace(space, (db) =>
    Promise.all([
      ipId != null ? groupRepository.findByIpId(db, ipId) : Promise.resolve<GroupRecord[]>([]),
      groupRepository.findDistinctGroupNameStats(db, ipId != null ? { excludeIpId: ipId } : undefined),
    ])
  );

  const currentIpGroups =
    excludeGroupId != null
      ? currentIpGroupsRaw.filter((group) => group.id !== excludeGroupId)
      : currentIpGroupsRaw;

  return {
    currentIpGroups,
    otherIpNameStats,
  };
}

export function buildGroupNameCandidates(
  catalog: GroupNameSuggestionCatalog
): CompletionCandidate<GroupNameCandidatePayload>[] {
  const seenKeys = new Set<string>();
  const candidates: CompletionCandidate<GroupNameCandidatePayload>[] = [];

  for (const group of catalog.currentIpGroups) {
    const key = group.name.trim().toLowerCase();
    seenKeys.add(key);
    candidates.push({
      id: `cur-group:${group.id}`,
      label: group.name,
      badge: '本IP已有',
      badgeTone: 'warning',
      meta: getGroupTypeLabel(group.type),
      count: 1,
      priorityBoost: 45,
      isConflict: true,
      data: {
        name: group.name,
        scope: 'current-ip',
        existingGroupId: group.id,
        existingType: group.type,
      },
    });
  }

  for (const stat of catalog.otherIpNameStats) {
    const key = stat.name.trim().toLowerCase();
    if (seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);
    candidates.push({
      id: `other-group:${key}`,
      label: stat.name,
      badge: '其他IP常用',
      badgeTone: 'neutral',
      meta: `${stat.ipCount} 个IP · ${getGroupTypeLabel(stat.sampleType)}`,
      count: stat.groupCount,
      priorityBoost: 15,
      isConflict: false,
      data: {
        name: stat.name,
        scope: 'other-ip',
        existingType: stat.sampleType,
        ipCount: stat.ipCount,
        groupCount: stat.groupCount,
      },
    });
  }

  return candidates;
}

export async function createGroupValidated(
  space: PixorySpace,
  input: CreateGroupInput
): Promise<GroupRecord> {
  const trimmedName = normalizeTaxonomyText(input.name);
  if (!trimmedName) {
    throw new Error('请输入分组名称。');
  }
  if (trimmedName.length > GROUP_NAME_MAX_LENGTH) {
    throw new Error(`分组名称最多 ${GROUP_NAME_MAX_LENGTH} 个字符。`);
  }
  const normalizedType = normalizeGroupCategoryValue(input.type ?? DEFAULT_GROUP_TYPE);
  if (normalizedType.length > GROUP_CATEGORY_MAX_LENGTH) {
    throw new Error(`分组分类最多 ${GROUP_CATEGORY_MAX_LENGTH} 个字符。`);
  }

  const created = await runWithDatabaseSpace(space, (db) =>
    withScopedTransaction(db, async (tx) => {
      const duplicate = await groupRepository.findByIpIdAndName(tx, input.ipId, trimmedName);
      if (duplicate) {
        throw new Error(`当前 IP 下已存在同名分组「${duplicate.name}」。`);
      }
      return groupRepository.create(tx, {
        ...input,
        name: trimmedName,
        type: normalizedType,
      });
    })
  );

  emitTaxonomyChanged(space, 'groups');
  return created;
}

export async function updateGroupValidated(
  space: PixorySpace,
  groupId: number,
  ipId: number,
  input: UpdateGroupInput
): Promise<GroupRecord> {
  const nextName = input.name !== undefined ? normalizeTaxonomyText(input.name) : undefined;
  if (input.name !== undefined && !nextName) {
    throw new Error('请输入分组名称。');
  }
  if (nextName && nextName.length > GROUP_NAME_MAX_LENGTH) {
    throw new Error(`分组名称最多 ${GROUP_NAME_MAX_LENGTH} 个字符。`);
  }
  const nextType = input.type !== undefined ? normalizeGroupCategoryValue(input.type) : undefined;
  if (nextType && nextType.length > GROUP_CATEGORY_MAX_LENGTH) {
    throw new Error(`分组分类最多 ${GROUP_CATEGORY_MAX_LENGTH} 个字符。`);
  }

  const updated = await runWithDatabaseSpace(space, (db) =>
    withScopedTransaction(db, async (tx) => {
      const current = await groupRepository.findById(tx, groupId);
      if (!current) {
        throw new Error('没有找到这个分组。');
      }
      const targetIpId = input.ipId ?? current.ipId ?? ipId;
      const effectiveName = nextName ?? current.name;
      if (nextName !== undefined || (input.ipId !== undefined && input.ipId !== current.ipId)) {
        const duplicate = await groupRepository.findByIpIdAndName(tx, targetIpId, effectiveName);
        if (duplicate && duplicate.id !== groupId) {
          throw new Error(`当前 IP 下已存在同名分组「${duplicate.name}」。`);
        }
      }
      const record = await groupRepository.update(tx, groupId, {
        ...input,
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(nextType !== undefined ? { type: nextType } : {}),
      });
      if (!record) {
        throw new Error('没有找到这个分组。');
      }
      return record;
    })
  );

  emitTaxonomyChanged(space, 'groups');
  return updated;
}

export async function renameOrMergeGroupCategoryAndNotify(
  space: PixorySpace,
  fromType: string,
  rawToType: string
): Promise<number> {
  const normalizedTo = normalizeGroupCategoryValue(rawToType);
  if (normalizedTo.length > GROUP_CATEGORY_MAX_LENGTH) {
    throw new Error(`分组分类最多 ${GROUP_CATEGORY_MAX_LENGTH} 个字符。`);
  }
  const changed = await runWithDatabaseSpace(space, (db) =>
    groupRepository.renameOrMergeCategory(db, fromType, normalizedTo)
  );
  if (changed > 0) {
    emitTaxonomyChanged(space, 'groups');
  }
  return changed;
}
