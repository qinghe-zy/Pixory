const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');

const pako = require('pako');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

class InMemorySettingsDb {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.db.exec(`
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updatedAt TEXT
      );
    `);
  }

  async getFirstAsync(sql, ...params) {
    return this.db.prepare(sql).get(...params) ?? null;
  }

  async getAllAsync(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }

  async runAsync(sql, ...params) {
    const info = this.db.prepare(sql).run(...params);
    return { changes: Number(info.changes ?? 0), lastInsertRowId: Number(info.lastInsertRowid ?? 0) };
  }
}

test('settingsRepository persists organizePageStyleMode (default immersive) and organizeGroupLayoutMode (default poster)', async () => {
  const { settingsRepository } = loadTsModule('src/database/repositories/settingsRepository.ts');
  const db = new InMemorySettingsDb();

  assert.equal(await settingsRepository.getOrganizePageStyleMode(db), 'immersive');
  assert.equal(await settingsRepository.getOrganizeGroupLayoutMode(db), 'poster');

  await settingsRepository.setOrganizePageStyleMode(db, 'minimalist');
  await settingsRepository.setOrganizeGroupLayoutMode(db, 'wide');

  assert.equal(await settingsRepository.getOrganizePageStyleMode(db), 'minimalist');
  assert.equal(await settingsRepository.getOrganizeGroupLayoutMode(db), 'wide');

  await settingsRepository.setOrganizePageStyleMode(db, 'immersive');
  assert.equal(await settingsRepository.getOrganizePageStyleMode(db), 'immersive');
});

