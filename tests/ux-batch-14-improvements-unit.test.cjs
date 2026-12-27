const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

const {
  evaluateColorHarmony,
  evaluateVisualPairCompatibility,
  extractCurationFeatures,
  summarizeAssetColor,
} = loadTsModule('src/utils/zineCurationEngine.ts');

const {
  computePostcardLayout,
  fitPostcardTextBlocks,
  getOrderedPostcardStylesForPage,
  resolveSafeTierLineHeightRatio,
} = loadTsModule('src/utils/postcardLayoutEngine.ts');

const { getPostcardStyleById } = loadTsModule('src/utils/zineLayoutEngine.ts');

function makeAsset(overrides = {}) {
  return {
    id: 1,
    ipId: 10,
    originalFileUri: 'file:///a.jpg',
    width: 1200,
    height: 1500,
    dominantHex: '#636875',
    paletteJson: JSON.stringify(['#636875', '#BA8C75', '#DEA37A']),
    createdAt: '2026-05-06T10:00:00Z',
    ...overrides,
  };
}

test('Item 1: zine spatial curation vetoes near-duplicates, same-stack frames, and portrait+wide-landscape mashups', () => {
  const base = extractCurationFeatures(
    makeAsset({
      id: 1,
      width: 1000,
      height: 1400,
      visualPHash: '0123456789abcdef',
      visualMiniEhd: '2020202020202020202020202020202020202020',
      visualCldL: '80808080808080808080808080808080',
    }),
  );

  // Near-duplicate pHash (Hamming <= 9) must be vetoed on the same spread
  const nearDup = extractCurationFeatures(
    makeAsset({
      id: 2,
      width: 1000,
      height: 1400,
      visualPHash: '0123456789abcde0', // 4 bits diff
    }),
  );
  assert.equal(evaluateVisualPairCompatibility(base, nearDup).veto, true);

  // Same burst stack must be vetoed
  const stackA = extractCurationFeatures(makeAsset({ id: 3, stackId: 77 }));
  const stackB = extractCurationFeatures(makeAsset({ id: 4, stackId: 77 }));
  assert.equal(evaluateVisualPairCompatibility(stackA, stackB).veto, true);

  // Strong portrait + wide landscape clash must be vetoed
  const tallPortrait = extractCurationFeatures(makeAsset({ id: 5, width: 900, height: 1400 }));
  const wideLandscape = extractCurationFeatures(makeAsset({ id: 6, width: 1920, height: 1080 }));
  assert.equal(evaluateVisualPairCompatibility(tallPortrait, wideLandscape).veto, true);

  // Missing color metadata must NOT receive fake neutral harmony bonus
  const missingColorA = summarizeAssetColor(makeAsset({ dominantHex: null, paletteJson: null }));
  const missingColorB = summarizeAssetColor(makeAsset({ dominantHex: null, paletteJson: null }));
  assert.equal(missingColorA.hasColorMetadata, false);
  assert.equal(missingColorA.isNeutral, false);
  const evalMissing = evaluateColorHarmony(missingColorA, missingColorB);
  assert.equal(evalMissing.veto, false);
});

