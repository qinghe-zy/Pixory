const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

function read(path) {
  return fs.readFileSync(path, 'utf8');
}

test('sticker pack download service defines 4 large packs with 30+ stickers each and yellow faces as dominant', () => {
  const serviceSource = read('src/components/emoji/stickerPackDownloadService.ts');
  const marketSource = read('src/components/emoji/StickerMarketModal.tsx');

  assert.ok(serviceSource.includes('PRESET_STICKER_PACKS'), 'Must export PRESET_STICKER_PACKS');
  assert.ok(serviceSource.includes('pack_yellow_faces_pro'), 'Must include yellow faces pro pack');
  assert.ok(serviceSource.includes('pack_pets'), 'Must include pets pack');
  assert.ok(serviceSource.includes('pack_props'), 'Must include props pack');
  assert.ok(serviceSource.includes('pack_gestures'), 'Must include gestures pack');

  // Check that pack sizes are >= 30
  assert.ok(serviceSource.includes('itemCount: 35'), 'Yellow faces pro pack must have 35 items');
  assert.ok(serviceSource.includes('itemCount: 30'), 'Other packs must have 30 items');

  // Verify that NO decorative emoji symbols are used in pack titles or button texts
  assert.ok(!serviceSource.includes('🐱'), 'Must not contain cat emoji symbol');
  assert.ok(!serviceSource.includes('☕'), 'Must not contain coffee emoji symbol');
  assert.ok(!serviceSource.includes('✨'), 'Must not contain sparkles emoji symbol');
  assert.ok(!serviceSource.includes('📥'), 'Must not contain inbox emoji symbol');

  assert.ok(!marketSource.includes('🐱'), 'Modal must not contain cat emoji');
  assert.ok(!marketSource.includes('☕'), 'Modal must not contain coffee emoji');
  assert.ok(!marketSource.includes('✨'), 'Modal must not contain sparkles emoji');
  assert.ok(!marketSource.includes('📥'), 'Modal must not contain inbox emoji');

  // Check clean buttons
  assert.ok(marketSource.includes('全部下载'), 'Must offer bulk download button');
  assert.ok(marketSource.includes('获取更多表情'), 'Must offer clean header title');
});

test('StickerPackDownloadService provides download, remove, and getInstalledPackIds methods', () => {
  const serviceSource = read('src/components/emoji/stickerPackDownloadService.ts');
  const resolverSource = read('src/components/emoji/StickerSemanticResolver.ts');

  assert.ok(serviceSource.includes('downloadPack('), 'Must provide downloadPack method');
  assert.ok(serviceSource.includes('removePack('), 'Must provide removePack method');
  assert.ok(serviceSource.includes('getInstalledPackIds('), 'Must provide getInstalledPackIds method');

  // Verify memory deregistration and domain repository cleanup
  assert.ok(serviceSource.includes('unregisterPackStickers(packId, space)'), 'removePack must deregister pack stickers from AI semantic resolver for target space');
  assert.ok(serviceSource.includes('unregisterRemoteStickerLocalUrisBySource(space, packId)'), 'removePack must unregister local URI cache entries');
  assert.ok(serviceSource.includes('deleteStickerPack(db, packId)'), 'removePack must invoke repository cascade delete');
  assert.ok(serviceSource.includes('bumpPackEpoch(space, packId)'), 'removePack must cancel in-flight pack downloads/backfills');
  assert.ok(serviceSource.includes('runWithThumbnailLock'), 'thumbnail generation must be serialized to avoid OOM');
  assert.ok(resolverSource.includes('unregisterPackStickers'), 'StickerSemanticResolver must export unregisterPackStickers');
  assert.ok(resolverSource.includes('unregisterCustomSticker'), 'StickerSemanticResolver must export unregisterCustomSticker');
});