test('buildImmersiveBackdropTheme emits soft gradient stops and accentColor for both chromatic and fallback inputs', () => {
  const { buildImmersiveBackdropTheme } = loadTsModule('src/services/imagePaletteService.ts', {
    'expo-file-system/legacy': {
      deleteAsync: async () => undefined,
    },
    'expo-image-manipulator': {
      SaveFormat: { PNG: 'png' },
      manipulateAsync: async () => ({ base64: null }),
    },
    pako,
  });

  const fallbackTheme = buildImmersiveBackdropTheme(null, null);
  assert.match(fallbackTheme.baseSolidColor, /^#[0-9A-F]{6}$/i);
  assert.match(fallbackTheme.accentColor, /^#[0-9A-F]{6}$/i);
  assert.equal(fallbackTheme.pageGradientColors.length, 4);
  assert.equal(fallbackTheme.heroFadeColors.length, 3);
  assert.equal(fallbackTheme.bottomGlassColors.length, 2);

  const warmTheme = buildImmersiveBackdropTheme('#D96B43', [
    { hex: '#D96B43', hue: 16, weight: 0.7, l: 0.56, s: 0.65, hueBucket: 'orange' },
    { hex: '#4B6FA8', hue: 217, weight: 0.3, l: 0.48, s: 0.38, hueBucket: 'blue' },
  ]);
  assert.notEqual(warmTheme.baseSolidColor, fallbackTheme.baseSolidColor);
  assert.notEqual(warmTheme.accentColor, fallbackTheme.accentColor);
});

test('IpDetailScreen and IpDetailDrawer align with AllImagesScreen immersive backdrop, glass privacy blur controls, and AssetFilterDrawer chrome', () => {
  const ipDetail = readProjectFile('src/screens/IpDetailScreen.tsx');
  const ipDrawer = readProjectFile('src/components/IpDetailDrawer.tsx');

  assert.match(ipDetail, /useIpImmersiveBackdrop/);
  assert.match(ipDetail, /<ImmersivePageBackdrop/);
  assert.match(ipDetail, /<ImmersiveIpStickyHeader/);
  assert.match(ipDetail, /<ImmersiveBottomGlassEdge/);
  assert.match(ipDetail, /<GlassPanelSurface/);
  assert.match(ipDetail, /<GlassToggleSwitch/);
  assert.match(ipDetail, /PERSONAL_COVER_BLUR_OPTIONS/);
  assert.match(ipDetail, /轻雾/);
  assert.match(ipDetail, /隐匿/);

  assert.match(ipDrawer, /maxWidth:\s*340/);
  assert.match(ipDrawer, /width:\s*'84%'/);
  assert.match(ipDrawer, /useReducedMotion/);
  assert.match(ipDrawer, /backgroundColor:\s*colors\.primary\.default/);
});

test('Organize screens support immersive/minimalist toggle in AppearanceSettings and upgrade Groups, Tags, TagResult, and GlobalAssets', () => {
  const appearance = readProjectFile('src/screens/AppearanceSettingsScreen.tsx');
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  const groupOverview = readProjectFile('src/screens/GroupOverviewScreen.tsx');
  const tagsOverview = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  const tagResult = readProjectFile('src/screens/TagResultScreen.tsx');
  const globalAssets = readProjectFile('src/screens/GlobalAssetWorkspaceScreen.tsx');

  assert.match(appearance, /useOrganizePageStylePreference/);
  assert.match(appearance, /整理页沉浸玻璃模式/);
  assert.match(appearance, /整理页简约模式/);

  assert.match(globalGroups, /useOrganizePageStylePreference/);
  assert.match(globalGroups, /useOrganizeGroupLayoutPreference/);
  assert.match(globalGroups, /<ImmersiveGroupCoverCard/);
  assert.match(globalGroups, /<ImmersivePageBackdrop/);
  assert.match(globalGroups, /<GlobalGroupCard/); // Minimalist mode preserved

  assert.match(groupOverview, /useIpImmersiveBackdrop/);
  assert.match(groupOverview, /<ImmersiveGroupCoverCard/);
  assert.match(groupOverview, /<ImmersivePageBackdrop/);

  assert.match(tagsOverview, /useOrganizePageStylePreference/);
  assert.match(tagsOverview, /useOrganizeBackdrop/);
  assert.match(tagsOverview, /<ImmersivePageBackdrop/);
  assert.match(tagsOverview, /tone=\{surfaceTone\}/);

  assert.match(tagResult, /useIpImmersiveBackdrop/);
  assert.match(tagResult, /<ImmersivePageBackdrop/);
  assert.match(tagResult, /<ImmersiveIpStickyHeader/);
  assert.match(tagResult, /tone="glass"/);

  assert.match(globalAssets, /useOrganizePageStylePreference/);
  assert.match(globalAssets, /!isEmbeddedOrganizeTab \|\| organizeStyleMode === 'immersive'/);
  assert.match(globalAssets, /useOrganizeBackdrop/);
  assert.match(globalAssets, /<ImmersivePageBackdrop/);
  assert.match(globalAssets, /tone=\{surfaceTone\}/);
});

test('Code review hardening: no nested Pressable in ImmersiveGroupCoverCard, no BottomTabBar glass overlap, and transparent TagResult moodboard container', () => {
  const groupCard = readProjectFile('src/components/ImmersiveGroupCoverCard.tsx');
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  const tagsOverview = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  const globalAssets = readProjectFile('src/screens/GlobalAssetWorkspaceScreen.tsx');
  const tagResult = readProjectFile('src/screens/TagResultScreen.tsx');
  const moodboardHeader = readProjectFile('src/components/CollectionMoodboardHeader.tsx');
  const ipDetail = readProjectFile('src/screens/IpDetailScreen.tsx');

  // No nested Pressable inside ImmersiveGlassIconButton
  assert.doesNotMatch(groupCard, /<ImmersiveGlassIconButton[\s\S]{0,400}<Pressable/);
  // Defensive hex alpha helper instead of raw string concatenation
  assert.match(groupCard, /function withHexAlpha\(/);
  assert.doesNotMatch(groupCard, /\$\{accentColor\}CC/);

  // Bottom glass edge never overlaps BottomTabBar or BatchImageOrganizePanel
  assert.match(globalGroups, /isImmersive && !footer \? <ImmersiveBottomGlassEdge/);
  assert.match(tagsOverview, /isImmersive && !footer \? <ImmersiveBottomGlassEdge/);
  assert.match(globalAssets, /isImmersive && !multiSelect\.isSelectionMode && !externalFooter \?/);
  assert.match(tagResult, /!multiSelect\.isSelectionMode \? <ImmersiveBottomGlassEdge/);

  // Hero top bar passes center taps through to cover Pressable
  assert.match(ipDetail, /pointerEvents="box-none" style=\{\[styles\.heroTopRow/);
  // TagsOverview avoids double status-bar inset in multi-select mode
  assert.match(tagsOverview, /isImmersive && !isSelectionMode && \{ paddingTop: statusBarHeight \+ spacing\[2\] \}/);
  // TagResult moodboard header supports transparent glass tone
  assert.match(moodboardHeader, /containerGlass:\s*\{\s*backgroundColor:\s*'transparent'/);
  assert.match(tagResult, /moodboardHeroWrapper:\s*\{\s*backgroundColor:\s*'transparent'/);
});

test('Organize compact immersive header renders 3D stacked glass control driven by scrollY while keeping expanded hero and minimalist modes unchanged', () => {
  const organizeShared = readProjectFile('src/components/OrganizeShared.tsx');
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  const tagsOverview = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  const globalAssets = readProjectFile('src/screens/GlobalAssetWorkspaceScreen.tsx');

  // 3D stacked deck only triggers in compact glass mode
  assert.match(organizeShared, /if \(collapsed && isGlass\)/);
  assert.match(organizeShared, /ImmersiveStackedOrganizeControl/);
  assert.match(organizeShared, /const zIndex = 3 - stackDepth;/);
  assert.match(organizeShared, /pointerEvents=\{cardInteractive \? 'auto' : 'none'\}/);
  assert.match(organizeShared, /deckExpandHitOverlay/);
  assert.match(organizeShared, /foldedShellStyle/);
  assert.match(organizeShared, /deckCardInactive:\s*\{\s*backgroundColor:\s*'transparent',\s*elevation:\s*0/);
  assert.match(organizeShared, /useAnimatedReaction/);
  assert.match(organizeShared, /withSpring\(isExpanded \? 1 : 0/);

  // All 3 Organize tabs pass scrollY into their compact OrganizeSegmentedControl
  assert.match(globalGroups, /<OrganizeSegmentedControl[\s\S]{0,220}collapsed=\{true\}[\s\S]{0,120}scrollY=\{scrollY\}/);
  assert.match(tagsOverview, /<OrganizeSegmentedControl[^>]*collapsed=\{true\}[^>]*scrollY=\{scrollY\}/);
  assert.match(globalAssets, /<OrganizeSegmentedControl[^>]*collapsed=\{true\}[^>]*scrollY=\{scrollY\}/);
});

test('Immersive glass skeletons match poster/wide/gallery/tag layouts instead of opaque white bars', () => {
  const listSkeleton = readProjectFile('src/components/ListSkeleton.tsx');
  const gallerySkeleton = readProjectFile('src/components/GallerySkeleton.tsx');
  const tagSkeleton = readProjectFile('src/components/TagSkeleton.tsx');
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  const groupOverview = readProjectFile('src/screens/GroupOverviewScreen.tsx');
  const tagsOverview = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  const allImages = readProjectFile('src/screens/AllImagesScreen.tsx');
  const groupImages = readProjectFile('src/screens/GroupImagesScreen.tsx');
  const tagResult = readProjectFile('src/screens/TagResultScreen.tsx');
  const globalAssets = readProjectFile('src/screens/GlobalAssetWorkspaceScreen.tsx');

  assert.match(listSkeleton, /variant === 'poster'/);
  assert.match(listSkeleton, /variant === 'wide'/);
  assert.match(listSkeleton, /aspectRatio:\s*4 \/ 5/);
  assert.match(listSkeleton, /aspectRatio:\s*16 \/ 9/);
  assert.match(listSkeleton, /glassSkeletonColors/);

  assert.match(gallerySkeleton, /tone = 'default'/);
  assert.match(gallerySkeleton, /skeletonCardGlass/);
  assert.match(gallerySkeleton, /skeletonGridCellGlass/);

  assert.match(tagSkeleton, /tone = 'default'/);
  assert.match(tagSkeleton, /glassTagCard/);

  assert.match(globalGroups, /<ListSkeleton[\s\S]{0,160}variant=\{isImmersive \? groupLayout : 'list'\}/);
  assert.match(groupOverview, /<ListSkeleton[\s\S]{0,160}tone="glass"[\s\S]{0,160}variant=\{groupLayout\}/);
  assert.match(tagsOverview, /<TagSkeleton active=\{isActive\} tone=\{surfaceTone\}/);
  assert.match(allImages, /<GallerySkeleton[\s\S]{0,160}tone="glass"/);
  assert.match(groupImages, /<GallerySkeleton[\s\S]{0,160}tone="glass"/);
  assert.match(tagResult, /<GallerySkeleton[\s\S]{0,160}tone="glass"/);
  assert.match(globalAssets, /<GallerySkeleton[\s\S]{0,160}tone=\{surfaceTone\}/);
});

test('Gallery Layout/Sort drawers use matte InWindowModal bottom sheets while AnchoredContextMenu keeps smoked glass surfaces', () => {
  const glassSurface = readProjectFile('src/components/GlassPillSurface.tsx');
  const layoutMenu = readProjectFile('src/components/LayoutMenuButton.tsx');
  const sortMenu = readProjectFile('src/components/SortMenuButton.tsx');
  const contextMenu = readProjectFile('src/components/AnchoredContextMenu.tsx');
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');

  assert.match(glassSurface, /export const glassMenuStyles/);
  assert.match(glassSurface, /export function GlassMenuOverlay/);

  // LayoutMenuButton and SortMenuButton now render compact matte InWindowModal bottom sheets (zero frosted glass blur)
  assert.doesNotMatch(layoutMenu, /GlassMenuOverlay/);
  assert.doesNotMatch(layoutMenu, /glassMenuStyles\.menu/);
  assert.match(layoutMenu, /colors\.gallery\.sheetDarkBg/);
  assert.match(layoutMenu, /colors\.gallery\.sheetLightBg/);
  assert.match(layoutMenu, /VIEW_MODE_SEGMENTS/);
  assert.doesNotMatch(sortMenu, /GlassMenuOverlay/);
  assert.doesNotMatch(sortMenu, /glassMenuStyles\.menu/);
  assert.match(sortMenu, /GALLERY_SORT_DIMENSIONS/);
  assert.match(sortMenu, /selectOrToggleSortDimension/);
  assert.match(contextMenu, /tone = 'default'/);
  assert.match(contextMenu, /isGlass && glassMenuStyles\.menu/);
  assert.match(globalGroups, /<AnchoredContextMenu[\s\S]{0,260}tone=\{isImmersive \? 'glass' : 'default'\}/);
});

test('GroupImagesScreen and TagResultScreen keep selection mode toggle wired so Select All and Exit buttons appear in multi-select mode', () => {
  const groupImages = readProjectFile('src/screens/GroupImagesScreen.tsx');
  const tagResult = readProjectFile('src/screens/TagResultScreen.tsx');

  assert.doesNotMatch(groupImages, /onToggleSelectionMode=\{multiSelect\.isSelectionMode \? undefined/);
  assert.match(groupImages, /onToggleSelectionMode=\{handleToggleSelectionMode\}/);
  assert.doesNotMatch(tagResult, /onToggleSelectionMode=\{multiSelect\.isSelectionMode \? undefined/);
  assert.match(tagResult, /onToggleSelectionMode=\{handleToggleSelectionMode\}/);
});


test('Organize immersive mode uses transparent seamless BottomTabBar, IpDetailScreen stays unblurred with balanced masonry, and new modes use dedicated skeletons', () => {
  const bottomTabBar = readProjectFile('src/components/BottomTabBar.tsx');
  const appSrc = readProjectFile('App.tsx');
  const ipDetail = readProjectFile('src/screens/IpDetailScreen.tsx');
  const homeGallery = readProjectFile('src/components/gallery/HomeGallerySpreadView.tsx');

  // Seamless transparent BottomTabBar unified across all root tabs
  assert.match(bottomTabBar, /surfaceTone\?:\s*BottomTabBarSurfaceTone/);
  assert.match(bottomTabBar, /wrapTransparent:\s*\{[\s\S]*backgroundColor:\s*'transparent'[\s\S]*borderTopWidth:\s*0/);
  assert.match(appSrc, /const bottomBarSurfaceTone = 'transparent'/);

  // IpDetailScreen: balanced 2-column masonry + zero internal blur + floating loading back button + dedicated skeleton
  assert.match(ipDetail, /editorialMasonryColumns/);
  assert.match(ipDetail, /IpDetailMonographSkeleton/);
  assert.match(ipDetail, /fallbackTopBarFloating/);
  assert.doesNotMatch(ipDetail, /blurRadius=\{/);
  assert.doesNotMatch(ipDetail, /coverBlurRadius=\{/);

  // HomeGallerySpreadView uses dedicated HomeGallerySkeleton rather than legacy IPCardSkeleton
  assert.match(homeGallery, /<HomeGallerySkeleton/);
  assert.doesNotMatch(homeGallery, /<IPCardSkeleton/);
});
