export type MoodboardTemplateId =
  | 'single'
  | 'duo-split'
  | 'duo-focus'
  | 'triptych-left'
  | 'triptych-right'
  | 'triptych-columns'
  | 'quad-hero'
  | 'quad-grid';

export interface MoodboardSlotMeta {
  index: number;
  label: string;
  shortLabel: string;
}

export type MoodboardLayoutNode =
  | { type: 'slot'; slotIndex: number; flex?: number }
  | { type: 'row' | 'col'; children: readonly MoodboardLayoutNode[]; flex?: number };

export interface MoodboardTemplateDefinition {
  id: MoodboardTemplateId;
  name: string;
  slotCount: 1 | 2 | 3 | 4;
  slots: MoodboardSlotMeta[];
  layout: MoodboardLayoutNode;
}

export interface CollectionMoodboardConfig {
  templateId: MoodboardTemplateId;
  slotAssetIds: Array<number | null>;
}

export const MOODBOARD_TEMPLATES: readonly MoodboardTemplateDefinition[] = [
  {
    id: 'single',
    name: '单图全景',
    slotCount: 1,
    slots: [{ index: 0, label: '主图', shortLabel: '主' }],
    layout: { type: 'slot', slotIndex: 0 },
  },
  {
    id: 'duo-split',
    name: '左右对开',
    slotCount: 2,
    slots: [
      { index: 0, label: '左图', shortLabel: '左' },
      { index: 1, label: '右图', shortLabel: '右' },
    ],
    layout: {
      type: 'row',
      children: [
        { type: 'slot', slotIndex: 0 },
        { type: 'slot', slotIndex: 1 },
      ],
    },
  },
  {
    id: 'duo-focus',
    name: '左主右辅',
    slotCount: 2,
    slots: [
      { index: 0, label: '主图', shortLabel: '主' },
      { index: 1, label: '右图', shortLabel: '右' },
    ],
    layout: {
      type: 'row',
      children: [
        { type: 'slot', slotIndex: 0, flex: 1.45 },
        { type: 'slot', slotIndex: 1, flex: 1 },
      ],
    },
  },
  {
    id: 'triptych-left',
    name: '左主右双',
    slotCount: 3,
    slots: [
      { index: 0, label: '主图', shortLabel: '主' },
      { index: 1, label: '右上', shortLabel: '右上' },
      { index: 2, label: '右下', shortLabel: '右下' },
    ],
    layout: {
      type: 'row',
      children: [
        { type: 'slot', slotIndex: 0, flex: 1.45 },
        {
          type: 'col',
          flex: 1,
          children: [
            { type: 'slot', slotIndex: 1 },
            { type: 'slot', slotIndex: 2 },
          ],
        },
      ],
    },
  },
  {
    id: 'triptych-right',
    name: '左双右主',
    slotCount: 3,
    slots: [
      { index: 0, label: '主图', shortLabel: '主' },
      { index: 1, label: '左上', shortLabel: '左上' },
      { index: 2, label: '左下', shortLabel: '左下' },
    ],
    layout: {
      type: 'row',
      children: [
        {
          type: 'col',
          flex: 1,
          children: [
            { type: 'slot', slotIndex: 1 },
            { type: 'slot', slotIndex: 2 },
          ],
        },
        { type: 'slot', slotIndex: 0, flex: 1.45 },
      ],
    },
  },
  {
    id: 'triptych-columns',
    name: '三列并排',
    slotCount: 3,
    slots: [
      { index: 0, label: '左列', shortLabel: '左' },
      { index: 1, label: '中列', shortLabel: '中' },
      { index: 2, label: '右列', shortLabel: '右' },
    ],
    layout: {
      type: 'row',
      children: [
        { type: 'slot', slotIndex: 0 },
        { type: 'slot', slotIndex: 1 },
        { type: 'slot', slotIndex: 2 },
      ],
    },
  },
  {
    id: 'quad-hero',
    name: '主图三拼',
    slotCount: 4,
    slots: [
      { index: 0, label: '主图', shortLabel: '主' },
      { index: 1, label: '右上', shortLabel: '右上' },
      { index: 2, label: '右下左', shortLabel: '下左' },
      { index: 3, label: '右下右', shortLabel: '下右' },
    ],
    layout: {
      type: 'row',
      children: [
        { type: 'slot', slotIndex: 0, flex: 1.25 },
        {
          type: 'col',
          flex: 1,
          children: [
            { type: 'slot', slotIndex: 1, flex: 1 },
            {
              type: 'row',
              flex: 1,
              children: [
                { type: 'slot', slotIndex: 2 },
                { type: 'slot', slotIndex: 3 },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'quad-grid',
    name: '四格均分',
    slotCount: 4,
    slots: [
      { index: 0, label: '左上', shortLabel: '左上' },
      { index: 1, label: '右上', shortLabel: '右上' },
      { index: 2, label: '左下', shortLabel: '左下' },
      { index: 3, label: '右下', shortLabel: '右下' },
    ],
    layout: {
      type: 'col',
      children: [
        {
          type: 'row',
          flex: 1,
          children: [
            { type: 'slot', slotIndex: 0 },
            { type: 'slot', slotIndex: 1 },
          ],
        },
        {
          type: 'row',
          flex: 1,
          children: [
            { type: 'slot', slotIndex: 2 },
            { type: 'slot', slotIndex: 3 },
          ],
        },
      ],
    },
  },
] as const;

const TEMPLATE_BY_ID = new Map<MoodboardTemplateId, MoodboardTemplateDefinition>(
  MOODBOARD_TEMPLATES.map((template) => [template.id, template]),
);

export function getMoodboardTemplateDefinition(templateId: MoodboardTemplateId): MoodboardTemplateDefinition {
  return TEMPLATE_BY_ID.get(templateId) ?? MOODBOARD_TEMPLATES[3];
}

export function isMoodboardTemplateId(value: unknown): value is MoodboardTemplateId {
  return typeof value === 'string' && TEMPLATE_BY_ID.has(value as MoodboardTemplateId);
}

export function resolveDefaultMoodboardTemplate(coverCount: number): MoodboardTemplateId {
  if (coverCount <= 1) {
    return 'single';
  }
  if (coverCount === 2) {
    return 'duo-focus';
  }
  return 'triptych-left';
}

export function normalizeMoodboardConfig(raw: unknown): CollectionMoodboardConfig | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const candidate = raw as { templateId?: unknown; slotAssetIds?: unknown };
  if (!isMoodboardTemplateId(candidate.templateId)) {
    return null;
  }
  const definition = getMoodboardTemplateDefinition(candidate.templateId);
  const rawSlots = Array.isArray(candidate.slotAssetIds) ? candidate.slotAssetIds : [];
  const slotAssetIds: Array<number | null> = [];
  const seenIds = new Set<number>();

  for (let index = 0; index < definition.slotCount; index += 1) {
    const rawId = rawSlots[index];
    if (typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0 && !seenIds.has(rawId)) {
      seenIds.add(rawId);
      slotAssetIds.push(rawId);
    } else {
      slotAssetIds.push(null);
    }
  }

  return {
    templateId: definition.id,
    slotAssetIds,
  };
}

/**
 * Preserves assigned assets across template switches and restores previously configured
 * trailing slots (kept in `rememberedSlots`) when expanding back to a larger template.
 */
export function migrateMoodboardSlots(
  currentSlots: Array<number | null>,
  nextTemplateId: MoodboardTemplateId,
  rememberedSlots?: Array<number | null>,
): Array<number | null> {
  const nextTemplate = getMoodboardTemplateDefinition(nextTemplateId);
  const nextSlots: Array<number | null> = [];
  const usedIds = new Set<number>();

  for (let index = 0; index < nextTemplate.slotCount; index += 1) {
    const candidate =
      index < currentSlots.length
        ? currentSlots[index]
        : rememberedSlots && index < rememberedSlots.length
          ? rememberedSlots[index]
          : null;

    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0 && !usedIds.has(candidate)) {
      usedIds.add(candidate);
      nextSlots.push(candidate);
    } else {
      nextSlots.push(null);
    }
  }

  return nextSlots;
}

/**
 * Resolves display URIs per template slot. Deleted or removed asset IDs gracefully fall back
 * to unused default covers from the collection so the moodboard never shows broken tiles.
 */
export function resolveEffectiveSlotUris(
  config: CollectionMoodboardConfig | null,
  scopedUriMap: ReadonlyMap<number, string>,
  fallbackUris: readonly string[],
): { templateId: MoodboardTemplateId; slotUris: Array<string | null> } {
  const cleanFallbacks = fallbackUris.filter((uri): uri is string => Boolean(uri && uri.trim()));
  if (!config) {
    const defaultTemplate = resolveDefaultMoodboardTemplate(cleanFallbacks.length);
    const def = getMoodboardTemplateDefinition(defaultTemplate);
    return {
      templateId: defaultTemplate,
      slotUris: Array.from({ length: def.slotCount }, (_, i) => cleanFallbacks[i] ?? null),
    };
  }

  const def = getMoodboardTemplateDefinition(config.templateId);
  const slotUris: Array<string | null> = new Array(def.slotCount).fill(null);
  const usedUris = new Set<string>();

  for (let i = 0; i < def.slotCount; i += 1) {
    const assetId = config.slotAssetIds[i];
    if (typeof assetId === 'number' && assetId > 0) {
      const uri = scopedUriMap.get(assetId)?.trim();
      if (uri) {
        slotUris[i] = uri;
        usedUris.add(uri);
      }
    }
  }

  let fallbackCursor = 0;
  for (let i = 0; i < def.slotCount; i += 1) {
    if (slotUris[i]) {
      continue;
    }
    while (fallbackCursor < cleanFallbacks.length && usedUris.has(cleanFallbacks[fallbackCursor])) {
      fallbackCursor += 1;
    }
    if (fallbackCursor < cleanFallbacks.length) {
      slotUris[i] = cleanFallbacks[fallbackCursor];
      usedUris.add(cleanFallbacks[fallbackCursor]);
      fallbackCursor += 1;
    }
  }

  return {
    templateId: def.id,
    slotUris,
  };
}
