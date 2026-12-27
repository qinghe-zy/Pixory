const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  CONTACT_SHEET_AUTO_SCROLL_EDGE_DP,
  CONTACT_SHEET_AUTO_SCROLL_MAX_PX_PER_SEC,
  CONTACT_SHEET_EDGE_GUARD_DP,
  CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP,
  CONTACT_SHEET_LOUPE_PICK_HOLD_MS,
  beginSweepStroke,
  classifySweepGestureDelta,
  computeSweepResult,
  isInsideContactSheetEdgeGuard,
  pruneSelectedIdsAgainstPool,
  resolveContactSheetAutoScrollSpeed,
  resolveContactSheetDockCapabilities,
  shouldActivateHorizontalSweep,
} = loadTsModule('src/utils/contactSheetSweepSelect.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('cone-angle gate enforces <= 33.7° horizontal sweep and yields vertical scrolls immediately', () => {
  assert.equal(shouldActivateHorizontalSweep(11, 0), false, 'below 12dp min dx');
  assert.equal(shouldActivateHorizontalSweep(12, 7), true, 'clean horizontal sweep');
  assert.equal(shouldActivateHorizontalSweep(-18, 10), true, 'leftward horizontal sweep');
  assert.equal(shouldActivateHorizontalSweep(15, 11), false, 'diagonal ~36° must fail for scroll');
  assert.equal(shouldActivateHorizontalSweep(14, 24), false, 'vertical scroll must fail');
  assert.ok(CONTACT_SHEET_LOUPE_PICK_HOLD_MS >= 380 && CONTACT_SHEET_LOUPE_PICK_HOLD_MS <= 450);
  assert.ok(CONTACT_SHEET_LOUPE_MOVE_DEADZONE_DP <= 6);

  // Early vertical yield removes scroll deadzone on FlatList
  assert.equal(classifySweepGestureDelta(4, 3), 'pending');
  assert.equal(classifySweepGestureDelta(14, 6), 'activate');
  assert.equal(classifySweepGestureDelta(2, 7), 'fail', '7dp vertical drag yields immediately to FlatList');
  assert.equal(classifySweepGestureDelta(7, 7), 'fail', '45° diagonal drag yields immediately to FlatList');
  assert.equal(classifySweepGestureDelta(10, 12), 'fail', 'steep drag >= 12dp dy fails sweep');
});

test('22dp 35mm sprocket edge guard protects Android system edge-back gesture', () => {
  assert.ok(CONTACT_SHEET_EDGE_GUARD_DP >= 20 && CONTACT_SHEET_EDGE_GUARD_DP <= 24);
  assert.equal(isInsideContactSheetEdgeGuard(10, 390), true);
  assert.equal(isInsideContactSheetEdgeGuard(380, 390), true);
  assert.equal(isInsideContactSheetEdgeGuard(28, 390), false);
  assert.equal(isInsideContactSheetEdgeGuard(360, 390), false);
});

test('anchor-range sweep preserves insertion order, reverses cleanly, handles boundaries, and prunes stale IDs', () => {
  const ids = [101, 102, 103, 104, 105, 106, 107, 108];

  // Out-of-bounds / empty pool guards
  assert.equal(beginSweepStroke([], [], 0), null);
  assert.equal(beginSweepStroke(ids, [], -1), null);
  assert.equal(beginSweepStroke(ids, [], 99), null);

  // Start with 101 already selected; sweep forward from 103 (index 2) to 106 (index 5)
  const stroke1 = beginSweepStroke(ids, [101], 2);
  assert.equal(stroke1.strokeAction, 'select');
  const fwd = computeSweepResult(ids, stroke1, 5);
  assert.deepEqual(fwd.nextSelectedOrder, [101, 103, 104, 105, 106]);
  assert.equal(fwd.previewDeselectIds.size, 0);

  // Reverse drag back from index 5 to index 3 WITHOUT lifting finger -> 105 & 106 revert cleanly, 101 intact
  const rev = computeSweepResult(ids, stroke1, 3);
  assert.deepEqual(rev.nextSelectedOrder, [101, 103, 104]);

  // Backward sweep from index 5 to index 3 adds items in finger travel direction (106 -> 105 -> 104)
  const strokeBack = beginSweepStroke(ids, [], 5);
  const backRes = computeSweepResult(ids, strokeBack, 3);
  assert.deepEqual(backRes.nextSelectedOrder, [106, 105, 104]);

  // Start a deselect stroke on already-selected 104 (index 3) and sweep backward to index 1
  const stroke2 = beginSweepStroke(ids, [101, 103, 104, 107], 3);
  assert.equal(stroke2.strokeAction, 'deselect');
  const desel = computeSweepResult(ids, stroke2, 1);
  assert.deepEqual(desel.nextSelectedOrder, [101, 107]);
  assert.equal(desel.previewDeselectIds.has(103), true);
  assert.equal(desel.previewDeselectIds.has(104), true);
  assert.equal(desel.previewDeselectIds.has(101), false);

  // Reverse deselect back to index 3 -> 103 restored automatically with insertion order intact!
  const deselRev = computeSweepResult(ids, stroke2, 3);
  assert.deepEqual(deselRev.nextSelectedOrder, [101, 103, 107]);
  assert.equal(deselRev.previewDeselectIds.has(103), false);
  assert.equal(deselRev.previewDeselectIds.has(104), true);

  // Prune stale IDs while strictly preserving insertion order
  assert.deepEqual(
    pruneSelectedIdsAgainstPool([107, 101, 999, 103], new Set([101, 103, 107])),
    [107, 101, 103],
  );
});

