const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  TRIAGE_EDGE_BACK_GUARD_DP,
  TRIAGE_UNDO_STACK_LIMIT,
  pickQuickGroupShortcuts,
  popTriageUndoEntry,
  pushTriageUndoEntry,
  reconcileIncrementalInboxThreshold,
  resolveEffectiveUpwardAction,
  resolveTriageSwipeDecision,
  resolveUpwardTargetPreview,
  shouldRemoveAfterGroupAssign,
  shouldRemoveAfterTagSave,
  shouldShowIncrementalInboxBanner,
} = loadTsModule('src/utils/quickOrganizeTriage.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('resolveTriageSwipeDecision maps right=favorite, left=skip, up=apply-last-or-group (never right=trash)', () => {
  assert.equal(resolveTriageSwipeDecision(96, 8, 120, 0), 'favorite');
  assert.equal(resolveTriageSwipeDecision(-96, 10, -120, 0), 'skip');
  assert.equal(resolveTriageSwipeDecision(10, -90, 0, -200), 'apply-last-or-group');
  assert.equal(resolveTriageSwipeDecision(30, 10, 50, 0), 'none');
  assert.equal(TRIAGE_EDGE_BACK_GUARD_DP, 20);
});

test('cross-IP upward action safety: IP A group action degrades to picker on IP B, while tags/favorite remain valid', () => {
  const ipAGroupAction = { type: 'group', groupId: 3, ipId: 10, label: '概念设定' };

  // Same IP + valid group -> allowed
  const sameIpValid = resolveEffectiveUpwardAction(ipAGroupAction, 10, new Set([3, 4]));
  assert.deepEqual(sameIpValid, ipAGroupAction);
  assert.equal(resolveUpwardTargetPreview(sameIpValid).label, '↑ 归入 · 概念设定');
  assert.equal(resolveUpwardTargetPreview(sameIpValid).hasAction, true);

  // Different IP -> MUST reject to prevent cross-IP group corruption
  const crossIpBlocked = resolveEffectiveUpwardAction(ipAGroupAction, 20, new Set([3, 4]));
  assert.equal(crossIpBlocked, null);
  const fallbackPreview = resolveUpwardTargetPreview(crossIpBlocked);
  assert.equal(fallbackPreview.hasAction, false);
  assert.equal(fallbackPreview.label, '↑ 选择分组');

  // Same IP but deleted/missing group -> degrades safely to null
  assert.equal(resolveEffectiveUpwardAction(ipAGroupAction, 10, new Set([4, 5])), null);

  // Tags & favorite actions are legal across IPs
  const tagAction = { type: 'tags', tags: ['立绘', '草稿'], label: '立绘、草稿' };
  assert.deepEqual(resolveEffectiveUpwardAction(tagAction, 20, new Set()), tagAction);
  assert.equal(resolveUpwardTargetPreview(tagAction).label, '↑ 贴标 · #立绘');

  const favAction = { type: 'favorite', label: '收藏' };
  assert.deepEqual(resolveEffectiveUpwardAction(favAction, 20, new Set()), favAction);
  assert.equal(resolveUpwardTargetPreview(favAction).label, '↑ 沿用 · 收藏');
});

test('queue-removal helpers keep quick-group fly-out strictly aligned with active queue mode', () => {
  assert.equal(shouldRemoveAfterGroupAssign('ungrouped', 0), true);
  assert.equal(shouldRemoveAfterGroupAssign('untagged', 0), false);
  assert.equal(shouldRemoveAfterGroupAssign('all-incomplete', 0), false);
  assert.equal(shouldRemoveAfterGroupAssign('all-incomplete', 2), true);

  assert.equal(shouldRemoveAfterTagSave('untagged', 0), true);
  assert.equal(shouldRemoveAfterTagSave('ungrouped', 0), false);
  assert.equal(shouldRemoveAfterTagSave('all-incomplete', 0), false);
  assert.equal(shouldRemoveAfterTagSave('all-incomplete', 1), true);
});

test('30-step undo stack supports skip/favorite/group/tags/trash, caps cleanly, and pops LIFO', () => {
  let stack = [];
  for (let i = 0; i < 34; i += 1) {
    stack = pushTriageUndoEntry(stack, { kind: 'skip', imageId: i, previousIndex: i });
  }
  stack = pushTriageUndoEntry(stack, { kind: 'tags', imageId: 99, label: '立绘', previousIndex: 2 });
  assert.equal(stack.length, TRIAGE_UNDO_STACK_LIMIT);
  const { entry, nextStack } = popTriageUndoEntry(stack);
  assert.equal(entry.kind, 'tags');
  assert.equal(entry.imageId, 99);
  assert.equal(nextStack.length, TRIAGE_UNDO_STACK_LIMIT - 1);
});

test('pickQuickGroupShortcuts prioritizes recent groups and caps at 3', () => {
  const groups = [
    { id: 1, name: 'A' },
    { id: 2, name: 'B' },
    { id: 3, name: 'C' },
    { id: 4, name: 'D' },
  ];
  const picked = pickQuickGroupShortcuts(groups, [4, 2], 3);
  assert.deepEqual(
    picked.map((g) => g.id),
    [4, 2, 1],
  );
  assert.deepEqual(pickQuickGroupShortcuts([], [1], 3), []);
});

