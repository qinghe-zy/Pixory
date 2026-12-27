const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const rootDir = path.resolve(__dirname, '..');

function readProjectFile(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), 'utf8');
}

function loadPagedScreenLoadHelpers() {
  const filename = path.join(rootDir, 'src/hooks/usePagedScreenLoad.ts');
  const transpiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: filename,
  }).outputText;

  const mod = { exports: {} };
  const customRequire = (specifier) => {
    if (specifier === 'react-native') {
      return { InteractionManager: { runAfterInteractions: (fn) => { fn(); return { cancel: () => {} }; } } };
    }
    if (specifier === 'react') {
      return { useCallback: (fn) => fn, useEffect: () => {}, useRef: (v) => ({ current: v }), useState: (v) => [v, () => {}] };
    }
    if (specifier === './pagedRequestGate') {
      return { createPagedRequestGate: () => ({ syncRequestKey: () => {}, beginRequest: () => ({}), isCurrent: () => true, invalidate: () => {} }) };
    }
    if (specifier === '../services/personalSessionCleanup') {
      return { registerPersonalSessionCleanup: () => () => {} };
    }
    if (specifier === '../utils/perfMetrics') {
      return { perfRecordBackNavQuery: () => {}, perfRecordBackNavSkeleton: () => {} };
    }
    return require(specifier);
  };

  new Function('exports', 'module', 'require', transpiled)(mod.exports, mod, customRequire);
  return mod.exports;
}

test('computeRemainingSkeletonMs pads fast cold loads without delaying slow loads', () => {
  const { computeRemainingSkeletonMs } = loadPagedScreenLoadHelpers();

  assert.equal(computeRemainingSkeletonMs(1000, 1080, 260), 180);
  assert.equal(computeRemainingSkeletonMs(1000, 1260, 260), 0);
  assert.equal(computeRemainingSkeletonMs(1000, 1500, 260), 0);
  assert.equal(computeRemainingSkeletonMs(1000, 1050, 0), 0);
  assert.equal(computeRemainingSkeletonMs(1000, 1050, undefined), 0);
  assert.equal(computeRemainingSkeletonMs(1000, 950, 260), 260);
});

