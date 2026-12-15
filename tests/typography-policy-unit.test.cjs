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

test('fontConfig defines modern-editorial preset with bundled NotoSansSC + JetBrainsMono', () => {
  assert.equal(DEFAULT_FONT_PRESET_ID, 'modern-editorial');
  const roles = resolveFontRoles('modern-editorial');
  assert.equal(roles.sans, 'NotoSansSC_400Regular');
  assert.equal(roles.sansMedium, 'NotoSansSC_500Medium');
  assert.equal(roles.numeric, 'JetBrainsMono_400Regular');
  assert.equal(roles.numericBold, 'JetBrainsMono_700Bold');
  assert.equal(roles.editorialAccent, 'ZCOOLXiaoWei_400Regular');
  assert.equal(typeof roles.labelOffsetY, 'number');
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

test('App.tsx imports only 400Regular and 500Medium NotoSansSC subpaths (no 9-weight bloat)', () => {
  const appSrc = readProjectFile('App.tsx');
  assert.match(appSrc, /@expo-google-fonts\/noto-sans-sc\/400Regular/);
  assert.match(appSrc, /@expo-google-fonts\/noto-sans-sc\/500Medium/);
  assert.doesNotMatch(appSrc, /from ['"]@expo-google-fonts\/noto-sans-sc['"]/);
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
  assert.match(zineModalSrc, /useOnRouteResume\(visible/);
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
    'recentSectionActionText',
    'viewAllPromptText',
    'blurSegmentLabel',
  ]) {
    assert.match(
      ipDetailSrc,
      new RegExp(`${styleKey}:\\s*\\{[\\s\\S]{0,120}createControlLabelStyle`),
      `${styleKey} in IpDetailScreen must use typography.createControlLabelStyle for vertical optical centering`,
    );
  }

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
  assert.match(constellationSrc, /useOnRouteResume\(visible/);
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
