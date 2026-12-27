const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

function hexToHslLightnessAndSat(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(m, `expected 6-digit hex color, got ${hex}`);
  const r = parseInt(m[1].slice(0, 2), 16) / 255;
  const g = parseInt(m[1].slice(2, 4), 16) / 255;
  const b = parseInt(m[1].slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { l, s };
}

test('buildSoftMistBackdropTheme produces porcelain-clean mist gradients and guards 32-78deg warm hues against muddy casts', () => {
  const { buildSoftMistBackdropTheme } = loadTsModule('src/services/imagePaletteService.ts', {
    './jsDominantColorFallback': {
      extractImagePaletteDetailedJs: async () => ({ status: 'empty', swatches: [] }),
      extractImagePaletteJs: async () => [],
    },
  });

  const fallback = buildSoftMistBackdropTheme(null, null);
  assert.equal(fallback.baseSolidColor, '#EBF0F7');
  assert.equal(fallback.bottomMistColor, '#FCFDFF');
  assert.equal(fallback.pageGradientColors.length, 4);
  assert.equal(fallback.hairlineColor, 'rgba(24, 24, 27, 0.06)');
  assert.equal(fallback.rowPressedBg, 'rgba(24, 24, 27, 0.035)');
  assert.ok(/^#[0-9A-F]{6}$/i.test(fallback.roleRailFadeColor));

  for (const hex of ['#FF2200', '#0A0B0D', '#00D26A', '#FFF9F0', '#5A6783']) {
    const theme = buildSoftMistBackdropTheme(hex, [
      { hex, hue: 0, weight: 0.7, l: 0.5, s: 0.8 },
      { hex: '#3B82F6', hue: 220, weight: 0.3, l: 0.5, s: 0.8 },
    ]);
    const topHsl = hexToHslLightnessAndSat(theme.baseSolidColor);
    const bottomHsl = hexToHslLightnessAndSat(theme.bottomMistColor);
    assert.ok(topHsl.l >= 0.90 && topHsl.l <= 0.98, `top lightness out of range for ${hex}: ${topHsl.l}`);
    assert.ok(topHsl.s <= 0.20, `top saturation too high for ${hex}: ${topHsl.s}`);
    assert.ok(bottomHsl.l >= topHsl.l && bottomHsl.l >= 0.97, `bottom must be brighter airy mist for ${hex}: ${bottomHsl.l}`);
  }

  // Muddy-hue guard: golden blonde / amber / warm brown hues (32deg..78deg) produce warm ivory porcelain (no cool-green cast)
  for (const warmHex of ['#D4A359', '#8B6B3B', '#E0B87A']) {
    const warmTheme = buildSoftMistBackdropTheme(warmHex, [
      { hex: warmHex, hue: 42, weight: 1, l: 0.55, s: 0.45 },
    ]);
    const topHsl = hexToHslLightnessAndSat(warmTheme.baseSolidColor);
    const r = parseInt(warmTheme.baseSolidColor.slice(1, 3), 16);
    const g = parseInt(warmTheme.baseSolidColor.slice(3, 5), 16);
    const b = parseInt(warmTheme.baseSolidColor.slice(5, 7), 16);
    assert.ok(topHsl.l >= 0.92, `warm hue must stay bright porcelain for ${warmHex}: ${topHsl.l}`);
    assert.ok(topHsl.s <= 0.16, `warm hue must stay ultra clean for ${warmHex}: ${topHsl.s}`);
    assert.ok(r >= g && g >= b, `warm hue must not shift green/cool for ${warmHex}: ${warmTheme.baseSolidColor}`);
  }
});

test('getUriPaletteDetailed caches normal space via LRU and strictly never caches personal space globally', async () => {
  let calls = 0;
  const paletteMod = loadTsModule('src/services/imagePaletteService.ts', {
    './jsDominantColorFallback': {
      extractImagePaletteDetailedJs: async (uri) => {
        calls += 1;
        return {
          status: 'ok',
          swatches: [{ hex: uri.includes('warm') ? '#D96B43' : '#4A6FA5', hue: 20, weight: 1, l: 0.5, s: 0.5 }],
        };
      },
      extractImagePaletteJs: async () => [],
    },
  });

  paletteMod.clearAllImagePaletteCache();

  // Normal space caches after first extraction
  const n1 = await paletteMod.getUriPaletteDetailed({ uri: 'file:///warm.jpg', space: 'normal' });
  const n2 = await paletteMod.getUriPaletteDetailed({ uri: 'file:///warm.jpg', space: 'normal' });
  assert.equal(n1.status, 'ok');
  assert.equal(n2.status, 'ok');
  assert.equal(calls, 1);
  assert.ok(paletteMod.getCachedUriPalette('normal', 'file:///warm.jpg'));

  // Personal space NEVER caches globally
  const p1 = await paletteMod.getUriPaletteDetailed({ uri: 'file:///secret.jpg', space: 'personal' });
  const p2 = await paletteMod.getUriPaletteDetailed({ uri: 'file:///secret.jpg', space: 'personal' });
  assert.equal(p1.status, 'ok');
  assert.equal(p2.status, 'ok');
  assert.equal(calls, 3);
  assert.equal(paletteMod.getCachedUriPalette('personal', 'file:///secret.jpg'), null);
});

test('profileAvatarEvents isolates normal and personal spaces without persisting URIs', () => {
  const events = loadTsModule('src/services/profileAvatarEvents.ts');
  let normalHits = 0;
  let personalHits = 0;
  const unsubN = events.subscribeProfileAvatarChanged('normal', () => {
    normalHits += 1;
  });
  const unsubP = events.subscribeProfileAvatarChanged('personal', () => {
    personalHits += 1;
  });

  events.notifyProfileAvatarChanged('normal');
  assert.equal(normalHits, 1);
  assert.equal(personalHits, 0);

  events.notifyProfileAvatarChanged('personal');
  assert.equal(normalHits, 1);
  assert.equal(personalHits, 1);

  unsubN();
  unsubP();
});

test('Unified soft-mist architecture contracts hold across Companion, Long Chat, Me, Settings, and Floating BottomTabBar', () => {
  const backdropSrc = readProjectFile('src/components/SoftMistPageBackdrop.tsx');
  assert.doesNotMatch(backdropSrc, /avatarWashWrap/);
  assert.doesNotMatch(backdropSrc, /blurRadius=\{/);
  assert.match(backdropSrc, /pageGradientColors/);

  // Companion Chat: high-contrast smoked glass capsule with RoleDeckIcon + soft-mist backdrop + transparent rows + 72dp 0.5px divider + mono time
  const capsuleSrc = readProjectFile('src/im/components/ImHomeActionCapsule.tsx');
  assert.match(capsuleSrc, /rgba\(20, 24, 34, 0\.68\)/);
  assert.match(capsuleSrc, /rgba\(255, 255, 255, 0\.16\)/);
  assert.match(capsuleSrc, /GlassPillOverlay/);
  assert.match(capsuleSrc, /<RoleDeckIcon/);
  assert.doesNotMatch(capsuleSrc, /grid-outline/);

  const imHomeSrc = readProjectFile('src/im/screens/ImHomeScreen.tsx');
  assert.match(imHomeSrc, /useUserSoftMistBackdrop/);
  assert.match(imHomeSrc, /<SoftMistPageBackdrop/);
  assert.match(imHomeSrc, /<ImHomeActionCapsule/);

  const imListSrc = readProjectFile('src/im/components/ImThreadList.tsx');
  assert.match(imListSrc, /IM_ROW_DIVIDER_INSET_LEFT = 72/);
  assert.match(imListSrc, /name="folder-outline"/);
  assert.doesNotMatch(imListSrc, /#EAB308/);
  assert.doesNotMatch(imListSrc, /#10B981/);
  assert.match(imListSrc, /fontFamily:\s*typography\.family\.sans/);
  assert.match(imListSrc, /fontVariant:\s*\['tabular-nums'\]/);

  // Long Chat: unified user avatar mist backdrop + transparent rows + 66dp 0.5px divider + mono time
  const aiHomeSrc = readProjectFile('src/screens/AiHomeScreen.tsx');
  assert.match(aiHomeSrc, /useUserSoftMistBackdrop/);
  assert.match(aiHomeSrc, /<SoftMistPageBackdrop/);
  assert.match(aiHomeSrc, /backgroundColor="transparent"/);
  assert.match(aiHomeSrc, /hideStatusBarShield=\{true\}/);
  assert.match(aiHomeSrc, /AI_ROW_DIVIDER_INSET_LEFT = 66/);
  assert.match(aiHomeSrc, /fontFamily:\s*typography\.family\.mono/);

  // Me & Settings: zero thick gray bands, eyebrow + 0.5px hairlines, unified person-outline, avatar hot-refresh
  const meSrc = readProjectFile('src/screens/MeScreen.tsx');
  assert.match(meSrc, /useUserSoftMistBackdrop/);
  assert.match(meSrc, /subscribeProfileAvatarChanged/);
  assert.match(meSrc, /notifyProfileAvatarChanged/);
  assert.match(meSrc, /isSelfAvatarNotifyRef/);
  assert.match(meSrc, /<EditorialSectionHeader/);
  assert.doesNotMatch(meSrc, /minimalistGap/);
  assert.doesNotMatch(meSrc, /name="person"/);
  assert.match(meSrc, /name="person-outline"/);
  assert.match(meSrc, /typography\.family\.mono/);

  const settingsSrc = readProjectFile('src/screens/SettingsScreen.tsx');
  assert.match(settingsSrc, /useUserSoftMistBackdrop/);
  assert.match(settingsSrc, /<SoftMistPageBackdrop/);
  assert.match(settingsSrc, /backgroundColor="transparent"/);
  assert.match(settingsSrc, /<EditorialSectionHeader/);
  assert.match(settingsSrc, /icon:\s*'person-outline'/);
  assert.doesNotMatch(settingsSrc, /person-circle-outline/);
  assert.doesNotMatch(settingsSrc, /#F6F6F7/);

  const profileInfoSrc = readProjectFile('src/screens/ProfileInfoScreen.tsx');
  assert.match(profileInfoSrc, /notifyProfileAvatarChanged\(space\)/);
  assert.match(profileInfoSrc, /name="person-outline"/);

  // Floating Curatorial Dock BottomTabBar: bottom-half anti-bleed fade, dual-spring ink ribbon, zero gray pill, zero Android elevation, adaptive 3-button metrics
  const tabBarSrc = readProjectFile('src/components/BottomTabBar.tsx');
  assert.match(tabBarSrc, /export function resolveFloatingBottomBarMetrics/);
  assert.match(tabBarSrc, /FLOATING_BAR_HEIGHT = 58/);
  assert.match(tabBarSrc, /FLOATING_BAR_RADIUS = 24/);
  assert.match(tabBarSrc, /FLOATING_BAR_MARGIN_X = 14/);
  assert.match(tabBarSrc, /fadeMaskColor\?:\s*string/);
  assert.match(tabBarSrc, /hexToRgba\(fadeMaskColor, 0\.92\)/);
  assert.match(tabBarSrc, /bottomSeamMask/);
  assert.match(tabBarSrc, /pointerEvents="box-none"/);
  assert.match(tabBarSrc, /LIGHT_SHELL_BORDER = 'rgba\(15, 23, 42, 0\.08\)'/);
  assert.match(tabBarSrc, /floatingShadowHalo/);
  assert.match(tabBarSrc, /top:\s*FLOATING_BAR_HEIGHT - 1/);
  assert.match(tabBarSrc, /lastMeasuredSlotWidthRef/);
  assert.match(tabBarSrc, /<BottomTabNavIcon/);
  assert.doesNotMatch(tabBarSrc, /activePillTrack/);

  const appSrc = readProjectFile('App.tsx');
  assert.match(appSrc, /resolveFloatingBottomBarMetrics\(stableBottomInset\)/);
  assert.match(appSrc, /const bottomBarSurfaceTone = 'transparent'/);
  assert.match(appSrc, /visualMode=\{bottomBarVisualMode\}/);
  assert.match(appSrc, /fadeMaskColor=\{bottomBarFadeMaskColor\}/);
});

test('Option A IP detail consolidation, custom architectural icons, and Android elevation black-border fixes hold', () => {
  const ipDetailSrc = readProjectFile('src/screens/IpDetailScreen.tsx');
  assert.match(ipDetailSrc, /<GalleryFramesIcon/);
  assert.match(ipDetailSrc, /<MonographFolioIcon/);
  assert.doesNotMatch(ipDetailSrc, /name="grid-outline"/);
  assert.doesNotMatch(ipDetailSrc, /onOpenBatchManagement/);
  assert.match(ipDetailSrc, /onEnterGalleryMultiSelect/);
  assert.match(ipDetailSrc, /galleryIndexPlaque/);

  const allImagesSrc = readProjectFile('src/screens/AllImagesScreen.tsx');
  assert.match(allImagesSrc, /initialSelectionMode\?:\s*boolean/);
  assert.match(allImagesSrc, /initialSelectedImageIds\?:\s*number\[\]/);
  assert.match(allImagesSrc, /COALESCE\(s\.coverAssetId, ia\.id\)/);
  assert.doesNotMatch(allImagesSrc, /onStartBatchManagement/);

  const sourcesSheetSrc = readProjectFile('src/components/agent/AgentSourcesSheet.tsx');
  assert.match(sourcesSheetSrc, /backgroundColor:\s*'#FBF7EF'/);
  assert.doesNotMatch(sourcesSheetSrc, /selectedGold/);

  const drawerSrc = readProjectFile('src/components/IpDetailDrawer.tsx');
  assert.match(drawerSrc, /footerBtnGlass:[\s\S]*elevation:\s*0/);

  const detailRowSrc = readProjectFile('src/components/AssetDetailRow.tsx');
  assert.match(detailRowSrc, /Platform\.OS === 'ios' \? shadows\.sm : null/);

  const moodboardHdrSrc = readProjectFile('src/components/CollectionMoodboardHeader.tsx');
  assert.match(moodboardHdrSrc, /Platform\.OS === 'ios' \? shadows\.xs : null/);
  assert.match(moodboardHdrSrc, /collageBoxGlass:[\s\S]*elevation:\s*0/);

  const primaryBtnSrc = readProjectFile('src/components/PrimaryButton.tsx');
  assert.match(primaryBtnSrc, /scale:\s*0\.985/);
  assert.doesNotMatch(primaryBtnSrc, /pressed:\s*\{\s*opacity/);
});
