const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  ZINE_MAX_IMAGES_PER_VOLUME,
  sortImagesForDeterministicVolumes,
  buildZineVolumeSummaries,
  buildZineBook,
} = loadTsModule('src/utils/zineLayoutEngine.ts');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

function makeChronologicalPool(count) {
  const palette = ['#355070', '#E56B6F', '#2A9D8F', '#E9C46A', '#6D597A'];
  const baseMs = Date.parse('2026-01-01T00:00:00.000Z');
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    ipId: 7,
    mediaType: 'image',
    originalFilename: `frame_${i + 1}.jpg`,
    originalFileUri: `file:///frame_${i + 1}.jpg`,
    width: i % 3 === 0 ? 1920 : i % 3 === 1 ? 1200 : 1200,
    height: i % 3 === 0 ? 1080 : i % 3 === 1 ? 1600 : 1200,
    dominantHex: palette[i % palette.length],
    paletteJson: JSON.stringify([palette[i % palette.length], palette[(i + 1) % palette.length]]),
    isFavorite: i % 11 === 0,
    createdAt: new Date(baseMs + i * 86_400_000).toISOString(),
  }));
}

test('WP1: deterministic chronological volumes partition 120 images with zero omissions and zero duplicates', () => {
  const pool = makeChronologicalPool(120);
  // Shuffle input order to verify deterministic sort stability
  const scrambled = [...pool].reverse();
  const sorted = sortImagesForDeterministicVolumes(scrambled);
  assert.equal(sorted.length, 120);
  // Newest first (descending createdAt)
  assert.equal(sorted[0].id, 120);
  assert.equal(sorted[sorted.length - 1].id, 1);

  const summaries = buildZineVolumeSummaries(scrambled, ZINE_MAX_IMAGES_PER_VOLUME);
  assert.equal(summaries.length, 3);
  assert.equal(summaries[0].label, 'VOL.01');
  assert.equal(summaries[0].imageCount, 54);
  assert.equal(summaries[1].label, 'VOL.02');
  assert.equal(summaries[1].imageCount, 54);
  assert.equal(summaries[2].label, 'VOL.03');
  assert.equal(summaries[2].imageCount, 12);

  // Build all 3 volumes and verify exact partition of all 120 image IDs
  const seenIds = new Set();
  for (let volIdx = 0; volIdx < 3; volIdx += 1) {
    const book = buildZineBook({
      ipName: 'CHUXIA',
      images: scrambled,
      seed: 1001 + volIdx,
      editionMode: 'volume',
      volumeIndex: volIdx,
    });
    assert.equal(book.editionMode, 'volume');
    assert.equal(book.volumeIndex, volIdx);
    assert.equal(book.volumeCount, 3);
    assert.equal(book.totalEligibleImages, 120);
    assert.equal(book.volumeImageCount, summaries[volIdx].imageCount);

    const volumeIds = new Set();
    for (const pg of book.pages) {
      if (pg.template === 'colophon-cover' || pg.template === 'cover-centered' || pg.template === 'chapter-opener') {
        continue;
      }
      for (const img of pg.images) {
        volumeIds.add(img.id);
      }
    }
    // Cover image is also in the volume slice
    const coverImg = book.pages[0]?.images[0];
    if (coverImg) volumeIds.add(coverImg.id);

    assert.equal(volumeIds.size, summaries[volIdx].imageCount, `Volume ${volIdx} omitted or duplicated images`);
    for (const id of volumeIds) {
      assert.equal(seenIds.has(id), false, `Image ${id} appeared in multiple volumes`);
      seenIds.add(id);
    }
  }
  assert.equal(seenIds.size, 120, 'Union of all volumes must equal exact 120-image pool');
});

test('WP1: mix edition selects up to 54 diverse images across full pool and varies with seed', () => {
  const pool = makeChronologicalPool(120);
  const mixA = buildZineBook({
    ipName: 'CHUXIA',
    images: pool,
    seed: 12345,
    editionMode: 'mix',
  });
  const mixB = buildZineBook({
    ipName: 'CHUXIA',
    images: pool,
    seed: 98765,
    editionMode: 'mix',
  });

  assert.equal(mixA.editionMode, 'mix');
  assert.equal(mixA.volumeImageCount, 54);
  assert.equal(mixA.volumeCount, 3);
  assert.equal(mixA.totalEligibleImages, 120);

  const idsA = mixA.pages.flatMap((p) => p.images.map((i) => i.id)).join(',');
  const idsB = mixB.pages.flatMap((p) => p.images.map((i) => i.id)).join(',');
  assert.notEqual(idsA, idsB, 'Mix mode should curate a fresh spread sequence across seeds');
});

