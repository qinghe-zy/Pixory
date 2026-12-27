const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('SQLite V83 migration and self-healing schema helper define asset_stacks and image_assets stack columns', () => {
  const schemaSrc = readProjectFile('src/database/schema.ts');
  assert.match(schemaSrc, /DATABASE_VERSION\s*=\s*(?:8[3-9]|9[0-9])/);
  assert.match(schemaSrc, /export const MIGRATION_STATEMENTS_V83/);
  assert.match(schemaSrc, /CREATE TABLE IF NOT EXISTS asset_stacks/);
  assert.match(schemaSrc, /ALTER TABLE image_assets ADD COLUMN stackId/);
  assert.match(schemaSrc, /ALTER TABLE image_assets ADD COLUMN stackOrder/);

  const dbSrc = readProjectFile('src/database/db.ts');
  assert.match(dbSrc, /MIGRATION_STATEMENTS_V83/);
  assert.match(dbSrc, /currentVersion < 83/);
  assert.match(dbSrc, /await ensureAssetStackSchema\(database\)/);
});

test('Scheme A anti-vanishing invariant restricts collapseStacks strictly to unfiltered AllImagesScreen', () => {
  const repoSrc = readProjectFile('src/database/repositories/imageRepository.ts');
  assert.match(repoSrc, /const hasNarrowFilter = Boolean/);
  assert.match(repoSrc, /if \(options\?\.collapseStacks && !hasNarrowFilter\)/);
  assert.match(repoSrc, /reconcileStacksInTransaction\(tx, affectedStackIds, \{ pruneUnderTwo: false \}\)/);
  assert.match(repoSrc, /reconcileStacksInTransaction\(tx, affectedStackIds, \{ pruneUnderTwo: true \}\)/);

  const allImagesSrc = readProjectFile('src/screens/AllImagesScreen.tsx');
  assert.match(allImagesSrc, /const shouldCollapseStacks = !hasBaseFilters && !hasVisualPresetEntry/);
  assert.match(allImagesSrc, /collapseStacks: shouldCollapseStacks \|\| undefined/);

  // GroupImagesScreen must NEVER collapse stacks so non-cover group members cannot vanish
  const groupImagesSrc = readProjectFile('src/screens/GroupImagesScreen.tsx');
  assert.doesNotMatch(groupImagesSrc, /collapseStacks:\s*true/);
});

test('Whole-stack multi-select, Flipbook transition={0}, cross-space migration, and Swiss ImageDetailScreen guards hold', () => {
  const batchSrc = readProjectFile('src/components/BatchImageOrganizePanel.tsx');
  assert.match(batchSrc, /findLiveMembersByStackIds/);
  assert.match(batchSrc, /isExpandingStacks/);
  assert.match(batchSrc, /叠为版本栈/);
  assert.match(batchSrc, /解散叠栈/);
  assert.match(batchSrc, /包含 \$\{selectedStackCount\} 个版本叠栈，共 \$\{selectedCount\} 张素材/);

  const flipbookSrc = readProjectFile('src/components/gallery/AssetStackFlipbookModal.tsx');
  assert.match(flipbookSrc, /from '\.\.\/InWindowModal'/);
  assert.doesNotMatch(flipbookSrc, /from 'react-native'[\s\S]{0,400}\bModal\b/);
  assert.match(flipbookSrc, /<PersonalStealthCurtain space=\{space\}/);
  assert.match(flipbookSrc, /membersLengthShared\.value/);
  assert.match(flipbookSrc, /railWidthShared\.value/);
  assert.match(flipbookSrc, /transition=\{0\}/);
  assert.match(flipbookSrc, /<LightboxCompareModal/);

  const spaceMigSrc = readProjectFile('src/services/spaceMigrationService.ts');
  assert.match(spaceMigSrc, /assetStackRepository\.findByIpId/);
  assert.match(spaceMigSrc, /assetStackRepository\.cloneStacksForMigratedIp/);

  const moveSrc = readProjectFile('src/services/videoMoveService.ts');
  assert.match(moveSrc, /assetStackRepository\.detachAssetsFromStacks/);

  const detailSrc = readProjectFile('src/screens/ImageDetailScreen.tsx');
  assert.match(detailSrc, /metadataSeqRef/);
  assert.match(detailSrc, /readAssetHeaderMetadata/);
  assert.match(detailSrc, /<PersonalStealthCurtain space=\{routeSpace\}/);
  assert.match(detailSrc, /<ChromaticSignatureBand/);
  assert.match(detailSrc, /<SwissSpecGrid/);
  assert.match(detailSrc, /<ArchivalHeaderMetadataSection/);
  assert.match(detailSrc, /<AssetStackFlipbookModal/);

  const gridSrc = readProjectFile('src/components/gallery/SwissArchivalMetadataGrid.tsx');
  assert.match(gridSrc, /if \(swatches\.length === 0\) \{\s*return null;/);
});