test('edge auto-scroll speed ramps smoothly near top and bottom 64dp zones and respects bounds', () => {
  assert.equal(CONTACT_SHEET_AUTO_SCROLL_EDGE_DP, 64);
  assert.equal(CONTACT_SHEET_AUTO_SCROLL_MAX_PX_PER_SEC, 520);
  assert.equal(resolveContactSheetAutoScrollSpeed(0, 600), -520);
  assert.ok(resolveContactSheetAutoScrollSpeed(10, 600) < 0);
  assert.equal(resolveContactSheetAutoScrollSpeed(300, 600), 0);
  assert.ok(resolveContactSheetAutoScrollSpeed(590, 600) > 0);
  assert.equal(resolveContactSheetAutoScrollSpeed(600, 600), 520);
  assert.equal(resolveContactSheetAutoScrollSpeed(20, 100), 0, 'ultra-short stage disables auto-scroll safely');
});

test('dock capability policy enforces 2-4 photo compare, same-IP group/stack, collapsed-stack semantics, and personal-space AI redline', () => {
  // 0 and 1 item boundaries
  const emptyCaps = resolveContactSheetDockCapabilities([], { space: 'normal', hasSendToAiHandler: true });
  assert.equal(emptyCaps.canGroup, false);
  assert.equal(emptyCaps.showCompare, false);
  assert.equal(emptyCaps.showStack, false);
  assert.equal(emptyCaps.showMoreMenu, false);

  const singleCaps = resolveContactSheetDockCapabilities(
    [{ id: 1, ipId: 10, mediaType: 'image', isFavorite: false }],
    { space: 'normal', hasSendToAiHandler: true },
  );
  assert.equal(singleCaps.canGroup, true);
  assert.equal(singleCaps.showCompare, false);
  assert.equal(singleCaps.showStack, false);

  const twoSameIp = [
    { id: 1, ipId: 10, mediaType: 'image', isFavorite: true },
    { id: 2, ipId: 10, mediaType: 'image', isFavorite: true },
  ];
  const normalCaps = resolveContactSheetDockCapabilities(twoSameIp, {
    space: 'normal',
    hasSendToAiHandler: true,
  });
  assert.equal(normalCaps.canGroup, true);
  assert.equal(normalCaps.showCompare, true);
  assert.equal(normalCaps.showStack, true);
  assert.equal(normalCaps.showSendToAi, true);
  assert.equal(normalCaps.allSelectedFavorite, true);

  // Selecting 1 collapsed stack cover (expanded to 3 photos): allows Compare & Group, forbids self-Stack
  const singleCollapsedStackCaps = resolveContactSheetDockCapabilities(
    [
      { id: 1, ipId: 10, mediaType: 'image' },
      { id: 2, ipId: 10, mediaType: 'image' },
      { id: 3, ipId: 10, mediaType: 'image' },
    ],
    { space: 'normal', selectedCardCount: 1 },
  );
  assert.equal(singleCollapsedStackCaps.showCompare, true);
  assert.equal(singleCollapsedStackCaps.showStack, false);
  assert.equal(singleCollapsedStackCaps.canGroup, true);

  // Cross-IP selection: forbids Group and Stack while preserving Move IP
  const crossIpCaps = resolveContactSheetDockCapabilities(
    [
      { id: 1, ipId: 10, mediaType: 'image' },
      { id: 2, ipId: 20, mediaType: 'image' },
    ],
    { space: 'normal', hasSendToAiHandler: true },
  );
  assert.equal(crossIpCaps.canGroup, false, 'cross-IP selection must forbid single-IP group assignment');
  assert.equal(crossIpCaps.showStack, false, 'cross-IP selection must forbid version stacking');
  assert.equal(crossIpCaps.showMoveIp, true);
  assert.equal(crossIpCaps.showCompare, true);

  // Privacy redline: personal space MUST hide "Send to AI"
  const personalCaps = resolveContactSheetDockCapabilities(twoSameIp, {
    space: 'personal',
    hasSendToAiHandler: true,
  });
  assert.equal(personalCaps.showSendToAi, false, 'personal space must never expose direct Send to AI');

  // >4 photos hides Compare
  const fivePhotos = [1, 2, 3, 4, 5].map((id) => ({ id, ipId: 10, mediaType: 'image' }));
  assert.equal(
    resolveContactSheetDockCapabilities(fivePhotos, { space: 'normal' }).showCompare,
    false,
  );
});

