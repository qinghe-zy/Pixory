const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('Global list baseline tokens and EditorialPressableRow guardrails hold', () => {
  const colorsSrc = readProjectFile('src/design/tokens/colors.ts');
  assert.match(colorsSrc, /inkPrimary:\s*'#18181B'/);
  assert.match(colorsSrc, /inkBody:\s*'#26262B'/);
  assert.match(colorsSrc, /inkSecondary:\s*'#6E6E77'/);
  assert.match(colorsSrc, /inkMuted:\s*'#9898A2'/);
  assert.match(colorsSrc, /hairline:\s*'rgba\(24, 24, 27, 0\.06\)'/);
  assert.match(colorsSrc, /rowPressed:\s*'rgba\(24, 24, 27, 0\.035\)'/);
  assert.match(colorsSrc, /terracotta:\s*'#B8503C'/);

  const pressableSrc = readProjectFile('src/components/EditorialPressableRow.tsx');
  assert.match(pressableSrc, /android_ripple=\{null\}/);
  assert.match(pressableSrc, /SCROLL_SAFE_PRESS_DELAY_MS = 55/);
  assert.match(pressableSrc, /unstable_pressDelay=\{SCROLL_SAFE_PRESS_DELAY_MS\}/);
  assert.match(pressableSrc, /useReducedMotion/);
  assert.match(pressableSrc, /PRESSED_SCALE = 0\.985/);
  const pressableCodeOnly = pressableSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.doesNotMatch(pressableCodeOnly, /overflow:\s*'hidden'/);
});

