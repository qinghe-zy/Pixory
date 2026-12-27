const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

test('assetMutationEvents emits space-isolated restored events and increments per-space cache versions', () => {
  const bus = loadTsModule('src/services/assetMutationEvents.ts');
  const normalEvents = [];
  const personalEvents = [];

  const unsubNormal = bus.subscribeAssetMutations('normal', (e) => normalEvents.push(e));
  const unsubPersonal = bus.subscribeAssetMutations('personal', (e) => personalEvents.push(e));

  const normalV0 = bus.getAssetMutationVersion('normal');
  const personalV0 = bus.getAssetMutationVersion('personal');

  bus.emitAssetDeleted('normal', 42);
  assert.equal(bus.getAssetMutationVersion('normal'), normalV0 + 1);
  assert.equal(bus.getAssetMutationVersion('personal'), personalV0);

  bus.emitAssetRestored('normal', 42);
  assert.equal(bus.getAssetMutationVersion('normal'), normalV0 + 2);
  assert.equal(bus.getAssetMutationVersion('personal'), personalV0);

  bus.emitAssetRestored('personal', 7);
  assert.equal(bus.getAssetMutationVersion('personal'), personalV0 + 1);

  assert.deepEqual(normalEvents, [
    { type: 'deleted', space: 'normal', imageId: 42 },
    { type: 'restored', space: 'normal', imageId: 42 },
  ]);
  assert.deepEqual(personalEvents, [
    { type: 'restored', space: 'personal', imageId: 7 },
  ]);

  unsubNormal();
  unsubPersonal();
});

test('exiting ImageViewerScreen / ImageDetailScreen never triggers global refreshToken reloads for patch/delete/restore', () => {
  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  const compare = readProjectFile('src/components/viewer/LightboxCompareModal.tsx');
  const detail = readProjectFile('src/screens/ImageDetailScreen.tsx');
  const app = readProjectFile('App.tsx');

  // ImageViewerScreen soft-delete & undo rely on emitAssetDeleted/emitAssetRestored instead of bumping libraryRefreshToken on exit.
  assert.doesNotMatch(viewer, /hasDeletedInSessionRef\.current\s*=\s*true/);
  assert.match(viewer, /emitAssetDeleted\(context\.space, target\.id\)/);
  assert.match(viewer, /emitAssetRestored\(context\.space, target\.id\)/);

  // LightboxCompareModal favorite / cull / undo-cull no longer call onMutated (only stack merge/rollback still does).
  assert.doesNotMatch(compare, /emitAssetPatched\(space, target\.id, \{ isFavorite: nextFav \}\);\s*onMutated/);
  assert.doesNotMatch(compare, /emitAssetDeleted\(space, target\.id\);\s*void Haptics[\s\S]{0,120}onMutated/);
  assert.match(compare, /emitAssetRestored\(space, last\.image\.id\)/);

  // ImageDetailScreen delete / undo / favorite propagate via mutation bus instead of popAndRefresh.
  assert.match(detail, /emitAssetRestored\(routeSpace, image\.id\)/);
  assert.doesNotMatch(detail, /emitAssetPatched\(routeSpace, image\.id, \{ isFavorite: updated\.isFavorite \}\);\s*onRefreshedRef/);
  assert.match(app, /name === 'image-detail'[\s\S]{0,400}onDeleted=\{popRoute\}/);
});

test('list screens do not force full refreshLibrary right after emitAssetPatched favorite toggles', () => {
  const files = [
    'src/screens/AllImagesScreen.tsx',
    'src/screens/FavoritesScreen.tsx',
    'src/screens/GlobalAssetWorkspaceScreen.tsx',
    'src/screens/GroupImagesScreen.tsx',
    'src/screens/TagResultScreen.tsx',
    'src/screens/IpDetailScreen.tsx',
    'src/screens/RecentViewedScreen.tsx',
  ];

  for (const file of files) {
    const src = readProjectFile(file);
    assert.doesNotMatch(
      src,
      /emitAssetPatched\([^)]+\);\s*(onChanged|onRefreshed)\??\(\)/,
      `${file} should not trigger global refresh immediately after emitAssetPatched`,
    );
  }
});

