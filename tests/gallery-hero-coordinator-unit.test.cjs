const assert = require('node:assert/strict');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

test('galleryHeroCoordinator isolates concurrent gallery instances across nested navigation', async () => {
  const coordinator = loadTsModule('src/navigation/galleryHeroCoordinator.ts');
  coordinator.__resetGalleryHeroCoordinatorForTests();

  const hiddenByScope = { all: null, group: null };
  let groupScrollCalls = 0;

  const allHiddenSV = { value: -1 };
  const unregisterAll = coordinator.registerGalleryHeroTarget({
    scopeKey: 'all-images-normal',
    space: 'normal',
    measureAssetRect: async (id) => (id === 10 ? { x: 10, y: 20, width: 100, height: 150 } : null),
    scrollToAssetAndMeasure: async () => null,
    setHeroHiddenAssetId: (id) => {
      hiddenByScope.all = id;
      allHiddenSV.value = typeof id === 'number' && id > 0 ? id : -1;
    },
    heroHiddenAssetIdSV: allHiddenSV,
  });

  const unregisterGroup = coordinator.registerGalleryHeroTarget({
    scopeKey: 'group-images-normal-3',
    space: 'normal',
    measureAssetRect: async (id) => (id === 42 ? { x: 50, y: 80, width: 120, height: 160 } : null),
    scrollToAssetAndMeasure: async (id) => {
      groupScrollCalls += 1;
      return id === 99 ? { x: 60, y: 120, width: 120, height: 160 } : null;
    },
    setHeroHiddenAssetId: (id) => {
      hiddenByScope.group = id;
    },
  });

  assert.equal(coordinator.hasGalleryHeroTarget('all-images-normal'), true);
  assert.equal(coordinator.hasGalleryHeroTarget('group-images-normal-3'), true);

  // Unmounting GroupImages must NOT wipe AllImages registration
  unregisterGroup();
  assert.equal(coordinator.hasGalleryHeroTarget('group-images-normal-3'), false);
  assert.equal(coordinator.hasGalleryHeroTarget('all-images-normal'), true);

  const allRect = await coordinator.prepareGalleryHeroReturnTarget('all-images-normal', 10);
  assert.deepEqual(allRect, { x: 10, y: 20, width: 100, height: 150 });

  // Re-register group and verify direct hit skips scrollToAssetAndMeasure, while miss falls back to it
  const unregisterGroup2 = coordinator.registerGalleryHeroTarget({
    scopeKey: 'group-images-normal-3',
    space: 'normal',
    measureAssetRect: async (id) => (id === 42 ? { x: 50, y: 80, width: 120, height: 160 } : null),
    scrollToAssetAndMeasure: async (id) => {
      groupScrollCalls += 1;
      return id === 99 ? { x: 60, y: 120, width: 120, height: 160 } : null;
    },
    setHeroHiddenAssetId: (id) => {
      hiddenByScope.group = id;
    },
  });

  const directHit = await coordinator.prepareGalleryHeroReturnTarget('group-images-normal-3', 42);
  assert.deepEqual(directHit, { x: 50, y: 80, width: 120, height: 160 });
  assert.equal(groupScrollCalls, 0);

  const scrolledHit = await coordinator.prepareGalleryHeroReturnTarget('group-images-normal-3', 99);
  assert.deepEqual(scrolledHit, { x: 60, y: 120, width: 120, height: 160 });
  assert.equal(groupScrollCalls, 1);

  // Unpaged asset fast-fails with null
  const unpaged = await coordinator.prepareGalleryHeroReturnTarget('group-images-normal-3', 777);
  assert.equal(unpaged, null);

  // Fast refresh never triggers scrollToAssetAndMeasure
  const fastMiss = await coordinator.refreshGalleryHeroReturnTargetFast('group-images-normal-3', 99);
  assert.equal(fastMiss, null);
  assert.equal(groupScrollCalls, 2); // unchanged from unpaged check

  // Hidden asset state is scope-isolated and idempotent on clear
  assert.equal(coordinator.getGalleryHeroHiddenSharedValue('all-images-normal', 'normal'), allHiddenSV);
  assert.equal(coordinator.getGalleryHeroHiddenSharedValue('all-images-normal', 'personal'), null);
  coordinator.setGalleryHeroHiddenAsset('all-images-normal', 10);
  assert.equal(hiddenByScope.all, 10);
  assert.equal(allHiddenSV.value, 10);
  assert.equal(hiddenByScope.group, null);

  coordinator.clearGalleryHeroHiddenAsset('all-images-normal');
  coordinator.clearGalleryHeroHiddenAsset('all-images-normal');
  assert.equal(hiddenByScope.all, null);
  assert.equal(allHiddenSV.value, -1);

  // Space isolation & personal space lock purge
  let personalHidden = 55;
  coordinator.registerGalleryHeroTarget({
    scopeKey: 'personal-scope-1',
    space: 'personal',
    measureAssetRect: async () => ({ x: 1, y: 2, width: 80, height: 80 }),
    scrollToAssetAndMeasure: async () => null,
    setHeroHiddenAssetId: (id) => {
      personalHidden = id;
    },
  });
  // Wrong-space query must return null
  assert.equal(await coordinator.prepareGalleryHeroReturnTarget('personal-scope-1', 55, 'normal'), null);
  assert.ok(await coordinator.prepareGalleryHeroReturnTarget('personal-scope-1', 55, 'personal'));
  // Locking personal space clears personal targets and resets hidden state without touching normal targets
  coordinator.clearGalleryHeroTargetsBySpace('personal');
  assert.equal(personalHidden, null);
  assert.equal(coordinator.hasGalleryHeroTarget('personal-scope-1'), false);
  assert.equal(coordinator.hasGalleryHeroTarget('all-images-normal'), true);

  unregisterAll();
  unregisterGroup2();
  assert.equal(coordinator.hasGalleryHeroTarget('all-images-normal'), false);
});