test('stickerPackDownloadService enforces CDN allowlist, atomic downloads, and incomplete pack repair', () => {
  const localCacheSource = read('src/components/emoji/stickerLocalCache.ts');
  const marketSource = read('src/components/emoji/StickerMarketModal.tsx');
  const serviceSource = read('src/components/emoji/stickerPackDownloadService.ts');

  assert.ok(localCacheSource.includes('isTrustedStickerCdnUri'), 'cacheRemoteStickerLocally must enforce trusted CDN allowlist');
  assert.ok(localCacheSource.includes('downloadFileAtomically'), 'downloads must use atomic tmp+move writes');
  assert.ok(localCacheSource.includes('cancelAsync'), 'timed out downloads must cancel native transfer');
  assert.ok(serviceSource.includes('inFlightPackDownloads'), 'downloadPack must deduplicate concurrent requests');
  assert.ok(serviceSource.includes('getInstalledPackCounts'), 'must report actual installed count for repair');
  assert.ok(marketSource.includes('补全 ('), 'market modal must expose repair CTA for incomplete packs');
});

test('StickerPackDownloadService fixes broken CDN paths, uses accurate sizes, bounded concurrency, and local thumbnails', () => {
  const serviceSource = read('src/components/emoji/stickerPackDownloadService.ts');
  const previewsSource = read('src/components/emoji/builtinStickerPreviews.ts');

  assert.ok(!serviceSource.includes('Melting%20Face.png'), 'Must not reference missing 404 Melting Face path');
  assert.ok(!serviceSource.includes('Animals/See-No-Evil%20Monkey.png'), 'Monkeys must use Smilies/ path');
  assert.ok(!serviceSource.includes('Objects/Hourglass%20Done.png'), 'Hourglass must use Travel and places/ path');
  assert.ok(!serviceSource.includes('Objects/Magic%20Wand.png'), 'Magic Wand must use Activities/ path');
  assert.ok(!serviceSource.includes('Smilies/Eyes.png'), 'Eyes must use Hand gestures/ path');
  assert.ok(!serviceSource.includes('Objects/Hole.png'), 'Hole must use Smilies/ path');
  assert.ok(serviceSource.includes('DOWNLOAD_CONCURRENCY'), 'Must download with bounded concurrency');
  assert.ok(serviceSource.includes('generateStickerThumbnail'), 'Must generate 96px static WebP thumbnail per downloaded sticker');
  assert.ok(serviceSource.includes('buildPackFileUri'), 'Must normalize paths without double slashes');
  assert.ok(serviceSource.includes("estimatedSize: '46.9 MB'"), 'Must display accurate pack size');
  assert.ok(serviceSource.includes('backfillPackThumbnails'), 'Must support backfilling thumbnails for legacy packs');
  assert.ok(previewsSource.includes('anim_laugh'), 'Must bundle local preview for built-in stickers');
  assert.ok(previewsSource.includes('companion_waving'), 'Must bundle local preview for companion stickers');
});

