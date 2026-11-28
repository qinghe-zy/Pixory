const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('OrganizeSegmentedControl keeps exact 3-segment order 分组 | 标签 | 素材 without regressing first two tabs', () => {
  const shared = readProjectFile('src/components/OrganizeShared.tsx');
  assert.match(shared, /export type OrganizeMode = 'groups' \| 'tags' \| 'assets';/);

  const groupsIdx = shared.indexOf("onSelect('groups')");
  const tagsIdx = shared.indexOf("onSelect('tags')");
  const assetsIdx = shared.indexOf("onSelect('assets')");
  assert.ok(groupsIdx > -1 && tagsIdx > -1 && assetsIdx > -1, 'all 3 mode handlers must exist');
  assert.ok(groupsIdx < tagsIdx && tagsIdx < assetsIdx, 'segment order must strictly be groups -> tags -> assets');

  assert.match(shared, /name="folder-copy"/);
  assert.match(shared, /name="label"/);
  assert.match(shared, /name="photo-library"/);

  const organize = readProjectFile('src/screens/OrganizeScreen.tsx');
  assert.match(organize, /GlobalAssetWorkspaceScreen/);
  assert.match(organize, /mode === 'assets'/);
});

test('GlobalAssetWorkspaceScreen composes shared cross-IP taxonomy filters, virtualized gallery, peek modal, batch panel, and space isolation', () => {
  const screen = readProjectFile('src/screens/GlobalAssetWorkspaceScreen.tsx');
  assert.match(screen, /useCrossIpFilterScope/);
  assert.match(screen, /CrossIpFilterSections/);
  assert.match(screen, /VirtualizedAssetCollection/);
  assert.match(screen, /BatchImageOrganizePanel/);
  assert.match(screen, /AssetPeekModal/);
  assert.match(screen, /showIpChip/);
  assert.match(screen, /PersonalStealthCurtain/);
  assert.match(screen, /runWithDatabaseSpace\(space/);
  assert.match(screen, /OrganizeSegmentedControl/);
  assert.match(screen, /tagMatchMode/);
  // Audit hardening regressions: lazy activation latch, selection footer handoff, and heroHidden on AssetDetailRow
  assert.match(screen, /const \[hasActivated, setHasActivated\] = useState\(isActive\)/);
  assert.match(screen, /onSelectionModeChange\?\.\(multiSelect\.isSelectionMode && isActive\)/);
  assert.match(screen, /heroHidden=\{renderCtx\?\.heroHidden\}/);
  assert.match(screen, /enableUndoSnackbar=\{true\}/);

  const home = readProjectFile('src/screens/HomeLibraryScreen.tsx');
  assert.match(home, /onOpenGlobalAssets/);
  assert.match(home, /全部素材/);

  const app = readProjectFile('App.tsx');
  assert.match(app, /name:\s*'global-assets'/);
  assert.match(app, /<GlobalAssetWorkspaceScreen/);
  assert.match(app, /onOpenGlobalAssets=\{\(\) => pushRoute\(\{ name: 'global-assets', space: activeSpace \}\)\}/);
  assert.match(app, /isOrganizeSelectionActive/);
});

test('ViewerCurationSheet supports space-isolated 仅本 IP / 全库跨 IP visual similarity & color exploration routed to global-assets', () => {
  const sheet = readProjectFile('src/components/viewer/ViewerCurationSheet.tsx');
  assert.match(sheet, /const \[similarScope, setSimilarScope\] = useState<'ip' \| 'global'>\('ip'\)/);
  assert.match(sheet, /仅本 IP/);
  assert.match(sheet, /全库跨 IP/);
  assert.match(sheet, /setSimilarScope\('ip'\)/);
  assert.match(sheet, /onExploreSimilarInGallery\(seed, similarScope/);
  assert.match(sheet, /\.\.\.\(similarScope === 'ip' \? \{ ipId: enriched\.ipId \} : \{\}\),[\s\S]{0,60}mediaType:\s*'image'/);

  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  assert.match(viewer, /onExploreSimilarInGallery\?:\s*\(\s*seedImage:\s*ImageListItem,\s*scope\?:\s*'ip' \| 'global'/);
  assert.match(viewer, /onExploreSimilarInGallery\(seed, scope/);

  const app = readProjectFile('App.tsx');
  assert.match(app, /onExploreSimilarInGallery=\{handleViewerExploreSimilar\}/);
  assert.match(
    app,
    /const handleViewerExploreSimilar = useCallback\(\s*\(?\s*seedImage:\s*ImageListItem,\s*scope\?:\s*'ip' \| 'global'/
  );
  assert.match(app, /if \(scope === 'global'\)/);
  assert.match(
    app,
    /name:\s*'global-assets',\s*space:\s*targetSpace,\s*initialSimilarSeedImage:\s*seedImage/
  );
  assert.match(
    app,
    /name:\s*'global-assets',\s*space:\s*targetSpace,\s*initialHueBucket:\s*hueBucket/
  );
});

test('AiIpImagePickerPanel supports ip/global scope switch, group & tag quick filtering, SecureImage, and Personal space isolation', () => {
  const panel = readProjectFile('src/components/ai/AiIpImagePickerPanel.tsx');
  assert.match(panel, /groupRepository\.findByIpId/);
  assert.match(panel, /groupRepository\.findAllWithIpName/);
  assert.match(panel, /tagRepository\.findUsageOverviewByIpId/);
  assert.match(panel, /tagRepository\.findUsageOverview/);
  assert.match(panel, /imageRepository\.findFilteredPage/);
  assert.match(panel, /isDatabaseSpaceActive/);
  assert.match(panel, /SecureImage/);
  assert.match(panel, /本 IP/);
  assert.match(panel, /全库/);
  assert.doesNotMatch(panel, /src\/im|src\/agent-core/);

  const app = readProjectFile('App.tsx');
  assert.match(app, /subscribeTaxonomyChanged\('normal'/);
  assert.match(app, /subscribeTaxonomyChanged\('personal'/);

  const batchPanel = readProjectFile('src/components/BatchImageOrganizePanel.tsx');
  assert.match(batchPanel, /resetMode\('idle'\);\s*setIsExpanded\(false\)/);
});
