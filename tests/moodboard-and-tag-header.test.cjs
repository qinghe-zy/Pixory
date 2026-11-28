const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const root = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

function loadRepositoryModules() {
  const previousTsLoader = require.extensions['.ts'];
  require.extensions['.ts'] = function compileTypeScript(module, filename) {
    module._compile(
      ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: {
          esModuleInterop: true,
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText,
      filename,
    );
  };
  try {
    return {
      settingsRepository: require(path.join(root, 'src/database/repositories/settingsRepository.ts')).settingsRepository,
      imageRepository: require(path.join(root, 'src/database/repositories/imageRepository.ts')).imageRepository,
      groupRepository: require(path.join(root, 'src/database/repositories/groupRepository.ts')).groupRepository,
      tagRepository: require(path.join(root, 'src/database/repositories/tagRepository.ts')).tagRepository,
      ipRepository: require(path.join(root, 'src/database/repositories/ipRepository.ts')).ipRepository,
    };
  } finally {
    if (previousTsLoader) require.extensions['.ts'] = previousTsLoader;
    else delete require.extensions['.ts'];
  }
}

const moodboardTemplates = loadTsModule('src/utils/moodboardTemplates.ts');
const imageViewerMath = loadTsModule('src/utils/imageViewerMath.ts');
const {
  settingsRepository,
  imageRepository,
  groupRepository,
  tagRepository,
  ipRepository,
} = loadRepositoryModules();

class MoodboardSqliteTestDb {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(`
      CREATE TABLE ips (id INTEGER PRIMARY KEY, name TEXT NOT NULL, updatedAt TEXT NOT NULL);
      CREATE TABLE groups (
        id INTEGER PRIMARY KEY,
        ipId INTEGER NOT NULL,
        name TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'custom',
        sortOrder INTEGER NOT NULL DEFAULT 0,
        isPinned INTEGER NOT NULL DEFAULT 0,
        coverImageAssetId INTEGER,
        description TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE tags (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE TABLE image_assets (
        id INTEGER PRIMARY KEY,
        ipId INTEGER NOT NULL,
        importBatchId INTEGER,
        sourceOrder INTEGER,
        groupId INTEGER,
        mediaType TEXT NOT NULL DEFAULT 'image',
        originalFileUri TEXT NOT NULL DEFAULT '',
        thumbnailFileUri TEXT,
        coverThumbnailFileUri TEXT,
        originalFilename TEXT NOT NULL DEFAULT '',
        internalFilename TEXT NOT NULL DEFAULT '',
        width INTEGER NOT NULL DEFAULT 100,
        height INTEGER NOT NULL DEFAULT 100,
        durationMs INTEGER,
        mimeType TEXT NOT NULL DEFAULT 'image/jpeg',
        fileSize INTEGER NOT NULL DEFAULT 100,
        isFavorite INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        deletedAt TEXT,
        createdAt TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
        updatedAt TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
        lastViewedAt TEXT,
        lastPlaybackPositionMs INTEGER,
        previewStatus TEXT NOT NULL DEFAULT 'ready',
        contentHash TEXT,
        visualHash TEXT,
        dominantHex TEXT,
        dominantHue REAL
      );
      CREATE TABLE image_groups (
        imageAssetId INTEGER NOT NULL,
        groupId INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        PRIMARY KEY (imageAssetId, groupId)
      );
      CREATE TABLE image_tags (
        imageAssetId INTEGER NOT NULL,
        tagId INTEGER NOT NULL,
        createdAt TEXT NOT NULL,
        PRIMARY KEY (imageAssetId, tagId)
      );
      CREATE TABLE import_batches (
        id INTEGER PRIMARY KEY,
        ipId INTEGER NOT NULL
      );
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT,
        updatedAt TEXT NOT NULL
      );

      INSERT INTO ips (id, name, updatedAt) VALUES (1, 'Chuxia', '2026-11-26T00:00:00.000Z');
      INSERT INTO groups (id, ipId, name, type, sortOrder, isPinned, createdAt, updatedAt)
        VALUES (10, 1, '日常', 'custom', 0, 0, '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z'),
               (11, 1, '立绘', 'custom', 1, 0, '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z');
      INSERT INTO tags (id, name, createdAt, updatedAt)
        VALUES (20, '手书', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z'),
               (21, '场景', '2026-11-26T00:00:00.000Z', '2026-11-26T00:00:00.000Z');
      INSERT INTO image_assets (id, ipId, mediaType, originalFileUri, thumbnailFileUri, coverThumbnailFileUri, originalFilename, internalFilename, deletedAt)
        VALUES
          (101, 1, 'image', 'file:///orig-101.jpg', 'file:///thumb-101.jpg', NULL, 'a.jpg', '101.jpg', NULL),
          (102, 1, 'video', 'file:///orig-102.mp4', NULL, 'file:///vthumb-102.jpg', 'b.mp4', '102.mp4', NULL),
          (103, 1, 'image', 'file:///orig-103.jpg', 'file:///thumb-103.jpg', NULL, 'c.jpg', '103.jpg', '2026-11-26T01:00:00.000Z'),
          (104, 1, 'image', 'file:///orig-104.jpg', 'file:///thumb-104.jpg', NULL, 'd.jpg', '104.jpg', NULL),
          (105, 1, 'video', 'file:///orig-105.mp4', NULL, NULL, 'e.mp4', '105.mp4', NULL);
      INSERT INTO image_groups (imageAssetId, groupId, createdAt)
        VALUES (101, 10, '2026-11-26T00:00:00.000Z'), (102, 10, '2026-11-26T00:00:00.000Z'), (103, 10, '2026-11-26T00:00:00.000Z'), (105, 10, '2026-11-26T00:00:00.000Z');
      INSERT INTO image_tags (imageAssetId, tagId, createdAt)
        VALUES (101, 20, '2026-11-26T00:00:00.000Z'), (102, 20, '2026-11-26T00:00:00.000Z'), (104, 21, '2026-11-26T00:00:00.000Z'), (105, 20, '2026-11-26T00:00:00.000Z');
    `);
  }

  async runAsync(sql, ...params) {
    const info = this.db.prepare(sql).run(...params);
    return { changes: info.changes, lastInsertRowId: Number(info.lastInsertRowId) };
  }

  async getFirstAsync(sql, ...params) {
    return this.db.prepare(sql).get(...params) ?? null;
  }

  async getAllAsync(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  async withTransactionAsync(fn) {
    this.db.exec('BEGIN');
    try {
      const result = await fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  close() {
    this.db.close();
  }
}

test('moodboardTemplates exposes 8 valid templates and preserves/restores slots cleanly', () => {
  const {
    MOODBOARD_TEMPLATES,
    resolveDefaultMoodboardTemplate,
    normalizeMoodboardConfig,
    migrateMoodboardSlots,
    resolveEffectiveSlotUris,
  } = moodboardTemplates;

  assert.equal(MOODBOARD_TEMPLATES.length, 8);
  const seenIds = new Set();
  for (const tpl of MOODBOARD_TEMPLATES) {
    assert.ok(!seenIds.has(tpl.id), `duplicate template id ${tpl.id}`);
    seenIds.add(tpl.id);
    assert.equal(tpl.slots.length, tpl.slotCount);
    tpl.slots.forEach((slot, idx) => {
      assert.equal(slot.index, idx);
      assert.ok(slot.label.length > 0 && slot.shortLabel.length > 0);
    });
  }

  assert.equal(resolveDefaultMoodboardTemplate(0), 'single');
  assert.equal(resolveDefaultMoodboardTemplate(1), 'single');
  assert.equal(resolveDefaultMoodboardTemplate(2), 'duo-focus');
  assert.equal(resolveDefaultMoodboardTemplate(3), 'triptych-left');
  assert.equal(resolveDefaultMoodboardTemplate(4), 'triptych-left');

  assert.equal(normalizeMoodboardConfig(null), null);
  assert.equal(normalizeMoodboardConfig({ templateId: 'nonexistent', slotAssetIds: [1] }), null);
  assert.deepEqual(
    normalizeMoodboardConfig({ templateId: 'triptych-left', slotAssetIds: [10, 10, -5, 20, 30] }),
    { templateId: 'triptych-left', slotAssetIds: [10, null, null] },
  );

  // Shrinking from 4 to 2 then returning to 4 restores remembered slots
  const quadSlots = [101, 102, 103, 104];
  const duoSlots = migrateMoodboardSlots(quadSlots, 'duo-split', quadSlots);
  assert.deepEqual(duoSlots, [101, 102]);
  const restoredQuad = migrateMoodboardSlots(duoSlots, 'quad-grid', quadSlots);
  assert.deepEqual(restoredQuad, [101, 102, 103, 104]);

  // Scoped fallback fills missing/deleted slot without duplicating existing URIs
  const scopedMap = new Map([[101, 'file:///u101.jpg']]);
  const resolved = resolveEffectiveSlotUris(
    { templateId: 'triptych-left', slotAssetIds: [101, 999, null] },
    scopedMap,
    ['file:///u101.jpg', 'file:///fallback-a.jpg', 'file:///fallback-b.jpg'],
  );
  assert.equal(resolved.templateId, 'triptych-left');
  assert.deepEqual(resolved.slotUris, [
    'file:///u101.jpg',
    'file:///fallback-a.jpg',
    'file:///fallback-b.jpg',
  ]);
});

test('moodboard SQLite config persists, resolves scoped covers, and cascades cleanly on delete', async () => {
  const db = new MoodboardSqliteTestDb();
  try {
    // 1. Scoped lookup includes active group/tag members (including video cover), skips videos without thumbnails, and filters out deleted or foreign items
    const groupUris = await imageRepository.findScopedCoverUrisByIds(db, [101, 102, 103, 104, 105], { groupId: 10 });
    assert.deepEqual([...groupUris.entries()].sort((a, b) => a[0] - b[0]), [
      [101, 'file:///thumb-101.jpg'],
      [102, 'file:///vthumb-102.jpg'],
    ]);

    const recentGroupCovers = await imageRepository.findRecentCoverUrisByGroupId(db, 10, 4);
    assert.deepEqual(recentGroupCovers.sort(), ['file:///thumb-101.jpg', 'file:///vthumb-102.jpg']);

    const tagUris = await imageRepository.findScopedCoverUrisByIds(db, [101, 102, 104, 105], { tagId: 20 });
    assert.deepEqual([...tagUris.entries()].sort((a, b) => a[0] - b[0]), [
      [101, 'file:///thumb-101.jpg'],
      [102, 'file:///vthumb-102.jpg'],
    ]);

    // 2. Settings round-trip, export listing, and cascade clean on group delete, tag delete, and IP permanent delete
    await settingsRepository.setCollectionMoodboardConfig(db, 'group', 10, {
      templateId: 'quad-hero',
      slotAssetIds: [101, 102, null, null],
    });
    await settingsRepository.setCollectionMoodboardConfig(db, 'group', 11, {
      templateId: 'single',
      slotAssetIds: [101],
    });
    const savedGroupCfg = await settingsRepository.getCollectionMoodboardConfig(db, 'group', 10);
    assert.deepEqual(savedGroupCfg, { templateId: 'quad-hero', slotAssetIds: [101, 102, null, null] });
    const exportedList = await settingsRepository.listAllCollectionMoodboardConfigs(db);
    assert.equal(exportedList.length, 2);

    await groupRepository.deleteById(db, 10);
    assert.equal(await settingsRepository.getCollectionMoodboardConfig(db, 'group', 10), null);

    await settingsRepository.setCollectionMoodboardConfig(db, 'tag', 20, {
      templateId: 'triptych-right',
      slotAssetIds: [101, 102, null],
    });
    await settingsRepository.setCollectionMoodboardConfig(db, 'tag', 21, {
      templateId: 'single',
      slotAssetIds: [104],
    });
    await tagRepository.deleteById(db, 20);
    assert.equal(await settingsRepository.getCollectionMoodboardConfig(db, 'tag', 20), null);
    assert.notEqual(await settingsRepository.getCollectionMoodboardConfig(db, 'tag', 21), null);

    await tagRepository.deleteMany(db, [21]);
    assert.equal(await settingsRepository.getCollectionMoodboardConfig(db, 'tag', 21), null);

    await ipRepository.deletePermanentlyById(db, 1);
    assert.equal(await settingsRepository.getCollectionMoodboardConfig(db, 'group', 11), null);
  } finally {
    db.close();
  }
});

test('imageViewerMath enforces fit-center geometry, focal clamping, and edge pager handoff', () => {
  const {
    resolveViewerFittedSize,
    resolveZoomPanBounds,
    clampPanTranslation,
    resolveFocalPointZoomTranslation,
    shouldPanGestureHandoffToPager,
  } = imageViewerMath;

  // Portrait 600x1200 image inside landscape 800x400 viewport -> fitted size 200x400
  const portraitInLandscape = resolveViewerFittedSize(600, 1200, 800, 400, 'contain');
  assert.deepEqual(portraitInLandscape, { width: 200, height: 400 });

  // At 2x zoom, width = 400 <= 800 so maxTx === 0, height = 800 > 400 so maxTy = 200
  const bounds2x = resolveZoomPanBounds(200, 400, 800, 400, 2);
  assert.equal(bounds2x.maxTx, 0);
  assert.equal(bounds2x.maxTy, 200);

  // Horizontal swipe when maxTx === 0 MUST hand off cleanly to Pager, while vertical swipe pans image
  assert.equal(shouldPanGestureHandoffToPager(-30, 2, 0, 0, bounds2x, 'horizontal'), true);
  assert.equal(shouldPanGestureHandoffToPager(1, -30, 0, 0, bounds2x, 'horizontal'), false);

  // Landscape wide image zoomed 2.5x in 800x400 -> fitted 800x400 -> maxTx = 600, maxTy = 300
  const wideBounds = resolveZoomPanBounds(800, 400, 800, 400, 2.5);
  assert.equal(wideBounds.maxTx, 600);
  assert.equal(wideBounds.maxTy, 300);
  assert.deepEqual(clampPanTranslation(999, -999, wideBounds), { x: 600, y: -300 });

  // Focal double-tap near corner clamps safely inside bounds
  const focal = resolveFocalPointZoomTranslation(0, 0, 800, 400, 1, 2.5, 0, 0, 800, 400);
  assert.deepEqual(focal, { x: 600, y: 300 });

  // Not at edge: keep pan locked; at right edge dragging left (dx < 0): hand off to next page
  assert.equal(shouldPanGestureHandoffToPager(-20, 0, 0, 0, wideBounds, 'horizontal'), false);
  assert.equal(shouldPanGestureHandoffToPager(-20, 0, -600, 0, wideBounds, 'horizontal'), true);
  assert.equal(shouldPanGestureHandoffToPager(20, 0, -600, 0, wideBounds, 'horizontal'), false);
  assert.equal(shouldPanGestureHandoffToPager(20, 0, 600, 0, wideBounds, 'horizontal'), true);

  // width (cover) & original pixel-ratio sizing
  const coverWide = resolveViewerFittedSize(600, 1200, 400, 800, 'width');
  assert.deepEqual(coverWide, { width: 400, height: 800 });
  const coverWideLandscape = resolveViewerFittedSize(1600, 400, 400, 800, 'width');
  assert.deepEqual(coverWideLandscape, { width: 3200, height: 800 });
  const originalSized = resolveViewerFittedSize(2400, 1200, 400, 800, 'original', 3);
  assert.deepEqual(originalSized, { width: 800, height: 400 });
  assert.equal(shouldPanGestureHandoffToPager(0, -20, 0, -300, wideBounds, 'vertical'), true);

  // Android RecordingCanvas 100 MB safety cap (repro cases: 2560x25172 long strip & 9280x6944 64MP photo = 257,761,280 bytes)
  const {
    VIEWER_MAX_DECODE_PIXELS,
    VIEWER_MAX_DECODE_EDGE,
    resolveSafeViewerDecodeSize,
    clampViewerBoxToBudget,
  } = imageViewerMath;

  for (const mode of ['contain', 'width', 'original']) {
    const stripDecode = resolveSafeViewerDecodeSize(2560, 25172, 904, 407, mode, 3);
    assert.ok(stripDecode.width <= VIEWER_MAX_DECODE_EDGE && stripDecode.height <= VIEWER_MAX_DECODE_EDGE);
    assert.ok(stripDecode.width * stripDecode.height <= VIEWER_MAX_DECODE_PIXELS);
    assert.ok(stripDecode.width * stripDecode.height * 4 * 4 < 100 * 1024 * 1024);

    const photo64MpDecode = resolveSafeViewerDecodeSize(9280, 6944, 904, 407, mode, 3);
    assert.ok(photo64MpDecode.width <= VIEWER_MAX_DECODE_EDGE && photo64MpDecode.height <= VIEWER_MAX_DECODE_EDGE);
    assert.ok(photo64MpDecode.width * photo64MpDecode.height <= VIEWER_MAX_DECODE_PIXELS);
    assert.ok(photo64MpDecode.width * photo64MpDecode.height * 4 * 4 < 100 * 1024 * 1024);
  }

  // Unknown dimensions & small images
  const unknownDecode = resolveSafeViewerDecodeSize(null, undefined, 2000, 1500, 'width', 3);
  assert.ok(unknownDecode.width <= VIEWER_MAX_DECODE_EDGE && unknownDecode.height <= VIEWER_MAX_DECODE_EDGE);
  assert.ok(unknownDecode.width * unknownDecode.height <= VIEWER_MAX_DECODE_PIXELS);

  const smallDecode = resolveSafeViewerDecodeSize(800, 600, 904, 407, 'contain', 3);
  assert.equal(smallDecode.width, 800);
  assert.equal(smallDecode.height, 600);

  const clampedVisual = clampViewerBoxToBudget(904, 25000, 8192, 8192 * 8192);
  assert.ok(clampedVisual.height <= 8192 && clampedVisual.width >= 1);
});

test('TagsOverview header collapse, Group/Tag custom moodboard UI, and ImageViewer pager contracts hold', () => {
  // 1. TagsOverviewScreen sticky collapsible top header matches GlobalGroupsScreen without removing SearchBar stability
  const tagsOverview = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  assert.match(tagsOverview, /useCompactHeaderAnimation/);
  assert.match(tagsOverview, /useAnimatedScrollHandler/);
  assert.match(tagsOverview, /compactHeaderStyle/);
  assert.match(tagsOverview, /expandedHeaderStyle/);
  assert.match(tagsOverview, /heroAnimatedProps/);
  assert.match(tagsOverview, /FloatingFooterContext/);
  assert.match(tagsOverview, /compactHeader/);
  assert.match(tagsOverview, /<OrganizeSegmentedControl mode=\{mode\} onSelect=\{onSelectMode\} collapsed=\{true\}/);
  assert.match(tagsOverview, /loading=\{false\}/);
  assert.match(globalGroups, /heroAnimatedProps/);
  assert.match(globalGroups, /FloatingFooterContext/);

  // 2. Moodboard header, editor & migration/backup lifecycle contracts
  const header = readProjectFile('src/components/CollectionMoodboardHeader.tsx');
  assert.match(header, /export const MoodboardCollageCanvas/);
  assert.match(header, /export const MoodboardHeroOverlay/);
  assert.match(header, /slotClearBtn/);
  assert.match(
    header,
    /onSelectSlot\?\.\(slotIndex\)[\s\S]{0,400}<\/Pressable>\s*\{cleanUri && onClearSlot[\s\S]{0,200}style=\{\(\{ pressed \}\) => \[styles\.slotClearBtn/,
  );

  const editor = readProjectFile('src/components/MoodboardEditorModal.tsx');
  assert.match(editor, /MOODBOARD_TEMPLATES/);
  assert.match(editor, /<PersonalStealthCurtain space=\{space\}/);
  assert.match(editor, /handleAutoFill/);
  assert.match(editor, /numColumns=\{4\}/);
  assert.match(editor, /resolveCandidatePreviewUri/);
  assert.match(editor, /navigationBarTranslucent/);
  assert.match(editor, /modalErrorMessage/);

  const migrationService = readProjectFile('src/services/spaceMigrationService.ts');
  const backupService = readProjectFile('src/services/backupService.ts');
  assert.match(migrationService, /getCollectionMoodboardConfig/);
  assert.match(backupService, /listAllCollectionMoodboardConfigs/);
  assert.match(backupService, /moodboardConfigs/);

  for (const screenPath of ['src/screens/GroupImagesScreen.tsx', 'src/screens/TagResultScreen.tsx']) {
    const src = readProjectFile(screenPath);
    assert.match(src, /useCollectionMoodboard/);
    assert.match(src, /<MoodboardEditorModal/);
    assert.match(src, /resolvedTemplateId/);
    assert.match(src, /resolvedSlotUris/);
    assert.match(src, /moodboard\.reloadMoodboard\(\)/);
  }

  // 3. ImageViewerScreen & ZoomableImageCanvas pager clipping, snapping, RNGH arbitration, 100MB decode budget & privacy
  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  const canvas = readProjectFile('src/components/viewer/ZoomableImageCanvas.tsx');
  assert.match(canvas, /overflow:\s*'hidden'/);
  assert.match(viewer, /pagingEnabled/);
  assert.match(viewer, /PagerScrollView/);
  assert.match(viewer, /disallowInterruption=\{false\}/);
  assert.doesNotMatch(viewer, /<GestureDetector[\s\S]{0,80}<ScrollView/, 'Never wrap RN ScrollView inside GestureDetector (causes multi-child crash)');
  assert.match(canvas, /manualActivation\(true\)/);
  assert.match(canvas, /blocksExternalGesture/);
  assert.match(canvas, /isPanActive/);
  assert.match(canvas, /cancelAnimation\(scale\)/);
  assert.match(viewer, /handlePagerContainerLayout/);
  assert.match(viewer, /performResizeRealign/);
  assert.match(canvas, /resolveSafeViewerDecodeSize/);
  assert.match(canvas, /decodeTargetSize=\{safeDecodeSize\}/);
  assert.match(canvas, /<SecureImage[\s\S]{0,120}contentFit="contain"[\s\S]{0,120}decodeTargetSize=\{safeDecodeSize\}/);
  assert.match(viewer, /<AppActionSheet[\s\S]{0,300}space=\{context\.space\}/);

  const secureImage = readProjectFile('src/components/SecureImage.tsx');
  assert.match(secureImage, /decodeTargetSize\?:/);
  assert.match(secureImage, /uri:\s*trimmedUri,\s*width:\s*decodeWidth,\s*height:\s*decodeHeight/);
});
