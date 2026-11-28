const assert = require('node:assert/strict');
const test = require('node:test');
const pinyinMatch = require('pinyin-match');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

function loadCompletionModule() {
  return loadTsModule('src/taxonomy/taxonomyCompletion.ts', {
    'pinyin-match': pinyinMatch,
  });
}

test('computeSmartCompletions ranks exact, prefix, pinyin, fuzzy subsequence, and typo matches with highlight ranges', () => {
  const { computeSmartCompletions, splitHighlightSegments } = loadCompletionModule();

  const candidates = [
    { id: '1', label: '角色立绘', count: 18, data: { name: '角色立绘' } },
    { id: '2', label: '2026夏季活动', count: 6, data: { name: '2026夏季活动' } },
    { id: '3', label: '人设', count: 12, data: { name: '人设' } },
    { id: '4', label: '海报KV', count: 9, data: { name: '海报KV' } },
  ];

  // Exact match
  const exactRes = computeSmartCompletions(candidates, '角色立绘');
  assert.equal(exactRes.exactMatch?.candidate.id, '1');
  assert.equal(exactRes.items[0].matchKind, 'exact');
  assert.equal(exactRes.topAutocomplete, null);

  // Pinyin initials completion (IDE-style: jslh -> 角色立绘)
  const pinyinRes = computeSmartCompletions(candidates, 'jslh');
  assert.equal(pinyinRes.items[0]?.candidate.label, '角色立绘');
  assert.equal(pinyinRes.items[0]?.matchKind, 'pinyin');
  assert.equal(pinyinRes.topAutocomplete?.candidate.label, '角色立绘');
  const pinyinSegments = splitHighlightSegments(
    pinyinRes.items[0].candidate.label,
    pinyinRes.items[0].highlightRanges
  );
  assert.equal(pinyinSegments.filter((s) => s.highlighted).map((s) => s.text).join(''), '角色立绘');

  // Fuzzy subsequence completion (角立 -> 角色立绘; 夏活 -> 2026夏季活动)
  const fuzzyRes = computeSmartCompletions(candidates, '角立');
  assert.equal(fuzzyRes.items[0]?.candidate.label, '角色立绘');
  assert.equal(fuzzyRes.items[0]?.matchKind, 'fuzzy');
  const fuzzySegments = splitHighlightSegments(
    fuzzyRes.items[0].candidate.label,
    fuzzyRes.items[0].highlightRanges
  );
  assert.equal(fuzzySegments.filter((s) => s.highlighted).map((s) => s.text).join(''), '角立');

  const fuzzyEventRes = computeSmartCompletions(candidates, '夏活');
  assert.equal(fuzzyEventRes.items[0]?.candidate.label, '2026夏季活动');
  assert.equal(fuzzyEventRes.items[0]?.matchKind, 'fuzzy');

  // Reverse containment / near-duplicate warning (人设图 -> warns existing 人设)
  const typoRes = computeSmartCompletions(candidates, '人设图');
  assert.equal(typoRes.exactMatch, null);
  assert.ok(typoRes.similarWarnings.some((item) => item.candidate.label === '人设'));

  // One-character edit distance tolerance (海报K -> prefix; 人社 -> typo warning 人设)
  const editDistRes = computeSmartCompletions(candidates, '人社');
  assert.ok(editDistRes.similarWarnings.some((item) => item.candidate.label === '人设'));
});

test('composeGroupCategoryCatalog separates custom categories cleanly and folds legacy custom/uncategorized', () => {
  const groupsConst = loadTsModule('src/constants/groups.ts');
  const completionMod = loadCompletionModule();
  const eventsMod = loadTsModule('src/taxonomy/taxonomyEvents.ts');
  const groupService = loadTsModule('src/taxonomy/groupTaxonomyService.ts', {
    '../constants/groups': groupsConst,
    '../database': { groupRepository: {}, runWithDatabaseSpace: async () => undefined },
    './taxonomyCompletion': completionMod,
    './taxonomyEvents': eventsMod,
  });

  const catalog = groupService.composeGroupCategoryCatalog([
    { type: 'season', groupCount: 4 },
    { type: '设定稿', groupCount: 7 },
    { type: '草图集', groupCount: 2 },
    { type: 'custom', groupCount: 3 },
    { type: 'uncategorized', groupCount: 5 },
  ]);

  assert.equal(catalog.uncategorizedCount, 8);
  assert.deepEqual(
    catalog.customCategories.map((c) => ({ label: c.label, count: c.groupCount })),
    [
      { label: '设定稿', count: 7 },
      { label: '草图集', count: 2 },
    ]
  );
  assert.equal(catalog.builtInCategories.length, 4);
  assert.equal(catalog.builtInCategories.find((c) => c.value === 'season')?.groupCount, 4);

  const candidates = groupService.buildGroupCategoryCandidates(catalog);
  assert.ok(candidates.some((c) => c.label === '设定稿' && c.badge === '自定义分类'));
  assert.ok(candidates.some((c) => c.label === '季节/时段' && c.aliases?.includes('season')));
});