test('WP1 structural contract: RNGH v2 guardrails, 5-slot dock + floating capsule, batchUndoService, stack expansion, and 4 hosts', () => {
  const modal = readFile('src/components/gallery/ContactSheetLoupeModal.tsx');
  assert.equal(modal.includes('.hitSlop(edgeHitSlop)'), true, 'both sweepPan & loupePan must guard 22dp sprocket rails natively');
  assert.equal(modal.includes('classifySweepGestureDelta'), true, 'must use early vertical-yield cone classifier');
  assert.equal(modal.includes('.onTouchesUp('), true, 'manualActivation sweep must fail cleanly on unactivated touch-up');
  assert.equal(modal.includes('.onTouchesCancelled('), true, 'must terminate auto-scroll rAF on touch cancel');
  assert.equal(modal.includes("AppState.addEventListener('change'"), true, 'must stop auto-scroll rAF on app background');
  assert.equal(modal.includes('onContentSizeChange'), true, 'must track contentHeight for frame-0 auto-scroll');
  assert.equal(modal.includes('itemCountShared'), true, 'must avoid tearing down active sweep gesture on onLoadMore');
  assert.equal(modal.includes('useReducedMotion'), true, 'must respect useReducedMotion');
  assert.equal(modal.includes('captureBatchUndoSnapshot'), true, 'must reuse batchUndoService for favorite & soft-delete');
  assert.equal(modal.includes('emitAssetRestored'), true, 'soft-delete undo must emit asset restored events');
  assert.equal(modal.includes('findLiveMembersByStackIds'), true, 'must expand collapsed stacks for whole-stack batch ops');
  assert.equal(modal.includes('floatingContextCapsule'), true, 'contextual Compare/Stack must float above fixed 5-slot dock');
  assert.equal(modal.includes('deselectFadeVeil'), true, 'deselect preview must overlay semi-transparent fade veil');
  assert.equal(modal.includes('emptyStage'), true, 'must render designed empty state when 0 frames remain');
  assert.equal(modal.includes('borderRadius: 2'), true, 'Android dashed border requires non-zero borderRadius');
  assert.equal(modal.includes('if (curHit !== null && curHit !== anchorHit)'), true, 'fast 2-cell flick must capture second cell in onStart');
  assert.equal(modal.includes('const clampedX = Math.max('), true, 'active sweep & auto-scroll must clamp X to grid edges to prevent skipped rows');

  const sheet = readFile('src/components/gallery/ContactSheetDarkroomSheet.tsx');
  assert.equal(sheet.includes('groupRepository.findAll'), false, 'darkroom sheet must never load cross-IP groups');
  assert.equal(sheet.includes('emitAssetPatched(space, item.id'), true, 'sheet undo must sync assetMutationEvents');

  // All 4 primary host screens must mount ContactSheetLoupeModal with enableBatchManagement
  for (const hostPath of [
    'src/screens/GlobalAssetWorkspaceScreen.tsx',
    'src/screens/AllImagesScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
    'src/screens/IpDetailScreen.tsx',
  ]) {
    const src = readFile(hostPath);
    assert.equal(src.includes('ContactSheetLoupeModal'), true, `${hostPath} must mount ContactSheetLoupeModal`);
    assert.equal(src.includes('enableBatchManagement'), true, `${hostPath} must enable batch management`);
  }
  const groupScreen = readFile('src/screens/GroupImagesScreen.tsx');
  assert.equal(groupScreen.includes('onSendToAi={onSendToAi}'), true, 'GroupImagesScreen must wire onSendToAi to ContactSheet');
});