test('App keeps Personal tabs on-demand and staggers background runtime tasks after unlock', () => {
  const app = readProjectFile('App.tsx');

  assert.match(app, /if \(activeSpace === 'personal'\) \{\s*return;\s*\}[\s\S]{0,220}buildRootTabWarmupOrder\(/);
  assert.match(app, /const preloadDelayMs = activeSpace === 'personal' \? 5000 : 1600;/);

  const unlock = /async function unlockPersonalSpace[\s\S]*?async function setupPersonalSpace/.exec(app)?.[0] ?? '';
  assert.ok(unlock.length > 0, 'unlockPersonalSpace block must exist');
  assert.match(unlock, /setTimeout\(\(\) => \{[\s\S]*?resumeColorExtraction\('personal'\)[\s\S]*?\}, 4500\);/);
});

test('usePagedScreenLoad and useMediaCursorCollection support cold-load defer, skeleton show delay, and timer cleanup', () => {
  const pagedHook = readProjectFile('src/hooks/usePagedScreenLoad.ts');
  const mediaHook = readProjectFile('src/hooks/useMediaCursorCollection.ts');

  assert.match(pagedHook, /deferDelayMs\?: number;/);
  assert.match(pagedHook, /minSkeletonDurationMs\?: number;/);
  assert.match(pagedHook, /skeletonShowDelayMs\?: number;/);
  assert.match(pagedHook, /showSkeleton:/);
  assert.match(pagedHook, /clearTimeout\(deferTimer\)/);
  assert.match(pagedHook, /clearTimeout\(skeletonTimer\)/);
  assert.match(pagedHook, /clearTimeout\(skeletonRevealTimer\)/);

  assert.match(mediaHook, /deferDelayMs\?: number;/);
  assert.match(mediaHook, /minSkeletonDurationMs\?: number;/);
  assert.match(mediaHook, /skeletonShowDelayMs\?: number;/);
  assert.match(mediaHook, /deferDelayMs,/);
  assert.match(mediaHook, /minSkeletonDurationMs,/);
  assert.match(mediaHook, /skeletonShowDelayMs,/);
});

test('IPCard, GlobalGroupsScreen, and ThumbnailTile pass bounded decodeTargetSize to SecureImage without relaxing Personal cachePolicy', () => {
  const secureImage = readProjectFile('src/components/SecureImage.tsx');
  const ipCard = readProjectFile('src/components/IPCard.tsx');
  const globalGroups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  const tile = readProjectFile('src/components/ThumbnailTile.tsx');

  assert.match(secureImage, /cachePolicy=\{space === 'personal' \? 'memory' : 'memory-disk'\}/);
  assert.match(ipCard, /resolveIpCardDecodeTargetSize/);
  assert.match(ipCard, /decodeTargetSize=\{coverDecodeTargetSize\}/);
  assert.match(globalGroups, /GROUP_COVER_DECODE_PERSONAL_BLUR/);
  assert.match(globalGroups, /decodeTargetSize=\{blurRadius !== undefined \? GROUP_COVER_DECODE_PERSONAL_BLUR : GROUP_COVER_DECODE_NORMAL\}/);
  assert.match(tile, /decodeFormat="rgb"/);
  assert.match(tile, /decodeTargetSize=\{tileDecodeTargetSize\}/);
});

test('HomeLibraryScreen gates loading on activation, defers secondary SQL, and uses fast Personal defer + delayed skeleton', () => {
  const home = readProjectFile('src/screens/HomeLibraryScreen.tsx');

  assert.match(home, /const PERSONAL_IP_LIBRARY_PAGE_SIZE = 6;/);
  assert.match(home, /const \[hasActivated, setHasActivated\] = useState\(isActive\);/);
  assert.match(home, /const \[hasCompletedInitialLoad, setHasCompletedInitialLoad\] = useState\(false\);/);
  assert.match(home, /deferDelayMs:\s*space === 'personal' \? 60 : 0/);
  assert.match(home, /minSkeletonDurationMs:\s*0/);
  assert.match(home, /skeletonShowDelayMs:\s*space === 'personal' \? 120 : 0/);
  assert.match(home, /enabled:\s*hasActivated/);
  assert.match(home, /if \(!hasCompletedInitialLoad\)/);
  assert.match(home, /readyToFetch=\{hasCompletedInitialLoad\}/);
  assert.match(home, /removeClippedSubviews=\{Platform\.OS === 'android'\}/);
  assert.match(home, /useState\(space === 'normal'\)/);
});

test('Organize screens tighten Personal pagination, defer secondary rails, and lazy-load cross-IP filter details', () => {
  const groups = readProjectFile('src/screens/GlobalGroupsScreen.tsx');
  const tags = readProjectFile('src/screens/TagsOverviewScreen.tsx');
  const workspace = readProjectFile('src/screens/GlobalAssetWorkspaceScreen.tsx');
  const filterScope = readProjectFile('src/hooks/taxonomy/useCrossIpFilterScope.ts');

  assert.match(groups, /const PERSONAL_GROUP_PAGE_SIZE = 10;/);
  assert.match(groups, /const \[hasLoadedInitialGroups, setHasLoadedInitialGroups\] = useState\(false\);/);
  assert.match(groups, /enabled:\s*hasLoadedInitialGroups/);
  assert.match(groups, /isCompactHeaderRevealed \? \(/);
  assert.match(groups, /initialNumToRender=\{space === 'personal' \? 6 : 10\}/);
  assert.match(groups, /windowSize=\{space === 'personal' \? 4 : 7\}/);

  assert.match(tags, /const PERSONAL_TAG_PAGE_SIZE = 30;/);
  assert.match(tags, /enabled:\s*hasActivated/);
  assert.match(tags, /deferDelayMs:\s*space === 'personal' \? 60 : 0/);
  assert.match(tags, /skeletonShowDelayMs:\s*space === 'personal' \? 120 : 0/);

  assert.match(filterScope, /includeDetails\?: boolean;/);
  assert.match(filterScope, /if \(!includeDetails\)/);
  assert.match(filterScope, /loadedDetailsRevisionKeyRef/);
  assert.match(filterScope, /detailsReady/);

  assert.match(workspace, /includeDetails:\s*isFilterDrawerOpen \|\| hasDetailTaxonomyFilters/);
  assert.match(workspace, /pageSize:\s*space === 'personal' \? 24 : 48/);
  assert.match(workspace, /space === 'personal' \? \{ delayMs: 4500 \} : undefined/);
});

test('Personal unlock fast path uses schema fingerprint sentinel, parallel directory checks, and MeScreen single-pass SQL', () => {
  const db = readProjectFile('src/database/db.ts');
  const personalSvc = readProjectFile('src/services/personalSystemService.ts');
  const fileStorage = readProjectFile('src/services/fileStorageService.ts');
  const meScreen = readProjectFile('src/screens/MeScreen.tsx');
  const imageRepo = readProjectFile('src/database/repositories/imageRepository.ts');
  const backupSvc = readProjectFile('src/services/backupService.ts');

  assert.match(db, /export const SCHEMA_VERIFIED_FINGERPRINT = `\$\{DATABASE_VERSION\}:/);
  assert.match(db, /SCHEMA_VERIFIED_VERSION_SETTING_KEY/);
  assert.match(db, /export async function clearSchemaVerifiedSentinel/);
  assert.match(backupSvc, /clearSchemaVerifiedSentinel/);
  assert.match(personalSvc, /if \(credential\.failedAttempts > 0 \|\| credential\.lockedUntil !== null\)/);
  assert.match(fileStorage, /ensuredDirectorySpaces/);
  assert.match(fileStorage, /Promise\.all\(/);
  assert.match(imageRepo, /async getMeScreenAssetSummary\(db: SQLiteDatabase\)/);
  assert.match(meScreen, /imageRepository\.getMeScreenAssetSummary\(db\)/);
});