test('assetMutationEvents splits recentViewedMutationVersion from assetMutationVersion', () => {
  const bus = loadTsModule('src/services/assetMutationEvents.ts');
  const normalAssetV0 = bus.getAssetMutationVersion('normal');
  const normalRecentV0 = bus.getRecentViewedMutationVersion('normal');

  // Pure lastViewedAt patch does NOT invalidate general gallery/modal assetMutationVersion
  bus.emitAssetPatched('normal', 99, { lastViewedAt: '2026-12-20T00:00:00.000Z' });
  assert.equal(bus.getAssetMutationVersion('normal'), normalAssetV0);
  assert.equal(bus.getRecentViewedMutationVersion('normal'), normalRecentV0 + 1);

  // Explicit emitRecentViewedMutated only bumps recentViewedMutationVersion
  bus.emitRecentViewedMutated('normal');
  assert.equal(bus.getAssetMutationVersion('normal'), normalAssetV0);
  assert.equal(bus.getRecentViewedMutationVersion('normal'), normalRecentV0 + 2);

  // Real asset mutation (e.g. favorite) still bumps assetMutationVersion
  bus.emitAssetPatched('normal', 99, { isFavorite: true });
  assert.equal(bus.getAssetMutationVersion('normal'), normalAssetV0 + 1);
});