test('WP1/WP3/WP5 policy: group/tag Zine entry replaces collage, back note persists, MeScreen uses 设置与成就', () => {
  const groupSrc = readProjectFile('src/screens/GroupImagesScreen.tsx');
  const tagSrc = readProjectFile('src/screens/TagResultScreen.tsx');
  const readerSrc = readProjectFile('src/components/gallery/ZineMonographReaderModal.tsx');
  const rendererSrc = readProjectFile('src/components/gallery/ZinePageRenderer.tsx');
  const meSrc = readProjectFile('src/screens/MeScreen.tsx');

  // Group & Tag screens expose Zine book-outline button and drop legacy collage ("拼图")
  assert.match(groupSrc, /ZineMonographReaderModal/);
  assert.match(groupSrc, /name="book-outline"/);
  assert.doesNotMatch(groupSrc, /CollageBuilderModal/);

  assert.match(tagSrc, /ZineMonographReaderModal/);
  assert.match(tagSrc, /name="book-outline"/);
  assert.doesNotMatch(tagSrc, /CollageBuilderModal/);

  // Reader loads complete image pool for groupId/tagId via imageRepository.findFilteredPage
  assert.match(readerSrc, /groupId\?:/);
  assert.match(readerSrc, /tagId\?:/);
  assert.match(readerSrc, /ZineVolumeSwitcherPopover/);
  assert.match(readerSrc, /handleSelectEdition/);

  // Back face includes circular museum postmark stamp + inline KeyboardAvoidingView note editing via updateManyNote
  assert.match(rendererSrc, /ZinePostmarkStamp/);
  assert.match(rendererSrc, /KeyboardAvoidingView/);
  assert.match(rendererSrc, /updateManyNote/);

  // MeScreen section header updated to "设置与成就"
  assert.match(meSrc, /title="设置与成就"/);
  assert.doesNotMatch(meSrc, /title="系统与关于"/);

  // IpDetailScreen Zine ("画册") vs Diptych ("双联") buttons must use distinct icons
  const ipDetailSrc = readProjectFile('src/screens/IpDetailScreen.tsx');
  const zineBtnMatch = /accessibilityLabel="打开实体画册阅读器"[\s\S]*?<\/Pressable>/.exec(ipDetailSrc);
  const diptychBtnMatch = /accessibilityLabel="双联对页"[\s\S]*?<\/Pressable>/.exec(ipDetailSrc);
  assert.ok(zineBtnMatch && zineBtnMatch[0].includes('name="book-outline"'));
  assert.ok(diptychBtnMatch && diptychBtnMatch[0].includes('name="columns"'));
  assert.equal(diptychBtnMatch[0].includes('name="book-outline"'), false);

  // Saving curatorial back note must NOT invoke onMutated() (zero underlying gallery list reload)
  const handleNoteMatch = /const handleNoteUpdated = useCallback\([\s\S]*?\n\s*\);/.exec(readerSrc);
  assert.ok(handleNoteMatch, 'handleNoteUpdated must exist in ZineMonographReaderModal');
  assert.doesNotMatch(
    handleNoteMatch[0],
    /onMutated\s*\?\.\s*\(|onMutated\s*\(/,
    'handleNoteUpdated must update Zine memory in-place without calling onMutated() list reload',
  );

  // Postcard editor sheet exposes back-face multiline input strictly when exportSide === 'dual'
  const editorSrc = readProjectFile('src/components/gallery/ZinePostcardEditorSheet.tsx');
  const exportModalSrc = readProjectFile('src/components/gallery/ZinePostcardExportModal.tsx');
  assert.match(editorSrc, /const isDualSide = exportSide === 'dual'/);
  assert.match(editorSrc, /\{isDualSide \? \([\s\S]{0,1200}multiline/);
  assert.match(exportModalSrc, /exportSide=\{effectiveExportSide\}/);
  assert.match(exportModalSrc, /resolvedBackNote/);

  // Export modal blank backdrop tap must ONLY close sub-drawers and NEVER call onClose()
  const backdropMatch = /<Pressable[\s\S]*?style=\{styles\.backdropVeil\}\s*\/>/.exec(exportModalSrc);
  assert.ok(backdropMatch, 'backdropVeil Pressable must exist in ZinePostcardExportModal');
  assert.doesNotMatch(
    backdropMatch[0],
    /onClose\s*\(/,
    'backdropVeil tap must not dismiss ZinePostcardExportModal (only top-right close button / hardware back)',
  );

  // TextInputs inside RootOverlayPortal modals must use uncontrolled defaultValue (prevent Android Fabric cursor-to-0 reversal)
  assert.match(editorSrc, /defaultValue=\{defaultFields\.title\}/);
  assert.match(editorSrc, /defaultValue=\{defaultFields\.backNote\}/);
  assert.doesNotMatch(editorSrc, /value=\{titleDraft\}|value=\{backNoteDraft\}/);
  assert.match(rendererSrc, /defaultValue=\{noteInputDefault\}/);
  assert.doesNotMatch(rendererSrc, /value=\{noteDraft\}/);

  // Non-flippable multi-image pages must NOT apply 3D perspective/rotateY transform at rest
  assert.match(rendererSrc, /if \(flipProgress\.value <= 0\.001\)/);
  assert.match(rendererSrc, /\{canFlipInPlace \? \(/);

  // Zine reader swipe-up gesture to open postcard export directly (conflict-free with horizontal pan)
  assert.match(readerSrc, /swipeUpExportGesture/);
  assert.match(readerSrc, /activeOffsetY\(\[-18,\s*9999\]\)/);
  assert.match(readerSrc, /failOffsetX\(\[-14,\s*14\]\)/);
  assert.match(readerSrc, /Gesture\.Race\(panGesture,\s*swipeUpExportGesture,\s*tapGesture\)/);
  assert.match(readerSrc, /const canSwipeUpToExport =/);
  assert.match(readerSrc, /handleOpenExportFromSwipeUpJS/);
});