test('buildGroupNameCandidates flags same-IP conflicts and deduplicates cross-IP naming suggestions', () => {
  const groupsConst = loadTsModule('src/constants/groups.ts');
  const completionMod = loadCompletionModule();
  const eventsMod = loadTsModule('src/taxonomy/taxonomyEvents.ts');
  const groupService = loadTsModule('src/taxonomy/groupTaxonomyService.ts', {
    '../constants/groups': groupsConst,
    '../database': { groupRepository: {}, runWithDatabaseSpace: async () => undefined },
    './taxonomyCompletion': completionMod,
    './taxonomyEvents': eventsMod,
  });

  const candidates = groupService.buildGroupNameCandidates({
    currentIpGroups: [
      { id: 10, ipId: 1, name: '角色立绘', type: 'scene', sortOrder: 0, isPinned: false, coverImageAssetId: null, createdAt: '', updatedAt: '' },
    ],
    otherIpNameStats: [
      { name: '角色立绘', groupCount: 5, ipCount: 4, sampleType: 'scene' },
      { name: '宣传海报', groupCount: 3, ipCount: 3, sampleType: 'usage' },
    ],
  });

  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].label, '角色立绘');
  assert.equal(candidates[0].isConflict, true);
  assert.equal(candidates[0].badge, '本IP已有');
  assert.equal(candidates[1].label, '宣传海报');
  assert.equal(candidates[1].isConflict, false);
  assert.equal(candidates[1].badge, '其他IP常用');
});

test('buildTagCompletionCandidates excludes already selected tags and boosts current-IP frequent tags', () => {
  const completionMod = loadCompletionModule();
  const eventsMod = loadTsModule('src/taxonomy/taxonomyEvents.ts');
  const tagService = loadTsModule('src/taxonomy/tagTaxonomyService.ts', {
    '../database': { tagRepository: {}, runWithDatabaseSpace: async () => undefined },
    './taxonomyCompletion': completionMod,
    './taxonomyEvents': eventsMod,
  });

  const candidates = tagService.buildTagCompletionCandidates(
    [
      { id: 1, name: '立绘', imageCount: 15, ipImageCount: 6, isRecent: true, lastUsedAt: null, createdAt: '', updatedAt: '' },
      { id: 2, name: '夜景', imageCount: 20, ipImageCount: 0, isRecent: false, lastUsedAt: null, createdAt: '', updatedAt: '' },
      { id: 3, name: '封面', imageCount: 4, ipImageCount: 0, isRecent: true, lastUsedAt: null, createdAt: '', updatedAt: '' },
    ],
    { excludeNames: ['封面'] }
  );

  assert.equal(candidates.length, 2);
  const standee = candidates.find((c) => c.label === '立绘');
  const night = candidates.find((c) => c.label === '夜景');
  assert.ok(standee && night);
  assert.equal(standee.badge, '本IP常用');
  assert.ok((standee.priorityBoost ?? 0) > (night.priorityBoost ?? 0));
});

test('computeSmartCompletions ranks exact matches above higher-count prefix matches and preserves UTF-16 surrogate pairs', () => {
  const { computeSmartCompletions, splitHighlightSegments } = loadCompletionModule();

  const exactRes = computeSmartCompletions(
    [
      { id: '1', label: '立绘参考', count: 500, priorityBoost: 40, data: { name: '立绘参考' } },
      { id: '2', label: '立绘', count: 1, priorityBoost: 0, data: { name: '立绘' } },
    ],
    '立绘'
  );
  assert.equal(exactRes.items[0]?.candidate.label, '立绘');
  assert.equal(exactRes.items[0]?.isExact, true);

  const emojiRes = computeSmartCompletions(
    [{ id: 'e1', label: '🔥核心立绘', count: 5, data: { name: '🔥核心立绘' } }],
    '🔥立'
  );
  assert.equal(emojiRes.items[0]?.matchKind, 'fuzzy');
  const segments = splitHighlightSegments(
    emojiRes.items[0].candidate.label,
    emojiRes.items[0].highlightRanges
  );
  assert.equal(segments.map((s) => s.text).join(''), '🔥核心立绘');
  for (const segment of segments) {
    assert.ok(!/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(segment.text), 'highlight slice must never split UTF-16 surrogate pairs');
  }
});