test('incremental inbox banner stays silent until new imports raise count above threshold and ratchets down on cleanup', () => {
  assert.equal(shouldShowIncrementalInboxBanner(5, 0), true);
  assert.equal(shouldShowIncrementalInboxBanner(5, 5), false);
  assert.equal(shouldShowIncrementalInboxBanner(4, 5), false);
  assert.equal(shouldShowIncrementalInboxBanner(6, 5), true);
  assert.equal(shouldShowIncrementalInboxBanner(0, 0), false);

  // User dismisses at 10, organizes down to 4 -> threshold ratchets down to 4 -> new import to 6 wakes banner
  const ratcheted = reconcileIncrementalInboxThreshold(4, 10);
  assert.equal(ratcheted, 4);
  assert.equal(shouldShowIncrementalInboxBanner(4, ratcheted), false);
  assert.equal(shouldShowIncrementalInboxBanner(6, ratcheted), true);
});

test('WP2 structural guardrails: Organize monochrome pill, 3-mode count, darkroom triage contain/undo/privacy, and clean dashed virtual slices', () => {
  const organizeShared = readFile('src/components/OrganizeShared.tsx');
  assert.equal(organizeShared.includes('OrganizeInboxProvider'), true, 'OrganizeShared must export OrganizeInboxProvider');
  assert.equal(organizeShared.includes('inboxPillCompact'), true, 'OrganizeInboxPill must support compact mode on <380dp screens');
  const organizeScreen = readFile('src/screens/OrganizeScreen.tsx');
  assert.equal(organizeScreen.includes('<OrganizeInboxProvider'), true, 'OrganizeScreen must provide inbox count & navigation');

  const imageRepo = readFile('src/database/repositories/imageRepository.ts');
  const countFnStart = imageRepo.indexOf('async countNeedsOrganizing(');
  const countFnSnippet = imageRepo.slice(countFnStart, countFnStart + 900);
  assert.equal(countFnSnippet.includes("mode === 'untagged'"), true, 'countNeedsOrganizing must support untagged mode');
  assert.equal(countFnSnippet.includes("mode === 'all-incomplete'"), true, 'countNeedsOrganizing must support all-incomplete mode');

  const homeScreen = readFile('src/screens/HomeLibraryScreen.tsx');
  assert.equal(homeScreen.includes('reconcileIncrementalInboxThreshold'), true);
  assert.equal(homeScreen.includes('personalInboxDismissedThreshold'), true);

  const triageSrc = readFile('src/utils/quickOrganizeTriage.ts');
  assert.match(
    triageSrc,
    /export function resolveTriageSwipeDecision[\s\S]{0,200}'worklet';/,
    'resolveTriageSwipeDecision must carry worklet directive to prevent Android swipe crash',
  );

  const quick = readFile('src/screens/QuickOrganizeScreen.tsx');
  assert.equal(quick.includes('ContactSheetLoupeModal'), true);
  assert.equal(quick.includes('initialPickMode'), true);
  assert.equal(quick.includes('PanResponder'), false, 'legacy PanResponder must be replaced by RNGH v2');
  assert.equal(quick.includes('contentFit="contain"'), true, 'darkroom cards must use contain to prevent 1:3 / 21:9 cropping');
  assert.equal(quick.includes('captureBatchUndoSnapshot'), true, 'must reuse batchUndoService snapshots');
  assert.equal(quick.includes('emitAssetRestored'), true, 'trash undo must emit asset restored event');
  assert.equal(quick.includes('resolveEffectiveUpwardAction'), true, 'must enforce cross-IP upward action guard');
  assert.equal(quick.includes('TRIAGE_EDGE_BACK_GUARD_DP'), true, 'card drag must guard 20dp Android edge-back zone');
  assert.equal(quick.includes('暗房收工'), true, 'must render darkroom completion empty state');
  assert.equal(quick.includes('PersonalStealthCurtain'), true, 'must include privacy stealth curtain');
  assert.equal(quick.includes('useReducedMotion'), true, 'must respect reduced motion');

  const rail = readFile('src/components/gallery/IpChaptersRail.tsx');
  assert.equal(rail.includes('SMART'), false, 'virtual slices must omit English SMART badge');
  assert.equal(rail.includes('AUTO'), false, 'virtual slices must omit English AUTO badge');
  assert.equal(rail.includes("borderStyle: 'dashed'"), true, 'virtual slices must use dashed outline');
  assert.equal(rail.includes('borderRadius: radius.sm'), true, 'Android dashed outline requires borderRadius > 0');
  assert.equal(rail.includes('收藏精选'), true, 'virtual slices must include favorites slice');
  assert.equal(rail.includes('最近导入'), true, 'virtual slices must include recent imports slice');

  // Cross-module milestone sign-off guardrails (privacy cleanup + zero double-reload + space race guard)
  const prefs = readFile('src/services/mediaExperiencePreferences.ts');
  assert.equal(
    prefs.includes("registerPersonalSessionCleanup('mediaExperiencePreferences', clearPersonalZineExportPreferences)"),
    true,
    'mediaExperiencePreferences must register personal session cleanup for lastExhibitionMode/sweep hints',
  );
  assert.equal(
    quick.includes("registerPersonalSessionCleanup('quickOrganizeScreen'"),
    true,
    'QuickOrganizeScreen must purge personal triage memory on session lock/reset',
  );
  assert.equal(
    organizeScreen.includes('countReqIdRef'),
    true,
    'OrganizeScreen must guard inbox count fetches against cross-space async races',
  );
  const contactSheet = readFile('src/components/gallery/ContactSheetLoupeModal.tsx');
  assert.equal(
    contactSheet.includes('if (onDeleted) {\n        onDeleted();\n      } else {\n        onChanged?.();\n      }'),
    true,
    'ContactSheetLoupeModal batch delete must not double-fire onChanged and onDeleted',
  );
});
