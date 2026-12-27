const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

const {
  DEFAULT_FONT_PRESET_ID,
  FONT_PRESETS,
  resolveFontRoles,
  getActiveFontPresetId,
  configureAppFontPreset,
  subscribeFontPresetChange,
} = loadTsModule('src/design/tokens/fontConfig.ts');

test('fontConfig defines v2 Three-Domain preset: system CJK + curated PlayfairDisplay / ZCOOLXiaoWei / MaShanZheng / JetBrainsMono', () => {
  assert.equal(DEFAULT_FONT_PRESET_ID, 'modern-editorial');
  const roles = resolveFontRoles('modern-editorial');
  assert.equal(roles.sans, undefined);
  assert.equal(roles.sansMedium, undefined);
  assert.equal(roles.chatBody, undefined);
  assert.equal(roles.numeric, 'JetBrainsMono_400Regular');
  assert.equal(roles.numericBold, 'JetBrainsMono_700Bold');
  assert.equal(roles.editorialAccent, 'ZCOOLXiaoWei_400Regular');
  assert.equal(roles.brandDisplay, 'PlayfairDisplay_400Regular_Italic');
  assert.equal(roles.galleryDisplay, 'ZCOOLXiaoWei_400Regular');
  assert.equal(roles.handwriting, 'MaShanZheng_400Regular');
  assert.equal(roles.labelOffsetY, 0);
  assert.ok(FONT_PRESETS['system-fallback']);
});

test('fontConfig supports runtime preset switching and subscriber notification', () => {
  const seen = [];
  const unsub = subscribeFontPresetChange((id) => seen.push(id));
  configureAppFontPreset('system-fallback');
  assert.equal(getActiveFontPresetId(), 'system-fallback');
  configureAppFontPreset('modern-editorial');
  assert.equal(getActiveFontPresetId(), 'modern-editorial');
  unsub();
  assert.deepEqual(seen, ['system-fallback', 'modern-editorial']);
});