test('Long chat AiHomeScreen de-blues chrome, compacts top stack, and adds seamless role-rail right fade', () => {
  const aiHomeSrc = readProjectFile('src/screens/AiHomeScreen.tsx');
  assert.doesNotMatch(aiHomeSrc, /aiLightColors\.primary/);
  assert.doesNotMatch(aiHomeSrc, /#5B9CF6|#4A8BE6|#EBF4FE/);
  assert.match(aiHomeSrc, /minHeight:\s*56/);
  assert.match(aiHomeSrc, /rightAccessory=\{/);
  assert.match(aiHomeSrc, /fadeEndColor=\{backdropTheme\.roleRailFadeColor\}/);
  assert.match(aiHomeSrc, /AI_ROW_DIVIDER_INSET_LEFT = 66/);
  assert.match(aiHomeSrc, /AI_ROW_DIVIDER_INSET_RIGHT = 16/);
  assert.match(aiHomeSrc, /EditorialPressableRow/);

  const railSrc = readProjectFile('src/components/ai/AiRoleCardRail.tsx');
  assert.match(railSrc, /fadeEndColor\?:\s*string/);
  assert.match(railSrc, /rightEdgeFade/);
  assert.match(railSrc, /LinearGradient/);
});

test('Companion chat ImThreadList removes bright green dot, purifies main queue, guards all-folded empty state, and unifies terracotta tokens', () => {
  const { buildImThreadFeed } = loadTsModule('src/im/utils/buildImThreadFeed.ts');
  const feed = buildImThreadFeed([
    {
      id: 't1',
      space: 'normal',
      roleCardId: 'r1',
      title: '小鱼',
      lastMessagePreview: '早安',
      lastMessageAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
      isPinned: false,
      isFolded: false,
    },
    {
      id: 't2',
      space: 'normal',
      roleCardId: 'r2',
      title: '已折叠角色',
      lastMessagePreview: '晚安',
      lastMessageAt: '2026-12-20T09:00:00.000Z',
      updatedAt: '2026-12-20T09:00:00.000Z',
      isPinned: false,
      isFolded: true,
    },
  ]);

  assert.equal(feed.displayItems.length, 1);
  assert.equal(feed.displayItems[0].type, 'thread');
  assert.equal(feed.displayItems[0].key, 't1');
  assert.equal(feed.foldedList.length, 1);
  assert.equal(feed.foldedList[0].id, 't2');

  const imListSrc = readProjectFile('src/im/components/ImThreadList.tsx');
  assert.doesNotMatch(imListSrc, /#10B981/);
  assert.doesNotMatch(imListSrc, /#C2593F|#B86B4B/);
  assert.match(imListSrc, /colors\.list\.terracotta/);
  assert.match(imListSrc, /colors\.list\.paperStamp/);
  assert.match(imListSrc, /CompanionAvatarPlaceholder/);
  assert.match(imListSrc, /ListFooterComponent=\{renderFooter\}/);
  assert.match(imListSrc, /const hasMainThreads = displayItems\.length > 0;/);
  assert.match(imListSrc, /if \(foldedList\.length > 0\) \{\s*return null;\s*\}/);
  assert.match(imListSrc, /IM_ROW_DIVIDER_INSET_LEFT = 72/);
  assert.match(imListSrc, /IM_ROW_DIVIDER_INSET_RIGHT = 16/);
});

test('Home unprinted plate placeholder and Organize immersive cards follow crop-mark, 5-stop scrim, reduced-motion, and zero-synthetic-mono rules', () => {
  const plateSrc = readProjectFile('src/components/gallery/UnprintedPlatePlaceholder.tsx');
  assert.match(plateSrc, /CROP_MARK_SIZE = 6/);
  assert.match(plateSrc, /CROP_MARK_STROKE = 0\.8/);
  assert.match(plateSrc, /rgba\(24, 24, 27, 0\.22\)/);
  assert.doesNotMatch(plateSrc, /<Text\b/);

  const spreadSrc = readProjectFile('src/components/gallery/HomeGallerySpreadView.tsx');
  assert.match(spreadSrc, /<UnprintedPlatePlaceholder/);
  assert.match(spreadSrc, /useReducedMotion/);

  const groupCardSrc = readProjectFile('src/components/ImmersiveGroupCoverCard.tsx');
  assert.match(groupCardSrc, /useReducedMotion/);
  assert.match(groupCardSrc, /locations=\{\[0, 0\.28, 0\.56, 0\.82, 1\]\}/);
  assert.match(groupCardSrc, /metaDateText:[\s\S]*?fontFamily:\s*typography\.family\.mono[\s\S]*?fontVariant:\s*\['tabular-nums'\][\s\S]*?fontWeight:\s*'400'/);
  assert.match(groupCardSrc, /metaCountText:[\s\S]*?fontFamily:\s*typography\.family\.monoBold[\s\S]*?fontVariant:\s*\['tabular-nums'\][\s\S]*?fontWeight:\s*'400'/);

  const globalGroupsSrc = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  assert.match(globalGroupsSrc, /groupFooterMetaFallback/);

  const previewSrc = readProjectFile('src/utils/formatMessagePreview.ts');
  assert.doesNotMatch(previewSrc, /\(\?<=/);
});

test('MeScreen collector identity card, space-isolated spectrum race guard, privacy anchor haptic timing, and inset dividers hold', () => {
  const meSrc = readProjectFile('src/screens/MeScreen.tsx');
  assert.match(meSrc, /ME_ROW_DIVIDER_INSET_LEFT = 48/);
  assert.match(meSrc, /ME_ROW_DIVIDER_INSET_RIGHT = 16/);
  assert.match(meSrc, /containerStyle=\{styles\.collectorCardOuter\}/);
  assert.match(meSrc, /containerStyle=\{styles\.privacyAnchorOuter\}/);
  assert.match(meSrc, /collectorSpectrumStrip/);
  assert.match(meSrc, /spectrumRequestIdRef/);
  assert.match(meSrc, /setSpaceSpectrum\(\{ space, hexes: \[\] \}\)/);
  assert.match(meSrc, /spaceSpectrum\.space === space \? spaceSpectrum\.hexes : \[\]/);
  assert.match(meSrc, /privacyAnchorShell/);
  assert.match(meSrc, /Haptics\.impactAsync\(Haptics\.ImpactFeedbackStyle\.Light\)/);
  assert.doesNotMatch(meSrc, /onPressIn=[\s\S]{0,120}Haptics/);

  const repoSrc = readProjectFile('src/database/repositories/ipRepository.ts');
  assert.match(repoSrc, /async findSpaceSpectrumHexes/);

  const paletteMod = loadTsModule('src/services/imagePaletteService.ts', {
    './jsDominantColorFallback': {
      extractImagePaletteDetailedJs: async () => ({ status: 'empty', swatches: [] }),
      extractImagePaletteJs: async () => [],
    },
  });
  assert.match(paletteMod.tuneCollectorSpectrumHex('#FF3366'), /^#[0-9A-F]{6}$/);
  assert.equal(paletteMod.tuneCollectorSpectrumHex('invalid'), null);
});
