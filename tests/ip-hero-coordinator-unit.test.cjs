const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  IP_HERO_CONTENT_STAGGER_MS,
  IP_HERO_FOCAL_POSITION,
  IP_HERO_SPRING_CONFIG,
  __resetIpHeroCoordinatorForTests,
  cancelIpHeroTransition,
  clearIpHeroTargetsBySpace,
  computeHeroCoverInnerTransform,
  getActiveIpHeroTransition,
  getIpHeroDetailRect,
  getIpHeroPreview,
  isIpHeroTargetReady,
  markIpHeroFlightDissolving,
  measureIpHeroCardRect,
  notifyIpHeroTargetReady,
  registerIpHeroCard,
  registerIpHeroDetailRect,
  registerIpHeroDetailScrollReader,
  registerIpHeroHiddenSharedValue,
  resolveIpHeroTargetRect,
  shouldSkipOffscreenReverseHero,
  subscribeIpHeroTargetReady,
  subscribeIpHeroTransition,
  triggerIpHeroTransition,
  triggerReverseIpHeroTransition,
  updateActiveIpHeroSourceRect,
  updateIpHeroCoverAspect,
  updateIpHeroCoverUri,
} = loadTsModule('src/navigation/ipHeroCoordinator.ts');

const rootDir = path.resolve(__dirname, '..');
const readFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

test('WP5 near-critical damping & focal point specs prevent cartoonish bounce and crop jump', () => {
  assert.ok(IP_HERO_SPRING_CONFIG.damping >= 28 && IP_HERO_SPRING_CONFIG.damping <= 32);
  assert.ok(IP_HERO_SPRING_CONFIG.stiffness >= 280 && IP_HERO_SPRING_CONFIG.stiffness <= 300);
  assert.ok(IP_HERO_CONTENT_STAGGER_MS >= 80 && IP_HERO_CONTENT_STAGGER_MS <= 120);
  assert.equal(IP_HERO_FOCAL_POSITION.left, '50%');

  const target = resolveIpHeroTargetRect(390, 44);
  assert.deepEqual(target, { x: 0, y: 0, width: 390, height: 288 });
});

test('ipHeroCoordinator preserves personal coverBlurRadius, cancels on back, and cleans up personal space', async () => {
  __resetIpHeroCoordinatorForTests();
  const events = [];
  const unsub = subscribeIpHeroTransition((p) => events.push(p));

  const unreg = registerIpHeroCard('personal', 7, async () => ({
    x: 16,
    y: 120,
    width: 358,
    height: 224,
  }));

  const rect = await measureIpHeroCardRect('personal', 7);
  assert.equal(rect.width, 358);

  const flightId = triggerIpHeroTransition({
    direction: 'open',
    ipId: 7,
    space: 'personal',
    coverUri: 'file:///personal/thumb.jpg',
    coverBlurRadius: 18,
    sourceRect: rect,
    sourceRadius: 2,
  });

  assert.ok(flightId != null);
  assert.equal(getActiveIpHeroTransition().coverBlurRadius, 18, 'personal blur radius must be preserved');

  // Stale flight cancellation ignored
  cancelIpHeroTransition(flightId + 99);
  assert.ok(getActiveIpHeroTransition() != null);

  // Personal session cleanup clears targets and active personal flight
  clearIpHeroTargetsBySpace('personal');
  assert.equal(getActiveIpHeroTransition(), null);
  assert.equal(await measureIpHeroCardRect('personal', 7), null);

  unreg();
  unsub();
});