test('stickerUriCache isolates normal and personal spaces and cleans up removed packs', () => {
  const { loadTsModule } = require('./helpers/loadTsModule.cjs');
  const cache = loadTsModule('src/components/emoji/stickerUriCache.ts', {});

  cache.clearStickerUriCache();
  const remoteUrl = 'https://cdn.jsdelivr.net/gh/Tarikul-Islam-Anik/Animated-Fluent-Emojis@master/Emojis/Smilies/Partying%20Face.png';
  const normalLocal = 'file:///data/pixory/sticker_packs/pack_yellow_faces_pro/face_pro_partying.png';
  const personalLocal = 'file:///data/pixory_personal/sticker_packs/pack_yellow_faces_pro/face_pro_partying.png';

  cache.registerRemoteStickerLocalUri('normal', remoteUrl, normalLocal, 'pack_yellow_faces_pro');
  assert.equal(cache.resolveLocalStickerUri(remoteUrl, 'normal'), normalLocal);
  assert.equal(cache.resolveLocalStickerUri(remoteUrl, 'personal'), remoteUrl, 'personal space must never read normal space cache');

  cache.registerRemoteStickerLocalUri('personal', remoteUrl, personalLocal, 'pack_yellow_faces_pro');
  assert.equal(cache.resolveLocalStickerUri(remoteUrl, 'personal'), personalLocal);

  cache.clearStickerUriCache('personal');
  assert.equal(cache.resolveLocalStickerUri(remoteUrl, 'personal'), remoteUrl);
  assert.equal(cache.resolveLocalStickerUri(remoteUrl, 'normal'), normalLocal);

  cache.unregisterRemoteStickerLocalUrisBySource('normal', 'pack_yellow_faces_pro');
  assert.equal(cache.resolveLocalStickerUri(remoteUrl, 'normal'), remoteUrl);

  const builtinRemote = 'https://cdn.jsdelivr.net/gh/Tarikul-Islam-Anik/Animated-Fluent-Emojis@master/Emojis/Smilies/Face%20with%20Tears%20of%20Joy.png';
  const builtinLocal = 'file:///data/pixory/sticker_packs/builtin_cache/anim_laugh.png';
  cache.registerBuiltinStickerLocalUri('normal', 'anim_laugh', builtinLocal);
  assert.equal(cache.resolveLocalStickerUri(builtinRemote, 'normal', 'anim_laugh'), builtinLocal);
  cache.unregisterRemoteStickerLocalUriByLocalUri('normal', builtinLocal);
  assert.equal(cache.resolveLocalStickerUri(builtinRemote, 'normal', 'anim_laugh'), builtinRemote);

  // Trusted CDN allowlist blocks cleartext HTTP and arbitrary domains
  assert.equal(cache.isTrustedStickerCdnUri(builtinRemote), true);
  assert.equal(cache.isTrustedStickerCdnUri('http://cdn.jsdelivr.net/gh/Tarikul-Islam-Anik/Animated-Fluent-Emojis@master/x.png'), false);
  assert.equal(cache.isTrustedStickerCdnUri('https://evil.example.com/sticker.png'), false);

  // Non-ASCII Chinese names must never collide to the same filename stem
  assert.notEqual(
    cache.computeStickerCacheStem('开心', 'https://cdn.jsdelivr.net/gh/Tarikul-Islam-Anik/Animated-Fluent-Emojis@master/a.png'),
    cache.computeStickerCacheStem('大笑', 'https://cdn.jsdelivr.net/gh/Tarikul-Islam-Anik/Animated-Fluent-Emojis@master/b.png')
  );

  // Cold-start URL hash fallback hits even when stickerId is absent
  const urlKey = cache.computeUrlCacheKey(builtinRemote);
  const urlLocal = `file:///data/pixory/sticker_packs/builtin_cache/${urlKey}.png`;
  cache.registerBuiltinStickerLocalUri('normal', urlKey, urlLocal);
  assert.equal(cache.resolveLocalStickerUri(builtinRemote, 'normal', null), urlLocal);
  assert.equal(cache.resolveLocalStickerUri(builtinRemote, 'personal', null), builtinRemote);
});

test('StickerSemanticResolver isolates custom stickers between normal and personal spaces', () => {
  const { loadTsModule } = require('./helpers/loadTsModule.cjs');
  const resolver = loadTsModule('src/components/emoji/StickerSemanticResolver.ts', {});

  resolver.clearCustomStickers();
  resolver.registerCustomStickers(
    [{ id: 'p_only_1', name: '隐私专属', animatedUri: 'file:///personal/p1.png', bucket: 'laugh', weight: 100 }],
    'personal'
  );
  assert.equal(resolver.resolveSticker('隐私专属', { space: 'personal' })?.id, 'p_only_1');
  assert.equal(resolver.resolveSticker('隐私专属', { space: 'normal' }), null);
  assert.equal(resolver.resolveStickerLabel('p_only_1', null, 'personal'), '隐私专属');
  assert.equal(resolver.resolveStickerLabel('p_only_1', null, 'normal'), '贴纸');

  resolver.clearCustomStickers('personal');
  assert.equal(resolver.resolveSticker('隐私专属', { space: 'personal' }), null);
});
