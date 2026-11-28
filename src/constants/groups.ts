export const DEFAULT_GROUP_TYPE = 'uncategorized' as const;

export const BUILT_IN_GROUP_CATEGORY_OPTIONS = [
  { value: 'season', label: '季节/时段', description: '春夏秋冬、限定档期、版本周期' },
  { value: 'scene', label: '场景/构图', description: '室内、外景、头像、全身、道具' },
  { value: 'festival', label: '节日/活动', description: '节庆、联名、展会、纪念日' },
  { value: 'usage', label: '用途/渠道', description: '海报、头像、社媒、商品、参考' },
] as const;

export const GROUP_TYPE_OPTIONS = [
  ...BUILT_IN_GROUP_CATEGORY_OPTIONS,
  { value: 'uncategorized', label: '未分类', description: '不强行归类时使用' },
  { value: 'custom', label: '自定义', description: '自定义分组分类' },
] as const;

export type BuiltInGroupCategoryValue = (typeof BUILT_IN_GROUP_CATEGORY_OPTIONS)[number]['value'];
export type GroupTypeValue = (typeof GROUP_TYPE_OPTIONS)[number]['value'];
export type GroupCategoryValue = BuiltInGroupCategoryValue | typeof DEFAULT_GROUP_TYPE | (string & {});

export const GROUP_TYPE_LABELS: Record<GroupTypeValue, string> = {
  season: '季节/时段',
  scene: '场景/构图',
  festival: '节日/活动',
  usage: '用途/渠道',
  uncategorized: '未分类',
  custom: '未分类',
};

const BUILT_IN_CATEGORY_BY_LOWER = new Map<string, BuiltInGroupCategoryValue>(
  BUILT_IN_GROUP_CATEGORY_OPTIONS.map((item) => [item.value.toLowerCase(), item.value]),
);

const BUILT_IN_LABEL_TO_VALUE = new Map<string, BuiltInGroupCategoryValue>(
  BUILT_IN_GROUP_CATEGORY_OPTIONS.map((item) => [item.label, item.value]),
);

const BUILT_IN_VALUE_TO_LABEL = new Map<string, string>(
  BUILT_IN_GROUP_CATEGORY_OPTIONS.map((item) => [item.value, item.label]),
);

const UNCATEGORIZED_SENTINELS = new Set<string>([
  '',
  DEFAULT_GROUP_TYPE,
  'custom',
  '未分类',
  '暂不分类',
]);

export function isBuiltInGroupCategory(type: string | null | undefined): type is BuiltInGroupCategoryValue {
  if (!type) {
    return false;
  }
  return BUILT_IN_CATEGORY_BY_LOWER.has(type.trim().toLowerCase());
}

export function isUncategorizedGroupType(type: string | null | undefined): boolean {
  const normalized = type?.trim().toLowerCase() ?? '';
  return UNCATEGORIZED_SENTINELS.has(normalized);
}

export function normalizeGroupCategoryValue(rawType: string | null | undefined): string {
  const trimmed = rawType?.trim() ?? '';
  const lower = trimmed.toLowerCase();
  if (!trimmed || UNCATEGORIZED_SENTINELS.has(lower)) {
    return DEFAULT_GROUP_TYPE;
  }
  const builtInByValue = BUILT_IN_CATEGORY_BY_LOWER.get(lower);
  if (builtInByValue) {
    return builtInByValue;
  }
  const builtInByLabel = BUILT_IN_LABEL_TO_VALUE.get(trimmed);
  if (builtInByLabel) {
    return builtInByLabel;
  }
  return trimmed;
}

export function getGroupTypeLabel(type: string | null | undefined): string {
  const trimmed = type?.trim() ?? '';
  if (isUncategorizedGroupType(trimmed)) {
    return '未分类';
  }
  const builtInValue = BUILT_IN_CATEGORY_BY_LOWER.get(trimmed.toLowerCase());
  if (builtInValue) {
    return BUILT_IN_VALUE_TO_LABEL.get(builtInValue) ?? trimmed;
  }
  return trimmed;
}