test('AI/IM return refresh uses write-layer dirty version bus and screen self-check instead of blind exit refresh', () => {
  const app = readProjectFile('App.tsx');
  const aiHome = readProjectFile('src/screens/AiHomeScreen.tsx');
  const imHome = readProjectFile('src/im/screens/ImHomeScreen.tsx');
  const imRepo = readProjectFile('src/im/repository/imThreadRepository.ts');
  const aiThreadRepo = readProjectFile('src/database/repositories/aiThreadRepository.ts');
  const roleRepo = readProjectFile('src/database/repositories/aiRoleCardRepository.ts');
  const aiChat = readProjectFile('src/screens/AiChatScreen.tsx');

  // App.tsx no longer blindly increments aiHomeRefreshToken on leaving routes
  assert.doesNotMatch(app, /shouldRefreshAiHomeOnLeave/);
  assert.doesNotMatch(app, /prevOverlayDepthRef/);

  // Write-layer repositories own dirty version bumps
  assert.match(aiThreadRepo, /markAiThreadsMutated\(/);
  assert.match(roleRepo, /markRoleCardsMutated\(/);
  assert.match(imRepo, /markImThreadsMutated\(/);
  // markImThreadRead only notifies when unread rows actually changed
  assert.match(imRepo, /export async function markImThreadRead[\s\S]{0,420}if \(\(res\.changes \?\? 0\) <= 0\)/);

  // Screens self-check version on focus/active instead of unconditional reload
  assert.match(aiHome, /getAiThreadsMutationVersion\(space\)/);
  assert.match(aiHome, /getRoleCardsMutationVersion\(space\)/);
  assert.match(imHome, /getImThreadsMutationVersion\(space\)/);
  assert.match(imHome, /getRoleCardsMutationVersion\(space\)/);
  assert.match(aiChat, /aiChatGuideSeenCache/);
  assert.match(aiChat, /getAiAppearanceMutationVersion\(space\)/);
});

test('useScreenLoad cacheVersion and useOnRouteResume version gating prevent redundant reloads on read-only return', () => {
  const screenLoad = readProjectFile('src/hooks/useScreenLoad.ts');
  const portal = readProjectFile('src/components/RootOverlayPortal.tsx');
  const recentScreen = readProjectFile('src/screens/RecentViewedScreen.tsx');
  const modalFiles = [
    'src/components/gallery/DiptychReaderModal.tsx',
    'src/components/gallery/ZineMonographReaderModal.tsx',
    'src/components/gallery/ChromaticConstellationModal.tsx',
    'src/components/gallery/AssetStackFlipbookModal.tsx',
    'src/components/viewer/LightboxCompareModal.tsx',
  ];

  assert.match(screenLoad, /cacheVersion\?: number;/);
  assert.match(screenLoad, /scopeKey\?: string;/);
  assert.match(portal, /getVersion\?: \(\) => number/);
  assert.match(recentScreen, /getRecentViewedMutationVersion\(space\)/);

  for (const file of modalFiles) {
    const src = readProjectFile(file);
    assert.match(src, /useOnRouteResume\([\s\S]{0,180}getAssetMutationVersion\(space\)/, `${file} must gate resume reconcile on getAssetMutationVersion(space)`);
  }
});

test('usePagedScreenLoad skips redundant page-0 reloads and loading flicker on fresh cache hits', () => {
  const pagedHook = readProjectFile('src/hooks/usePagedScreenLoad.ts');
  const mediaHook = readProjectFile('src/hooks/useMediaCursorCollection.ts');

  assert.match(pagedHook, /const isExplicitReload = reloadKey !== lastReloadKeyRef\.current;/);
  assert.match(pagedHook, /if \(!isExplicitReload && isVersionFresh\)/);
  assert.match(mediaHook, /else if \(event\.type === 'restored'\)/);
  assert.match(mediaHook, /cacheVersion: getAssetMutationVersion\(space\)/);
});

test('security and review hardening: WebView restrictions, personal reset cleanup, in-place restore, and dead ref cleanup', () => {
  const viewer = readProjectFile('src/screens/ImageViewerScreen.tsx');
  const docViewer = readProjectFile('src/components/reader/UniversalDocumentViewer.tsx');
  const personalSvc = readProjectFile('src/services/personalSystemService.ts');
  const ipDetail = readProjectFile('src/screens/IpDetailScreen.tsx');
  const recent = readProjectFile('src/screens/RecentViewedScreen.tsx');

  // M2: dead ref removed
  assert.doesNotMatch(viewer, /hasDeletedInSessionRef/);

  // S1: UniversalDocumentViewer WebView locked down & hook declared before early returns
  assert.match(docViewer, /allowFileAccess=\{false\}/);
  assert.match(docViewer, /allowFileAccessFromFileURLs=\{false\}/);
  assert.match(docViewer, /allowUniversalAccessFromFileURLs=\{false\}/);
  assert.match(docViewer, /mixedContentMode="never"/);
  assert.match(docViewer, /javaScriptCanOpenWindowsAutomatically=\{false\}/);
  assert.match(docViewer, /setSupportMultipleWindows=\{false\}/);
  assert.match(docViewer, /originWhitelist=\{\['about:blank', 'data:\*'\]\}/);
  assert.ok(
    docViewer.indexOf('const handleShouldStartLoadWithRequest') < docViewer.indexOf('if (loading) {'),
    'handleShouldStartLoadWithRequest hook must be declared before early returns',
  );

  // S2: resetPersonalSystemData clears paged/screen/reader/image caches with shared predicate
  assert.match(personalSvc, /export function isPersonalScopedCacheKey/);
  assert.match(personalSvc, /clearPersonalMediaReaderSessions\(\)/);
  assert.match(personalSvc, /clearPagedScreenCache\(isPersonalScopedCacheKey\)/);
  assert.match(personalSvc, /clearScreenLoadCache\(isPersonalScopedCacheKey\)/);
  assert.match(personalSvc, /clearPersonalImageCache\(\)/);

  // M1: IpDetailScreen & RecentViewedScreen restore deleted items in-place on undo
  assert.match(ipDetail, /deletedRecentSnapshotsRef/);
  assert.match(ipDetail, /event\.type === 'restored'/);
  assert.match(recent, /deletedSnapshotsRef/);
  assert.match(recent, /event\.type === 'restored'/);
});