test('WP5 target-ready handoff, zero lower-screen fog veil, and reverse back-to-home close flight', () => {
  __resetIpHeroCoordinatorForTests();
  const readyEvents = [];
  const unsubReady = subscribeIpHeroTargetReady((space, ipId) => readyEvents.push({ space, ipId }));
  notifyIpHeroTargetReady('personal', 42);
  assert.deepEqual(readyEvents, [{ space: 'personal', ipId: 42 }]);
  assert.equal(isIpHeroTargetReady('personal', 42), true);
  unsubReady();

  // Reverse close flight reuses cached Home origin when detail scrollY <= 140, and skips when scrolled far down
  const openId = triggerIpHeroTransition({
    direction: 'open',
    ipId: 9,
    space: 'normal',
    coverUri: 'file:///normal/9.jpg',
    sourceRect: { x: 16, y: 120, width: 358, height: 224 },
    sourceRadius: 2,
  });
  cancelIpHeroTransition(openId);
  const unregScroll = registerIpHeroDetailScrollReader('normal', 9, () => 24);
  const closeId = triggerReverseIpHeroTransition('normal', 9);
  assert.ok(closeId != null);
  assert.equal(getActiveIpHeroTransition().direction, 'close');
  assert.equal(getActiveIpHeroTransition().heroOffsetY, -24);
  cancelIpHeroTransition(closeId);
  unregScroll();

  const unregDeepScroll = registerIpHeroDetailScrollReader('normal', 9, () => 260);
  assert.equal(triggerReverseIpHeroTransition('normal', 9), null, 'reverse flight must skip when scrolled past hero');
  unregDeepScroll();

  const overlay = readFile('src/components/IpHeroTransitionOverlay.tsx');
  assert.equal(overlay.includes('hardwareBackPress'), true);
  assert.equal(overlay.includes('useReducedMotion'), true);
  assert.equal(overlay.includes('blurRadius={payload.coverBlurRadius}'), true);
  assert.equal(overlay.includes('buildImmersiveBackdropTheme'), true, 'overlay must match detail hero scrim and fade gradient');
  assert.equal(overlay.includes('subscribeIpHeroTargetReady'), true, 'overlay must wait for target hero image frame before dissolving');
  assert.equal(overlay.includes('blurredLayerStyle'), true, 'personal blurred cover must cross-dissolve smoothly into sharp detail cover');
  assert.equal(overlay.includes('isCloseDirection'), true, 'overlay must reverse scrim and blur animations when closing');
  assert.equal(overlay.includes('backdropStyle'), false, 'overlay must NEVER veil or fog the lower half of IP Detail screen');

  const detail = readFile('src/screens/IpDetailScreen.tsx');
  assert.equal(detail.includes('notifyIpHeroTargetReady'), true, 'IpDetailScreen must signal when hero cover frame is ready');
  assert.equal(detail.includes('heroBottomStaggerStyle'), true, 'detail hero text/bar must rise smoothly after cover settles');
  assert.equal(detail.includes('heroTopStaggerStyle'), true, 'detail hero top controls must fade in smoothly');
  assert.equal(detail.includes('registerIpHeroDetailScrollReader'), true, 'detail must expose scrollY for seamless reverse close');

  const appSrc = readFile('App.tsx');
  assert.equal(appSrc.includes('triggerReverseIpHeroTransition'), true, 'App.tsx must trigger reverse Hero flight on back to Home');
  assert.equal(overlay.includes('cancelAnimation'), true, 'overlay must cancel prior animations to prevent fadeOutSV race');
  assert.equal(overlay.includes('innerCounterAspectStyle'), true, 'overlay must use pure GPU transform + isotropic counter-scale');
  assert.equal(overlay.includes('rootClose'), true, 'close flight must sit below FloatingRootFooter');
  assert.equal(overlay.includes('useStableTopInset'), true, 'overlay must share useStableTopInset with IpDetailScreen');

  const homeSpread = readFile('src/components/gallery/HomeGallerySpreadView.tsx');
  assert.equal(homeSpread.includes('getViewerShellOrigin'), true, 'Home cards must subtract root window origin');
  assert.equal(homeSpread.includes('registerIpHeroHiddenSharedValue'), true, 'Home card must hide via UI-thread SharedValue (zero FlatList flash)');
  assert.equal(overlay.includes('computeHeroCoverInnerTransform'), true, 'overlay must use exact dual-endpoint cover transform');
  assert.equal(overlay.includes('useAnimatedReaction'), true, 'overlay must continuously cross-dissolve during final flight tail without stopping');
  assert.equal(detail.includes('bodyStackStaggerStyle'), true, 'detail body stack must rise continuously alongside expanding cover');
  assert.equal(detail.includes('getIpHeroPreview'), true, 'detail must seed Frame-0 Hero preview to eliminate skeleton flash');

  // Rapid open -> back preemption still launches close flight (never drops animation)
  const rapidOpenId = triggerIpHeroTransition({
    direction: 'open',
    ipId: 12,
    space: 'normal',
    coverUri: 'file:///normal/12.jpg',
    sourceRect: { x: 16, y: 180, width: 170, height: 212 },
    sourceRadius: 4,
  });
  assert.ok(rapidOpenId != null);
  registerIpHeroDetailRect('normal', 12, { x: 0, y: 0, width: 390, height: 296 });
  assert.equal(getIpHeroDetailRect('normal', 12).height, 296);
  const rapidCloseId = triggerReverseIpHeroTransition('normal', 12);
  assert.ok(rapidCloseId != null, 'rapid back during open settle must still play close flight');
  assert.equal(getActiveIpHeroTransition().direction, 'close');
  assert.equal(getActiveIpHeroTransition().targetRect.height, 296);

  // Live source rect update + dissolving phase + offscreen guard
  updateActiveIpHeroSourceRect(rapidCloseId, { x: 16, y: 204, width: 170, height: 212 });
  assert.equal(getActiveIpHeroTransition().sourceRect.y, 204);
  markIpHeroFlightDissolving(rapidCloseId);
  assert.equal(getActiveIpHeroTransition().phase, 'dissolving');
  assert.equal(shouldSkipOffscreenReverseHero({ x: 16, y: 920, width: 170, height: 212 }, 840, 44), true);
  assert.equal(shouldSkipOffscreenReverseHero({ x: 16, y: 680, width: 170, height: 212 }, 840, 44), false);
  // Cover change inside IP Detail updates reverse flight URI; cover removal skips cleanly
  updateIpHeroCoverUri('normal', 12, 'file:///normal/12-new.jpg');
  const updatedCloseId = triggerReverseIpHeroTransition('normal', 12);
  assert.ok(updatedCloseId != null);
  assert.equal(getActiveIpHeroTransition().coverUri, 'file:///normal/12-new.jpg');
  cancelIpHeroTransition(updatedCloseId);
  updateIpHeroCoverUri('normal', 12, null);
  assert.equal(triggerReverseIpHeroTransition('normal', 12), null, 'deleted cover must skip reverse flight cleanly');
});