test('Item 3: smart anti-collision solver fits multi-line narrow sidebar, centers MOMA banner, and prevents Playfair/mono bottom clipping', () => {
  assert.ok(resolveSafeTierLineHeightRatio('serifDisplay', '25') >= 1.34);
  assert.ok(resolveSafeTierLineHeightRatio('micro', 'MUSEUM CATALOGUE') >= 1.30);

  // Multi-line fitPostcardTextBlocks shrinks narrow-column dates instead of skipping maxLines > 1
  const narrowBlocks = fitPostcardTextBlocks([
    {
      id: 'meta-vertical',
      text: '1:1\n2026.05.06',
      x: 260,
      y: 120,
      w: 58,
      h: 24,
      fontSize: 11,
      lineHeight: 13,
      letterSpacing: 0.7,
      tier: 'micro',
      align: 'left',
      colorRole: 'secondary',
      maxLines: 2,
    },
  ]);
  assert.ok(narrowBlocks[0].fontSize < 11, 'narrow multi-line date must auto-shrink fontSize');
  assert.ok(narrowBlocks[0].h >= narrowBlocks[0].lineHeight * 2, 'multi-line block box must cover 2 full lines');

  // MOMA catalogue banner text must sit vertically centered inside dark band without touching bottom edge
  const page = {
    pageId: 'p-1',
    pageNumber: 11,
    template: 'paired-dialogue',
    plateLabel: 'PLATE 16-17',
    accentHexes: ['#636875', '#BA8C75', '#DEA37A'],
    images: [
      makeAsset({ id: 1, width: 1000, height: 1250 }),
      makeAsset({ id: 2, width: 1000, height: 1000 }),
    ],
  };
  const momaSpec = { ...getPostcardStyleById('current-spread'), architecture: 'moma-catalogue' };
  const momaLayout = computePostcardLayout({
    page,
    styleSpec: momaSpec,
    ipName: 'chuxia',
    showPlateCode: true,
    cardWidth: 340,
    cardHeight: 453,
    mode: 'spread',
  });
  const band = momaLayout.chromeElements.find((c) => c.kind === 'band');
  const bannerText = momaLayout.textBlocks.find((t) => t.id === 'moma-banner-left');
  assert.ok(band && bannerText);
  assert.ok(bannerText.y >= band.y, 'MOMA banner text must stay inside top of band');
  assert.ok(bannerText.y + bannerText.h <= band.y + band.h, 'MOMA banner text must never clip below band bottom');

  // Editorial-margin right sidebar must keep date intact with clean newline and widened column
  const marginSpec = { ...getPostcardStyleById('current-spread'), architecture: 'editorial-margin' };
  const marginLayout = computePostcardLayout({
    page,
    styleSpec: marginSpec,
    ipName: 'chuxia',
    showPlateCode: true,
    cardWidth: 370,
    cardHeight: 523,
    mode: 'spread',
  });
  const metaVertical = marginLayout.textBlocks.find((t) => t.id === 'meta-vertical');
  assert.ok(metaVertical && metaVertical.text.includes('\n'));
  assert.ok(metaVertical.h >= metaVertical.lineHeight * 2);

  // Folio-monogram serif display numeral '25' must have >= 1.34x safe box height
  const folioPage = { ...page, pageNumber: 25, images: [makeAsset({ id: 3, width: 1600, height: 900 })] };
  const folioSpec = { ...getPostcardStyleById('current-spread'), architecture: 'folio-monogram' };
  const folioLayout = computePostcardLayout({
    page: folioPage,
    styleSpec: folioSpec,
    ipName: 'chuxia',
    showPlateCode: true,
    cardWidth: 320,
    cardHeight: 426,
    mode: 'postcard',
  });
  const serifNum = folioLayout.textBlocks.find((t) => t.tier === 'serifDisplay');
  assert.ok(serifNum);
  assert.ok(serifNum.h >= Math.ceil(serifNum.fontSize * 1.34));

  // Exhaustive matrix across all classic postcard styles x 4 aspects: zero OOB, band clip, slot or rule overlap
  const allStyles = getOrderedPostcardStylesForPage(page).filter((s) => s.id !== 'current-spread');
  assert.ok(allStyles.length >= 18, 'expected full postcard style catalog');
  for (const st of allStyles) {
    for (const ratio of [3 / 4, 4 / 5, 1, 9 / 16]) {
      const w = 320;
      const h = Math.round(320 / ratio);
      const geo = computePostcardLayout({
        page,
        styleSpec: st,
        ipName: '初夏微风与旧书店午后拾光',
        showPlateCode: true,
        cardWidth: w,
        cardHeight: h,
        mode: 'postcard',
      });
      assert.ok(geo.textBlocks.length > 0, `${st.id} must retain text blocks`);
      const bands = geo.chromeElements.filter((el) => el.kind === 'band' && el.h >= 12);
      const hRules = geo.chromeElements.filter(
        (el) => (el.kind === 'line' || el.kind === 'spine-seam') && el.w > el.h * 3 && el.h <= 4,
      );
      for (const tb of geo.textBlocks) {
        const lineH = Math.max(
          tb.lineHeight,
          Math.ceil(tb.fontSize * resolveSafeTierLineHeightRatio(tb.tier, tb.text)),
        );
        assert.ok(tb.x >= -0.5 && tb.x + tb.w <= w + 1.5, `${st.id}:${tb.id} X out of bounds`);
        assert.ok(tb.y >= -0.5 && tb.y + lineH <= h + 1.5, `${st.id}:${tb.id} Y out of bounds`);
        if (tb.colorRole === 'onBand') {
          const host = bands.find(
            (b) => tb.x + tb.w > b.x && tb.x < b.x + b.w && tb.y + tb.h > b.y - 4 && tb.y < b.y + b.h + 4,
          );
          if (host) {
            assert.ok(
              tb.y >= host.y - 0.5 && tb.y + lineH <= host.y + host.h + 1.0,
              `${st.id}:${tb.id} clipped inside host band`,
            );
          }
        } else {
          for (const rule of hRules) {
            const ox = Math.min(tb.x + tb.w, rule.x + rule.w) - Math.max(tb.x, rule.x);
            assert.ok(
              !(ox > 2 && tb.y < rule.y + rule.h + 0.5 && tb.y + lineH > rule.y - 0.5),
              `${st.id}:${tb.id} overlapped horizontal rule`,
            );
          }
        }
        for (const sl of geo.slots) {
          const ox = Math.min(tb.x + tb.w, sl.x + sl.w) - Math.max(tb.x, sl.x);
          const oy = Math.min(tb.y + lineH, sl.y + sl.h) - Math.max(tb.y, sl.y);
          assert.ok(!(ox > 1 && oy > 1), `${st.id}:${tb.id} overlapped image slot`);
        }
      }
    }
  }
});

