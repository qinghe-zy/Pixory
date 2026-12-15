const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const { matchPigmentFootnote } = loadTsModule('src/utils/pigmentFootnote.ts');

test('matchPigmentFootnote resolves accurate OKLab pigment footnotes and rejects invalid hex', () => {
  const blue = matchPigmentFootnote('#2F4D9B');
  assert.ok(blue);
  assert.equal(blue.name, '群青');
  assert.ok(blue.deltaE < 0.01);

  const ink = matchPigmentFootnote('#141517');
  assert.ok(ink);
  assert.equal(ink.name, '玄墨');

  const paper = matchPigmentFootnote('#F7F7F5');
  assert.ok(paper);
  assert.equal(paper.name, '精白');

  assert.equal(matchPigmentFootnote(''), null);
  assert.equal(matchPigmentFootnote('#ZZZZZZ'), null);
  assert.equal(matchPigmentFootnote(null), null);
});

test('new gallery curation components enforce restrained achromatic design policy', () => {
  const filesToAudit = [
    'src/design/tokens/colors.ts',
    'src/components/gallery/HomeGallerySpreadView.tsx',
    'src/components/gallery/IpColorSpectrumBar.tsx',
    'src/components/gallery/IpChaptersRail.tsx',
    'src/components/gallery/DiptychReaderModal.tsx',
    'src/components/gallery/SilverDevelopImage.tsx',
    'src/components/viewer/ViewerMuseumFrameOverlay.tsx',
    'src/components/viewer/LightboxCompareModal.tsx',
  ];

  for (const rel of filesToAudit) {
    const src = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    assert.equal(src.includes('foilGold'), false, `${rel} must not reintroduce foilGold`);
    assert.equal(src.includes('ZCOOLXiaoWei'), false, `${rel} must not use ZCOOLXiaoWei`);
    assert.equal(src.includes('PlayfairDisplay_400Regular_Italic'), false, `${rel} must not use italic serif`);
    assert.equal(src.includes('Private Monograph'), false, `${rel} must not use pretentious English copy`);
  }

  // Verify HomePageStyleMode switch exists in AppearanceSettingsScreen and settingsRepository
  const appearanceSrc = fs.readFileSync(
    path.join(rootDir, 'src/screens/AppearanceSettingsScreen.tsx'),
    'utf8',
  );
  assert.ok(appearanceSrc.includes('useHomePageStylePreference'));
  assert.ok(appearanceSrc.includes('画廊模式'));
  assert.ok(appearanceSrc.includes('简约模式'));

  // Security guard: all M1 full-screen overlays must use InWindowModal (never raw RN Modal)
  // so Personal space privacy curtain & Android LIFO back handling are never bypassed.
  const modalFiles = [
    'src/components/viewer/ViewerMuseumFrameOverlay.tsx',
    'src/components/viewer/LightboxCompareModal.tsx',
    'src/components/gallery/DiptychReaderModal.tsx',
  ];
  for (const rel of modalFiles) {
    const src = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    assert.ok(src.includes('InWindowModal'), `${rel} must use InWindowModal`);
    assert.equal(/<Modal[\s>]/.test(src), false, `${rel} must not render raw RN <Modal>`);
  }
});