test('computeHeroCoverInnerTransform guarantees 0.00px scale & 30% focal match on small 4:5 and large 16:10 cards across all ratios', () => {
  const destW = 390;
  const destH = 288;
  const cards = [
    { name: 'small-4:5', w: 175, h: 219 },
    { name: 'large-16:10', w: 358, h: 224 },
  ];
  const ratios = [2 / 3, 4 / 5, 1, 16 / 10, 16 / 9, 21 / 9];

  for (const card of cards) {
    for (const r of ratios) {
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const curBoxW = card.w + (destW - card.w) * t;
        const curBoxH = card.h + (destH - card.h) * t;
        const scaleX = curBoxW / destW;
        const scaleY = curBoxH / destH;
        const res = computeHeroCoverInnerTransform(card.w, card.h, destW, destH, r, t);

        const screenImgW = res.baseImgW * res.innerScaleX * scaleX;
        const screenImgH = res.baseImgH * res.innerScaleY * scaleY;
        const expectedImgW = Math.max(curBoxW, curBoxH * r);
        const expectedImgH = expectedImgW / r;
        const expectedTop = expectedImgH > curBoxH ? 0.3 * (curBoxH - expectedImgH) : 0;
        const actualTop = (curBoxH - screenImgH) * 0.5 + res.innerTranslateY * scaleY;

        assert.ok(Math.abs(screenImgW - expectedImgW) < 1e-4, `${card.name} r=${r} t=${t} width mismatch`);
        assert.ok(Math.abs(screenImgH - expectedImgH) < 1e-4, `${card.name} r=${r} t=${t} height mismatch`);
        assert.ok(Math.abs(screenImgW / screenImgH - r) < 1e-4, `${card.name} r=${r} t=${t} must be 100% isotropic`);
        assert.ok(screenImgW >= curBoxW - 1e-4 && screenImgH >= curBoxH - 1e-4, `${card.name} r=${r} t=${t} zero gaps`);
        assert.ok(Math.abs(actualTop - expectedTop) < 1e-4, `${card.name} r=${r} t=${t} top:30% focal mismatch`);
      }
    }
  }

  // UI-thread SharedValue card hiding flips synchronously on trigger -> dissolving -> cancel
  __resetIpHeroCoordinatorForTests();
  const hiddenSv = { value: -1 };
  const unregSv = registerIpHeroHiddenSharedValue('normal', hiddenSv);
  const fid = triggerIpHeroTransition({
    direction: 'open',
    ipId: 55,
    space: 'normal',
    coverUri: 'file:///55.jpg',
    coverAspectRatio: 2 / 3,
    sourceRect: { x: 16, y: 200, width: 175, height: 219 },
    sourceRadius: 4,
    previewIp: {
      id: 55,
      name: 'Test IP',
      description: null,
      isFavorite: false,
      imageCount: 8,
      videoCount: 0,
      groupCount: 2,
      coverThumbnailFileUri: 'file:///55.jpg',
    },
  });
  assert.equal(hiddenSv.value, 55, 'card must hide immediately during flying phase');
  assert.equal(getIpHeroPreview('normal', 55).name, 'Test IP');
  updateIpHeroCoverAspect('normal', 55, 0.75);
  markIpHeroFlightDissolving(fid);
  assert.equal(hiddenSv.value, -1, 'card must reveal synchronously on UI thread when dissolving starts');
  cancelIpHeroTransition(fid);
  unregSv();
});