test('App.tsx eliminates 20.6 MB NotoSansSC cold-start loading and zero global Text hijack exists', () => {
  const appSrc = readProjectFile('App.tsx');
  assert.doesNotMatch(appSrc, /@expo-google-fonts\/noto-sans-sc/);
  assert.doesNotMatch(appSrc, /NotoSansSC/);
  assert.doesNotMatch(appSrc, /@expo-google-fonts\/zcool-xiaowei/);
  assert.doesNotMatch(appSrc, /ZCOOLXiaoWei_400Regular/);
  assert.match(appSrc, /useFonts\(\{[\s\S]*JetBrainsMono_400Regular,[\s\S]*PlayfairDisplay_400Regular,[\s\S]*PlayfairDisplay_400Regular_Italic/);
  assert.match(appSrc, /markGalleryDisplayFontLoaded\(\)/);
  assert.equal(fs.existsSync(path.join(rootDir, 'src/design/defaultTextFont.tsx')), false);
  const indexSrc = readProjectFile('index.ts');
  assert.doesNotMatch(indexSrc, /defaultTextFont/);
});

test('ZCOOLXiaoWei / editorialAccent is strictly forbidden in UI control screens and overlays', () => {
  const forbiddenFiles = [
    'src/screens/IpDetailScreen.tsx',
    'src/components/gallery/IpChaptersRail.tsx',
    'src/components/gallery/IpColorSpectrumBar.tsx',
    'src/components/gallery/SwissColorSlabMixerSheet.tsx',
    'src/components/gallery/ChromaticConstellationModal.tsx',
  ];
  for (const file of forbiddenFiles) {
    const src = readProjectFile(file);
    assert.doesNotMatch(
      src,
      /ZCOOLXiaoWei|DiaryKai|editorialAccent/,
      `${file} must not use ZCOOLXiaoWei / editorialAccent in UI controls`,
    );
  }
});

test('Zine, Constellation, Mixer, Hero & Return Stack enforce zero-flash and privacy invariants', () => {
  const zineModalSrc = readProjectFile('src/components/gallery/ZineMonographReaderModal.tsx');
  const zinePageSrc = readProjectFile('src/components/gallery/ZinePageRenderer.tsx');
  const postcardExportSrc = readProjectFile('src/components/gallery/ZinePostcardExportModal.tsx');
  const slabSheetSrc = readProjectFile('src/components/gallery/SwissColorSlabMixerSheet.tsx');
  const constellationSrc = readProjectFile('src/components/gallery/ChromaticConstellationModal.tsx');
  const portalSrc = readProjectFile('src/components/RootOverlayPortal.tsx');
  const heroOverlaySrc = readProjectFile('src/components/SharedAssetHeroOverlay.tsx');
  const tileSrc = readProjectFile('src/components/ThumbnailTile.tsx');

  // Zine: single .map() 5-slot window + continuous scrollProgressSV + immediate fast-turn commit + sync-outline switch + unified preview card
  assert.match(zineModalSrc, /visibleSlots\.map\(/);
  assert.match(zineModalSrc, /key=\{page\.pageId\}/);
  assert.match(zineModalSrc, /scrollProgressSV/);
  assert.match(zineModalSrc, /cycleZinePageTemplate/);
  assert.match(zineModalSrc, /ZinePostcardExportModal/);
  assert.match(zineModalSrc, /paperFinish=\{activePaperFinish\}/);
  assert.match(zineModalSrc, /ZineChromaticOrb/);
  assert.match(zineModalSrc, /ZinePaperPoolPopover/);
  assert.match(zineModalSrc, /name="sync-outline"/);
  assert.match(zineModalSrc, /ZineArtworkPreviewCard/);
  assert.match(zineModalSrc, /useOnRouteResume\(\s*visible/);
  assert.match(zineModalSrc, /runWithDatabaseSpace\(space/);
  assert.match(zineModalSrc, /<PersonalStealthCurtain space=\{space\}/);
  assert.match(zineModalSrc, /timer-outline/);
  assert.match(zineModalSrc, /ZineAutoPlayPopover/);

  // Android 3D flip safety: perspective first + back rotated -180 -> 0 + unique SVG pattern id + skeleton fallback
  assert.match(zinePageSrc, /\[\{ perspective: 1200 \}, \{ rotateY:/);
  assert.match(zinePageSrc, /interpolate\(flipProgress\.value, \[0, 1\], \[-180, 0\]\)/);
  assert.match(zinePageSrc, /ZinePaperTextureLayer/);
  assert.match(zinePageSrc, /ZineArtworkImage/);
  assert.match(zinePageSrc, /skeletonOverlay/);

  // Postcard export modal: transparent InWindowModal + current-spread default + swipe-to-switch + single neutral save button (no hide-plate toggle) + temp file cleanup + PersonalStealthCurtain
  assert.match(postcardExportSrc, /transparent/);
  assert.match(postcardExportSrc, /'current-spread'/);
  assert.match(postcardExportSrc, /cardSwipeGesture/);
  assert.doesNotMatch(postcardExportSrc, /name="shuffle-outline"/);
  assert.doesNotMatch(postcardExportSrc, /name="pricetag-outline"/);
  assert.doesNotMatch(postcardExportSrc, /circleIconBtnPrimary/);
  assert.match(postcardExportSrc, /deleteAsync\(tempOutUri/);
  assert.match(postcardExportSrc, /<PersonalStealthCurtain space=\{space\}/);

  // Typography controlLabel centering invariants for fixed-height IpDetailScreen pills
  const typographySrc = readProjectFile('src/design/tokens/typography.ts');
  assert.match(typographySrc, /createControlLabelStyle/);
  assert.match(typographySrc, /includeFontPadding:\s*false/);
  assert.match(typographySrc, /textAlignVertical:\s*'center'/);
  const ipDetailSrc = readProjectFile('src/screens/IpDetailScreen.tsx');
  for (const styleKey of [
    'coverActionPillText',
    'monographActionText',
    'blurSegmentLabel',
  ]) {
    assert.match(
      ipDetailSrc,
      new RegExp(`${styleKey}:\\s*\\{[\\s\\S]{0,120}createControlLabelStyle`),
      `${styleKey} in IpDetailScreen must use typography.createControlLabelStyle for vertical optical centering`,
    );
  }
  const bottomTabSrc = readProjectFile('src/components/BottomTabBar.tsx');
  assert.match(bottomTabSrc, /createControlLabelStyle/);

  // P1 Guardrail #1: createSingleLineInputStyle omits explicit lineHeight and enforces includeFontPadding:false + center
  const singleLineBlock = typographySrc.match(
    /export function createSingleLineInputStyle[\s\S]*?^\}/m,
  );
  assert.ok(singleLineBlock, 'createSingleLineInputStyle must be exported from typography.ts');
  assert.match(singleLineBlock[0], /includeFontPadding:\s*false/);
  assert.match(singleLineBlock[0], /paddingVertical:\s*0/);
  assert.match(singleLineBlock[0], /textAlignVertical:\s*'center'/);
  assert.doesNotMatch(
    singleLineBlock[0],
    /lineHeight:/,
    'createSingleLineInputStyle must NOT set explicit lineHeight (prevents Chinese Android ROM cursor offset/micro-scroll)',
  );

  // SearchBar, EmptyState & BatchImageOrganizePanel compact height & selected/total-only counter invariants
  const searchBarSrc = readProjectFile('src/components/SearchBar.tsx');
  assert.match(searchBarSrc, /createSingleLineInputStyle/);
  assert.match(searchBarSrc, /multiline=\{false\}/);
  const emptyStateSrc = readProjectFile('src/components/EmptyState.tsx');
  assert.match(emptyStateSrc, /createControlLabelStyle/);
  const batchBarSrc = readProjectFile('src/components/BatchImageOrganizePanel.tsx');
  assert.match(batchBarSrc, /createControlLabelStyle/);
  assert.doesNotMatch(
    batchBarSrc,
    /\$\{totalCount\}\/\$\{totalAvailableCount\}/,
    'BatchImageOrganizePanel counter must only display selected/total, never selected/loaded/total',
  );

  // Swiss Color Slab Mixer: transparent InWindowModal so live gallery shows behind sheet
  assert.match(slabSheetSrc, /<InWindowModal[^>]*transparent/);

  // RootOverlayPortal & InWindowModal: synchronous useLayoutEffect + Fabric collapsable={false}
  const modalSrc = readProjectFile('src/components/InWindowModal.tsx');
  assert.match(portalSrc, /useLayoutEffect\(\(\) => \{[\s\S]*actionsCtx\.setOverlay/);
  assert.match(portalSrc, /collapsable=\{false\}/);
  assert.match(modalSrc, /collapsable=\{false\}/);

  // Viewer entry/exit perf: pure-GPU scaleX/scaleY hero overlay + transition={0} on ThumbnailTile
  assert.match(heroOverlaySrc, /scaleX/);
  assert.match(heroOverlaySrc, /scaleY/);
  assert.match(tileSrc, /transition=\{0\}/);

  // Constellation: lossless return stack, privacy curtain, SVG fade on zoom, decoupled selection, fixed 36-slot UI-thread zoom cards
  assert.match(constellationSrc, /useOnRouteResume\(\s*visible/);
  assert.match(constellationSrc, /useRouteFocus\(\)/);
  assert.match(constellationSrc, /runWithDatabaseSpace\(space/);
  assert.match(constellationSrc, /<PersonalStealthCurtain space=\{space\}/);
  assert.match(constellationSrc, /CONSTELLATION_MAX_SCALE/);
  assert.match(constellationSrc, /CONSTELLATION_SVG_FADE_START_SCALE/);
  assert.match(constellationSrc, /ZOOMED_CARD_SCREEN_SIZE/);
  assert.match(constellationSrc, /SLOT_INDICES/);
  assert.match(constellationSrc, /panStartedSV/);
  assert.match(constellationSrc, /pinchStartedSV/);
  assert.match(constellationSrc, /onSelectNodeInHalfSheet/);
  assert.match(constellationSrc, /\.onFinalize\(/);
  assert.doesNotMatch(
    constellationSrc,
    /Gesture\.Pinch\(\)[\s\S]{0,260}\.onBegin\([\s\S]{0,220}pinchActiveSV\.value\s*=\s*true/,
    'Pinch.onBegin must NEVER lock pinchActiveSV (Android RNGH fires Pinch.onBegin on single-finger touch)',
  );
  assert.doesNotMatch(
    constellationSrc,
    /onOpenImage\(selectedNode\.source\)[\s\S]{0,60}onClose\(/,
    'ChromaticConstellationModal must never call onClose() when navigating to ImageViewerScreen',
  );

  // Scoped route overlay host + compact darkroom viewer settings & anchored action popover
  assert.match(portalSrc, /OverlayScopeContext/);
  assert.match(portalSrc, /measureOrigin/);
  const viewerSettingsSrc = readProjectFile('src/components/viewer/ViewerSettingsSheet.tsx');
  assert.match(viewerSettingsSrc, /createControlLabelStyle/);
  assert.doesNotMatch(viewerSettingsSrc, /switchSub/);
  assert.doesNotMatch(viewerSettingsSrc, /死黑 #050505 底色/);
  const viewerActionSrc = readProjectFile('src/components/viewer/ViewerActionPopover.tsx');
  assert.match(viewerActionSrc, /createControlLabelStyle/);
  assert.doesNotMatch(viewerActionSrc, /取消收藏/);
  const viewerScreenSrc = readProjectFile('src/screens/ImageViewerScreen.tsx');
  assert.match(viewerScreenSrc, /ViewerHorizontalPager/);
  assert.match(viewerScreenSrc, /ViewerActionPopover/);
});

test('v2 Three-Domain typography guardrails: system weights, zero labelOffsetY hack, strict Latin/Kana routing, locked lineHeight, and zero CJK monospace mix', () => {
  const {
    markGalleryDisplayFontLoaded,
  } = loadTsModule('src/design/tokens/fontConfig.ts');
  const typographyMod = loadTsModule('src/design/tokens/typography.ts', {
    'react-native': { Platform: { OS: 'android' } },
  });

  // Guardrail #1 & #2: createControlLabelStyle restores native '500' weight and drops NotoSansSC marginTop hack on system font
  const ctrlLabel = typographyMod.createControlLabelStyle(12);
  assert.equal(ctrlLabel.fontFamily, undefined);
  assert.equal(ctrlLabel.fontWeight, '500');
  assert.equal(ctrlLabel.marginTop, undefined);
  assert.equal(typographyMod.typography.textStyles.bodyStrong.fontWeight, '600');
  assert.equal(typographyMod.typography.textStyles.navTitle.fontWeight, '600');

  // Guardrail #4: strict pure-Latin detection (with accents & editorial punctuation) & Japanese Kana whole-line system fallback
  assert.equal(typographyMod.isPureLatinText('Pixory'), true);
  assert.equal(typographyMod.isPureLatinText('Elysia 01'), true);
  assert.equal(typographyMod.isPureLatinText('Nier: Automata — Vol. 02'), true);
  assert.equal(typographyMod.isPureLatinText('Café Lumière'), true);
  assert.equal(typographyMod.isPureLatinText('---'), false);
  assert.equal(typographyMod.isPureLatinText('雾屿'), false);
  assert.equal(typographyMod.isPureLatinText('雾屿 2025'), false);
  assert.equal(typographyMod.hasJapaneseKana('初夏のかな'), true);
  assert.equal(typographyMod.hasJapaneseKana('カタカナ'), true);
  assert.equal(typographyMod.hasJapaneseKana('雾屿'), false);

  const latinStyle = typographyMod.resolveGalleryTitleFontStyle('Elysia', 19, { forceReady: true });
  assert.equal(latinStyle.fontFamily, 'PlayfairDisplay_400Regular');
  assert.equal(latinStyle.fontWeight, '400');
  assert.equal(latinStyle.fontSize, 20.5);
  assert.ok(latinStyle.lineHeight >= Math.ceil(20.5 * 1.32));

  const latinLargeStyle = typographyMod.resolveGalleryTitleFontStyle('Chuxia', 26);
  assert.equal(latinLargeStyle.fontSize, 28);

  const kanaStyle = typographyMod.resolveGalleryTitleFontStyle('初夏のかな', 20, { forceReady: true });
  assert.equal(kanaStyle.fontFamily, undefined);
  assert.equal(kanaStyle.fontWeight, '600');
  assert.equal(kanaStyle.fontSize, 20);

  const cjkSmallStyle = typographyMod.resolveGalleryTitleFontStyle('雾屿', 15, { forceReady: true });
  assert.equal(cjkSmallStyle.fontFamily, undefined);
  assert.equal(cjkSmallStyle.fontWeight, '600');

  // Decision 1-A: Home cards & Zine unify pure-Latin titles on built-in PlayfairDisplay_400Regular;
  // CJK/mixed/Kana stay whole-line on clean system font '600' (opt-out allowLatinSerif:false still supported).
  const latinHomeStyle = typographyMod.resolveGalleryTitleFontStyle('Elysia', 19, { allowLatinSerif: true });
  assert.equal(latinHomeStyle.fontFamily, 'PlayfairDisplay_400Regular');
  assert.equal(latinHomeStyle.fontWeight, '400');
  const latinOptOutStyle = typographyMod.resolveGalleryTitleFontStyle('Elysia', 19, { allowLatinSerif: false });
  assert.equal(latinOptOutStyle.fontFamily, undefined);
  assert.equal(latinOptOutStyle.fontWeight, '600');
  const cjkUnreadyStyle = typographyMod.resolveGalleryTitleFontStyle('雾屿', 20, { forceReady: false });
  markGalleryDisplayFontLoaded();
  const cjkReadyStyle = typographyMod.resolveGalleryTitleFontStyle('雾屿', 20, { forceReady: true });
  assert.equal(cjkUnreadyStyle.fontFamily, undefined);
  assert.equal(cjkUnreadyStyle.fontWeight, '600');
  assert.equal(cjkReadyStyle.fontFamily, undefined);
  assert.equal(cjkReadyStyle.fontWeight, '600');
  assert.equal(cjkUnreadyStyle.lineHeight, cjkReadyStyle.lineHeight);
  assert.equal(cjkReadyStyle.includeFontPadding, false);

  // brandWordmark guards italic 'y' overhang clipping on Android
  const wordmark = typographyMod.typography.textStyles.brandWordmark;
  assert.equal(wordmark.fontFamily, 'PlayfairDisplay_400Regular_Italic');
  assert.equal(wordmark.paddingRight, 3);
  assert.equal(wordmark.includeFontPadding, false);

  // Soft ink & breathing rhythm for system-font chat reading
  const chatProse = typographyMod.typography.textStyles.chatProse;
  const imBubble = typographyMod.typography.textStyles.imBubbleText;
  assert.equal(chatProse.fontFamily, undefined);
  assert.equal(imBubble.fontFamily, undefined);
  assert.equal(chatProse.color, '#26262B');
  assert.equal(imBubble.color, '#26262B');
  assert.ok(chatProse.lineHeight / chatProse.fontSize >= 1.6);
  assert.equal(chatProse.letterSpacing, 0.2);

  // Gallery spread (Decision 1-A + 2-B): brandWordmark retained; feature+pair both allowLatinSerif:true; pure ASCII PLATES mono metadata
  const gallerySpreadSrc = readProjectFile('src/components/gallery/HomeGallerySpreadView.tsx');
  const homeLibSrc = readProjectFile('src/screens/HomeLibraryScreen.tsx');
  assert.match(gallerySpreadSrc, /typography\.textStyles\.brandWordmark/);
  assert.match(gallerySpreadSrc, /resolveGalleryTitleFontStyle\(ip\.name,\s*19,\s*\{\s*allowLatinSerif:\s*true/);
  assert.match(gallerySpreadSrc, /resolveGalleryTitleFontStyle\(ip\.name,\s*14\.5,\s*\{\s*allowLatinSerif:\s*true/);
  assert.match(gallerySpreadSrc, /PLATES/);
  assert.match(gallerySpreadSrc, /archivalMono:\s*\{[\s\S]{0,200}typography\.family\.mono/);
  assert.match(homeLibSrc, /typography\.textStyles\.brandWordmark/);
  const ipDetailScreenSrc = readProjectFile('src/screens/IpDetailScreen.tsx');
  const stickyChromeSrc = readProjectFile('src/components/ImmersiveIpGalleryChrome.tsx');
  const zinePageSrc2 = readProjectFile('src/components/gallery/ZinePageRenderer.tsx');
  assert.match(ipDetailScreenSrc, /resolveGalleryTitleFontStyle\(ip\.name,\s*24/);
  assert.match(ipDetailScreenSrc, /<ArchivalMetaText/);
  assert.match(stickyChromeSrc, /resolveGalleryTitleFontStyle\(title,\s*14/);
  assert.match(zinePageSrc2, /ArtworkLoadingSkeleton/);
  assert.match(zinePageSrc2, /allowFontScaling=\{false\}/);

  // ArchivalMetaText keeps numeric + unit atomic (never splits `1150.2` from `MB` or `0` from `B`)
  const { splitArchivalMetaSegments, formatArchivalCompactSize } = loadTsModule('src/components/ArchivalMetaText.tsx', {
    'react-native': { Platform: { OS: 'android' }, StyleSheet: { create: (s) => s }, Text: () => null },
  });
  const segs = splitArchivalMetaSegments('58 项 · 1150.2 MB · 0 B · 12/16 更新');
  assert.deepEqual(
    segs.filter((s) => s.isMono).map((s) => s.text),
    ['58', '1150.2 MB', '0 B', '12/16'],
  );
  assert.equal(formatArchivalCompactSize(1.5 * 1024 * 1024 * 1024), '1.5 GB');

  // Guardrail #3: zero dangling NotoSansSC references in Zine postcard export & hard-coded PingFang SC / Menlo removed
  const postcardSrc = readProjectFile('src/components/gallery/ZinePostcardExportModal.tsx');
  assert.doesNotMatch(postcardSrc, /Noto Sans SC|NotoSansSC/);
  for (const file of [
    'src/components/GalleryHeaders.tsx',
    'src/components/ImmersiveIpGalleryChrome.tsx',
    'src/components/RecoveryKeyModal.tsx',
    'src/components/agent/AgentApprovalBottomSheet.tsx',
    'src/components/agent/AgentStepDetailSheet.tsx',
    'src/components/common/AiSandboxViewerModal.tsx',
    'src/screens/AiProviderSettingsScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
  ]) {
    const src = readProjectFile(file);
    assert.doesNotMatch(src, /'PingFang SC'|'Menlo'/, `${file} must not hard-code PingFang SC / Menlo`);
  }

  const aiLightSrc = readProjectFile('src/components/ai/aiLightTheme.ts');
  assert.doesNotMatch(aiLightSrc, /'Georgia'/);

  // System-font Markdown boldText uses native OS weight '700'
  const msgContentSrc = readProjectFile('src/components/ai/AiMessageContent.tsx');
  assert.match(msgContentSrc, /boldText:\s*\{[\s\S]{0,180}fontWeight:\s*'700'/);

  // IM thread list keeps locked explicit lineHeights inside 72dp row and drops mono from CJK dates
  const threadListSrc = readProjectFile('src/im/components/ImThreadList.tsx');
  for (const key of ['titleText', 'timeText', 'previewText']) {
    assert.match(
      threadListSrc,
      new RegExp(`${key}:\\s*\\{[\\s\\S]{0,420}lineHeight:\\s*\\d+`),
      `${key} must declare explicit lineHeight inside fixed 72dp row`,
    );
  }
  assert.doesNotMatch(threadListSrc, /timeText:\s*\{[\s\S]{0,140}typography\.family\.mono/);

  // IPCard mixed CJK metadata & GalleryHeaders CJK count do not use JetBrainsMono
  const ipCardSrc = readProjectFile('src/components/IPCard.tsx');
  assert.doesNotMatch(ipCardSrc, /heroMetaText:\s*\{[\s\S]{0,120}typography\.family\.mono/);
  assert.doesNotMatch(ipCardSrc, /gridTimeText:\s*\{[\s\S]{0,120}typography\.family\.mono/);
  const galleryHeadersSrc = readProjectFile('src/components/GalleryHeaders.tsx');
  assert.doesNotMatch(galleryHeadersSrc, /typography\.family\.mono[\s\S]{0,120}\{countUnit\}/);

  const meSrc = readProjectFile('src/screens/MeScreen.tsx');
  assert.doesNotMatch(meSrc, /UID:[\s\S]{0,180}fontFamily:\s*typography\.family\.brand/);
});