test('Items 2, 4, 5, 6: Zine refined icons, keyboard avoidance, pure-unused batch picker with version switcher, and explicit save/back navigation', () => {
  const reader = readFile('src/components/gallery/ZineMonographReaderModal.tsx');
  const postcard = readFile('src/components/gallery/ZinePostcardExportModal.tsx');
  const directory = readFile('src/components/gallery/ZineEditionDirectorySheet.tsx');
  const editionExport = readFile('src/components/gallery/ZineEditionExportModal.tsx');
  const picker = readFile('src/components/gallery/ZineEditorAssetPickerPanel.tsx');

  // Non-colliding refined icons (no book-outline export, no ugly create-outline pencil)
  assert.match(reader, /accessibilityLabel="编辑当前页与明信片"[\s\S]{0,600}name="options-outline"/);
  assert.match(reader, /accessibilityLabel="整册导出长卷或 A5 PDF"[\s\S]{0,600}name="download-outline"/);
  assert.doesNotMatch(postcard, /name="create-outline"/);
  assert.match(postcard, /name="options-outline"/);

  // Explicit Save buttons & clear `<` Back navigation + reactive in-place save dirty reset
  assert.match(postcard, /accessibilityLabel="返回画册"[\s\S]{0,400}name="chevron-back"/);
  assert.match(postcard, /accessibilityLabel="保存本页编辑到画册"/);
  assert.match(postcard, /baselineCraftConfigRef/);
  assert.match(postcard, /setSaveRevision\(/);
  assert.match(reader, /accessibilityLabel="保存当前画册版本"/);
  assert.match(editionExport, /accessibilityLabel="返回画册"[\s\S]{0,400}name="chevron-back"/);

  // Keyboard avoidance across all Zine input sheets/modals
  assert.match(directory, /useReanimatedKeyboardAnimation/);
  assert.match(directory, /scheduleScrollToEnd/);
  assert.match(reader, /<KeyboardAvoidingView behavior="padding" style=\{styles\.saveEditionBackdrop\}>/);
  assert.match(editionExport, /<KeyboardAvoidingView behavior="padding" style=\{styles\.root\}>/);

  // Large pure-unused batch picker + version switcher (`1/2`) + auto-hide refresh + scroll-to-top
  assert.match(picker, /PICKER_BATCH_SIZE = 120/);
  assert.match(picker, /\.\.\.chunkIds\(unusedIds, PICKER_BATCH_SIZE\)/);
  assert.match(picker, /activeBatchIndex \+ 1\}\/\$\{batches\.length\}/);
  assert.match(picker, /\{hasMoreFromDb \?[\s\S]{0,700}name="refresh-outline"/);
  assert.match(picker, /gridScrollRef\.current\?\.scrollTo\(\{ y: 0, animated: false \}\)/);
});

test('Items 7, 8, 9, 10, 11, 12, 13, 14: viewer anchor-by-id, two-stage sheets, hero anti-flicker, switch/chat/settings/me, zero-text placeholders', () => {
  const viewer = readFile('src/screens/ImageViewerScreen.tsx');
  assert.match(viewer, /orientationAnchorImageIdRef/);
  assert.match(viewer, /hasCompletedInitialLoadRef\.current/);
  assert.match(viewer, /cancelAnimationFrame\(pendingRafId\)/);

  const twoStageHook = readFile('src/hooks/useTwoStageSheet.ts');
  const hubSheet = readFile('src/components/gallery/ExhibitionHubSheet.tsx');
  const unifiedSheet = readFile('src/components/unified/UnifiedBottomSheet.tsx');
  assert.match(twoStageHook, /export function useTwoStageSheet/);
  assert.match(twoStageHook, /isDraggingSV/);
  assert.match(twoStageHook, /reducedMotionSV/);
  assert.match(hubSheet, /useTwoStageSheet/);
  assert.match(unifiedSheet, /useTwoStageSheet/);
  assert.match(unifiedSheet, /useWindowDimensions/);
  assert.doesNotMatch(unifiedSheet, /Dimensions\.get\('screen'\)/);

  const heroOverlay = readFile('src/components/IpHeroTransitionOverlay.tsx');
  const homeLib = readFile('src/screens/HomeLibraryScreen.tsx');
  assert.match(heroOverlay, /backgroundColor: 'transparent'/);
  assert.match(heroOverlay, /decodeFormat="rgb"/);
  assert.match(heroOverlay, /rootIdle/);
  assert.match(heroOverlay, /handoffRafRef/);
  assert.match(homeLib, /if \(!sameSpace\)/);

  const aiSwitch = readFile('src/components/ai/AiSwitch.tsx');
  assert.match(aiSwitch, /overflow: 'hidden'/);
  assert.match(aiSwitch, /elevation: 0/);
  assert.doesNotMatch(aiSwitch, /elevation:\s*[1-9]/);

  const meScreen = readFile('src/screens/MeScreen.tsx');
  assert.match(meScreen, /pinnedProfileHeader/);
  assert.match(meScreen, /scrollTopFade/);

  // Zero-text IP & companion placeholders
  const unprinted = readFile('src/components/gallery/UnprintedPlatePlaceholder.tsx');
  const compPh = readFile('src/components/common/CompanionAvatarPlaceholder.tsx');
  assert.doesNotMatch(unprinted, /<Text\b/);
  assert.doesNotMatch(compPh, /<Text\b/);
  for (const rel of [
    'src/components/DeletedIpTrashSection.tsx',
    'src/components/IpDetailDrawer.tsx',
    'src/screens/IpDetailScreen.tsx',
    'src/screens/ImportImagesScreen.tsx',
  ]) {
    assert.match(readFile(rel), /<UnprintedPlatePlaceholder/, `${rel} must use UnprintedPlatePlaceholder`);
  }
  for (const rel of [
    'src/im/components/ImThreadList.tsx',
    'src/im/components/modals/ImFoldedThreadsModal.tsx',
    'src/im/components/ImChatEmptyState.tsx',
    'src/im/components/drawer/ImChatSettingsDrawer.tsx',
    'src/im/components/drawer/ImContactDrawer.tsx',
    'src/im/components/renderers/TextBubbleRenderer.tsx',
    'src/im/components/renderers/ImageBubbleRenderer.tsx',
    'src/im/components/renderers/DocumentBubbleRenderer.tsx',
    'src/im/components/renderers/ThoughtBubbleRenderer.tsx',
    'src/im/components/renderers/VoiceBubbleRenderer.tsx',
    'src/components/emoji/StickerBubbleRenderer.tsx',
    'src/components/ai/AiRoleLibraryItem.tsx',
    'src/screens/AiRoleCardDetailScreen.tsx',
    'src/im/components/ImRoleSecondFloor.tsx',
    'src/components/transitions/RadialOrbitHeroTransition.tsx',
  ]) {
    assert.match(readFile(rel), /<CompanionAvatarPlaceholder/, `${rel} must use CompanionAvatarPlaceholder`);
  }
});
