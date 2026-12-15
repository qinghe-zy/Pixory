const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

const {
  VIEWER_PIP_LOUPE_SIZE,
  resolveViewerLoupeMagnification,
  resolveViewerImageNormalizedPoint,
  resolveViewerLoupeInnerTransform,
  resolvePipLoupeLeft,
  resolvePipLoupeTop,
  resolvePipLoupeDockSide,
} = loadTsModule('src/utils/viewerLoupeMath.ts');

const {
  applyLockedRelativeTransform,
  applyUnlockedBTransform,
  canCullLightboxSlot,
  resolveNextChallengerId,
  resolveLightboxAfterCull,
} = loadTsModule('src/utils/lightboxTransformMath.ts');

test('viewerLoupeMath caps magnification in [2.5x, 5.0x] and rejects black letterbox bars', () => {
  assert.equal(resolveViewerLoupeMagnification(1), 2.5);
  assert.equal(resolveViewerLoupeMagnification(2), 3.0);
  assert.equal(resolveViewerLoupeMagnification(3.5), 5.0);
  assert.equal(resolveViewerLoupeMagnification(4.0), 5.0);

  // Landscape 400x200 image centered inside 400x800 viewport => top letterbox is [0..300)
  const topLetterbox = resolveViewerImageNormalizedPoint({
    fingerX: 200,
    fingerY: 120,
    viewportW: 400,
    viewportH: 800,
    baseW: 400,
    baseH: 200,
    translateX: 0,
    translateY: 0,
    scale: 1,
    mirrorX: false,
  });
  assert.equal(topLetterbox.isInsideImage, false);
  assert.equal(topLetterbox.v, 0);

  // Dragging outside right edge clamps u to 1
  const rightOutside = resolveViewerImageNormalizedPoint({
    fingerX: 450,
    fingerY: 400,
    viewportW: 400,
    viewportH: 800,
    baseW: 300,
    baseH: 200,
    translateX: 0,
    translateY: 0,
    scale: 1,
    mirrorX: false,
  });
  assert.equal(rightOutside.isInsideImage, false);
  assert.equal(rightOutside.u, 1);
});

test('viewerLoupeMath mirrorX=true + non-zero translateX/Y inverts accurately and centers loupe crosshair', () => {
  const viewportW = 400;
  const viewportH = 800;
  const baseW = 300;
  const baseH = 400;
  const translateX = 48;
  const translateY = -36;
  const scale = 2.0;
  const mirrorX = true;

  // Choose ground-truth normalized image point (uTrue, vTrue) = (0.25, 0.70)
  const uTrue = 0.25;
  const vTrue = 0.7;
  const localX = (uTrue - 0.5) * baseW; // -75
  const localY = (vTrue - 0.5) * baseH; // +80

  // Forward RN transform [translateX, translateY, scaleX: -scale, scaleY: scale]
  const screenX = viewportW / 2 + (-scale * localX + translateX);
  const screenY = viewportH / 2 + (scale * localY + translateY);

  const sampled = resolveViewerImageNormalizedPoint({
    fingerX: screenX,
    fingerY: screenY,
    viewportW,
    viewportH,
    baseW,
    baseH,
    translateX,
    translateY,
    scale,
    mirrorX,
  });
  assert.equal(sampled.isInsideImage, true);
  assert.ok(Math.abs(sampled.u - uTrue) < 1e-9);
  assert.ok(Math.abs(sampled.v - vTrue) < 1e-9);

  // Verify inner loupe transform maps (uTrue, vTrue) to exact lens center (0, 0)
  const inner = resolveViewerLoupeInnerTransform(
    sampled.u,
    sampled.v,
    baseW,
    baseH,
    scale,
    mirrorX,
  );
  assert.equal(inner.scaleX, -inner.effectiveScale);
  assert.equal(inner.scaleY, inner.effectiveScale);
  // Under RN [translate, scale]: renderedX = scaleX * localX + innerTranslateX
  const renderedCrosshairX = inner.scaleX * localX + inner.innerTranslateX;
  const renderedCrosshairY = inner.scaleY * localY + inner.innerTranslateY;
  assert.ok(Math.abs(renderedCrosshairX) < 1e-9);
  assert.ok(Math.abs(renderedCrosshairY) < 1e-9);

  // Rendered crosshair verification complete above under mirrorX + non-zero translateX/Y
});

test('Corner PiP dock math enforces top-corner pinning, initial collision avoidance, and 24dp hysteresis', () => {
  const vw = 400;
  const topInset = 44;
  const size = VIEWER_PIP_LOUPE_SIZE; // 164
  const top = resolvePipLoupeTop(topInset); // 44 + 14 = 58
  assert.equal(size, 164);
  assert.equal(top, 58);
  assert.equal(resolvePipLoupeLeft('left', vw, size), 16);
  assert.equal(resolvePipLoupeLeft('right', vw, size), 400 - 16 - 164);

  // Initial touch outside left buffer -> defaults cleanly to left
  assert.equal(resolvePipLoupeDockSide(240, 420, null, vw, topInset, size), 'left');

  // Initial touch inside left buffer (leftEdge + 164 + 24 = 204, top + 164 + 24 = 246) -> spawns directly right
  assert.equal(resolvePipLoupeDockSide(160, 180, null, vw, topInset, size), 'right');
  // Initial touch below top zone stays left even with small fingerX (supports bottom-left inspection)
  assert.equal(resolvePipLoupeDockSide(60, 700, null, vw, topInset, size), 'left');

  // Hysteresis while docked on left: dragging outside left buffer or below top buffer stays left
  assert.equal(resolvePipLoupeDockSide(215, 180, 'left', vw, topInset, size), 'left');
  assert.equal(resolvePipLoupeDockSide(100, 280, 'left', vw, topInset, size), 'left');
  // Entering left box + 24dp buffer on left half switches smoothly to right (anti-ping-pong)
  assert.equal(resolvePipLoupeDockSide(195, 246, 'left', vw, topInset, size), 'right');

  // Hysteresis while docked on right: sliding back outside right buffer stays right (zero midline ping-pong)
  assert.equal(resolvePipLoupeDockSide(185, 180, 'right', vw, topInset, size), 'right');
  assert.equal(resolvePipLoupeDockSide(140, 150, 'right', vw, topInset, size), 'right');
  // Entering right box + 24dp buffer on right half switches cleanly back to left
  assert.equal(resolvePipLoupeDockSide(205, 246, 'right', vw, topInset, size), 'left');
  // Below top buffer near right edge stays right (never covers bottom thumb zone or swaps needlessly)
  assert.equal(resolvePipLoupeDockSide(350, 500, 'right', vw, topInset, size), 'right');
});

test('lightboxTransformMath shared kEff preserves exact alignment even when slamming zoom limits', () => {
  // Suppose eye on A is at local qA=(10, -20) with sA0=1, tA0=(0, 0) -> screen P=(10, -20).
  // Eye on cropped B is at local qB=(-12, 16) with sB0=2.5.
  // User aligned B so sB0*qB + tB0 == P => tB0 = (10 - 2.5*(-12), -20 - 2.5*16) = (40, -60).
  const a0 = { scale: 1.0, tx: 0, ty: 0 };
  const b0 = { scale: 2.5, tx: 40, ty: -60 };
  const qA = { x: 10, y: -20 };
  const qB = { x: -12, y: 16 };

  // Test slamming UPPER bound: scaleFactor=6 would push B to 15 (> 10), so kEff must clamp to 10/2.5 = 4
  const overMax = applyLockedRelativeTransform(a0, b0, {
    focalX: 25,
    focalY: -15,
    scaleFactor: 6,
    dx: 18,
    dy: -12,
  });
  assert.equal(overMax.kEff, 4);
  assert.equal(overMax.a.scale, 4);
  assert.equal(overMax.b.scale, 10);

  const pA_max = { x: overMax.a.scale * qA.x + overMax.a.tx, y: overMax.a.scale * qA.y + overMax.a.ty };
  const pB_max = { x: overMax.b.scale * qB.x + overMax.b.tx, y: overMax.b.scale * qB.y + overMax.b.ty };
  assert.ok(Math.abs(pA_max.x - pB_max.x) < 1e-9);
  assert.ok(Math.abs(pA_max.y - pB_max.y) < 1e-9);

  // Test slamming LOWER bound: scaleFactor=0.1 would push A to 0.1 (< 1), so kEff clamps to 1
  const underMin = applyLockedRelativeTransform(a0, b0, {
    focalX: -30,
    focalY: 40,
    scaleFactor: 0.1,
    dx: -20,
    dy: 14,
  });
  assert.equal(underMin.kEff, 1);
  const pA_min = { x: underMin.a.scale * qA.x + underMin.a.tx, y: underMin.a.scale * qA.y + underMin.a.ty };
  const pB_min = { x: underMin.b.scale * qB.x + underMin.b.tx, y: underMin.b.scale * qB.y + underMin.b.ty };
  assert.ok(Math.abs(pA_min.x - pB_min.x) < 1e-9);
  assert.ok(Math.abs(pA_min.y - pB_min.y) < 1e-9);

  // Unlocked B transform clamps strictly to [0.5, 10]
  const unlockedLow = applyUnlockedBTransform({ scale: 1, tx: 0, ty: 0 }, {
    focalX: 0,
    focalY: 0,
    scaleFactor: 0.2,
    dx: 15,
    dy: -5,
  });
  assert.equal(unlockedLow.scale, 0.5);
  assert.equal(unlockedLow.tx, 15);
  assert.equal(unlockedLow.ty, -5);
});

test('lightbox King-of-the-Hill cull queue protects pinned champion and resolves final winner cleanly', () => {
  assert.equal(canCullLightboxSlot(101, 101), false);
  assert.equal(canCullLightboxSlot(102, 101), true);
  assert.equal(canCullLightboxSlot(101, null), true);

  // Step challengers skipping slot A (101)
  assert.equal(resolveNextChallengerId([101, 102, 103, 104], 102, 101, 1), 103);
  assert.equal(resolveNextChallengerId([101, 102, 103, 104], 102, 101, -1), 104);

  // Cull B (102) from 3-item pool => C (103) auto-slides into B
  const afterFirstCull = resolveLightboxAfterCull([101, 102, 103], 102, 101, 102, 'B');
  assert.deepEqual(afterFirstCull.remainingIds, [101, 103]);
  assert.equal(afterFirstCull.nextSlotAId, 101);
  assert.equal(afterFirstCull.nextSlotBId, 103);
  assert.equal(afterFirstCull.finalWinnerId, null);

  // Cull B (103) from 2-item pool => 101 becomes final winner
  const afterSecondCull = resolveLightboxAfterCull([101, 103], 103, 101, 103, 'B');
  assert.deepEqual(afterSecondCull.remainingIds, [101]);
  assert.equal(afterSecondCull.nextSlotAId, 101);
  assert.equal(afterSecondCull.nextSlotBId, null);
  assert.equal(afterSecondCull.finalWinnerId, 101);
});

test('return stack, gesture fail guard, stack rollback FK order, and 60fps smoked drawer contracts hold', () => {
  const portalSrc = readProjectFile('src/components/RootOverlayPortal.tsx');
  const portalCodeOnly = portalSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.match(portalSrc, /export function RouteFocusProvider/);
  assert.match(portalSrc, /export function useOnRouteResume/);
  assert.doesNotMatch(portalCodeOnly, /display:\s*['"]none['"]/);
  assert.match(portalSrc, /importantForAccessibility=\{entry\.suspended \? 'no-hide-descendants' : 'auto'\}/);
  assert.match(portalSrc, /opacity:\s*0/);

  const appSrc = readProjectFile('App.tsx');
  assert.match(appSrc, /<RouteFocusProvider focused=\{currentRoute\.name === 'root'\} overlayScope="root">/);
  assert.match(appSrc, /<RouteFocusProvider focused=\{isTop\} overlayScope=\{routeWrapperKey\}>/);
  assert.match(appSrc, /<RootOverlayHost scope="root"/);
  assert.match(appSrc, /<RootOverlayHost scope=\{routeWrapperKey\}/);

  const dismissSrc = readProjectFile('src/components/viewer/ViewerDismissGestureLayer.tsx');
  assert.match(dismissSrc, /if \(isLoupeActiveShared\?\.value\)[\s\S]{0,120}state\.fail\(\)/);

  const flipbookSrc = readProjectFile('src/components/gallery/AssetStackFlipbookModal.tsx');
  assert.match(flipbookSrc, /if \(!isRouteFocused && isPlaying\)/);
  assert.match(flipbookSrc, /useOnRouteResume/);

  const viewerSrc = readProjectFile('src/screens/ImageViewerScreen.tsx');
  assert.match(viewerSrc, /orderedIds\.length >= 2/);
  assert.match(viewerSrc, /onOpenMoreActions=/);
  assert.match(viewerSrc, /tone="dark"/);

  const stackRepoSrc = readProjectFile('src/database/repositories/assetStackRepository.ts');
  const restoreBody = stackRepoSrc.slice(stackRepoSrc.indexOf('async restoreMergeRollbackSnapshot'));
  const insertIdx = restoreBody.indexOf('INSERT OR REPLACE INTO asset_stacks');
  const updateIdx = restoreBody.indexOf('UPDATE image_assets');
  const deleteIdx = restoreBody.indexOf('DELETE FROM asset_stacks WHERE id = ?');
  assert.ok(insertIdx > 0 && updateIdx > insertIdx && deleteIdx > updateIdx, 'FK rollback order must be INSERT stacks -> UPDATE assets -> DELETE createdStackId');

  const actionSheetSrc = readProjectFile('src/components/AppActionSheet.tsx');
  assert.doesNotMatch(actionSheetSrc, /black\.png/);
  assert.match(actionSheetSrc, /overlayOrder = 65/);

  const drawerSrc = readProjectFile('src/components/IpDetailDrawer.tsx');
  assert.match(drawerSrc, /Platform\.OS === 'ios'/);
  assert.match(drawerSrc, /rgba\(16, 18, 24, 0\.94\)/);
  assert.match(drawerSrc, /SMOKED_PROGRESS_FALLBACK_HEX = '#E8E8E4'/);
  assert.doesNotMatch(drawerSrc, /dimezisBlurView/);

  // Code-review regression guards: Lightbox session survival across parent re-renders + loupe unmount reset
  const lightboxSrc = readProjectFile('src/components/viewer/LightboxCompareModal.tsx');
  assert.match(lightboxSrc, /wasVisibleRef\.current/);
  assert.match(lightboxSrc, /isPinchingLightbox/);

  const batchSrc = readProjectFile('src/components/BatchImageOrganizePanel.tsx');
  assert.match(batchSrc, /compareSession/);
  assert.match(batchSrc, /dockScrollRightFade/);
  assert.match(batchSrc, /flexShrink:\s*0/);

  const canvasSrc = readProjectFile('src/components/viewer/ZoomableImageCanvas.tsx');
  assert.match(canvasSrc, /return \(\) => \{\s*if \(isLoupeActiveShared\) \{\s*isLoupeActiveShared\.value = false;/);
  assert.match(canvasSrc, /if \(!loupeActiveLocal\.value\) \{\s*return;\s*\}/);
  assert.match(canvasSrc, /if \(reducedMotion\) \{\s*loupeOpacity\.value = 0;\s*runOnJS\(deactivateLoupeJS\)\(\);/);

  const pipLoupeSrc = readProjectFile('src/components/viewer/ViewerPrecisionLoupe.tsx');
  assert.match(pipLoupeSrc, /VIEWER_PIP_LOUPE_SIZE/);
  assert.match(pipLoupeSrc, /borderRadius:\s*2/);
  assert.match(pipLoupeSrc, /rgba\(0, 0, 0, 0\.38\)/);
  assert.match(pipLoupeSrc, /innerDarkRim/);
  assert.match(pipLoupeSrc, /outerSilverRim/);
  const innerRimMatch = pipLoupeSrc.match(/innerDarkRim:\s*\{[\s\S]*?\}/);
  assert.ok(
    innerRimMatch &&
      /top:\s*1/.test(innerRimMatch[0]) &&
      /left:\s*1/.test(innerRimMatch[0]) &&
      /right:\s*1/.test(innerRimMatch[0]) &&
      /bottom:\s*1/.test(innerRimMatch[0]) &&
      /borderRadius:\s*1/.test(innerRimMatch[0]),
    'innerDarkRim must be inset 1px inside outerSilverRim with borderRadius: 1 to avoid muddy alpha overlap',
  );
  const pipShellMatch = pipLoupeSrc.match(/pipShell:\s*\{[\s\S]*?\}/);
  assert.ok(pipShellMatch && !/overflow:\s*['"]hidden['"]/.test(pipShellMatch[0]), 'pipShell must omit overflow:hidden for Android elevation');

  // Landscape safe-area cutout clamping in dock geometry + ImageViewerScreen/ZoomableImageCanvas wiring
  assert.equal(resolvePipLoupeLeft('left', 844, VIEWER_PIP_LOUPE_SIZE, 48), 48);
  assert.equal(resolvePipLoupeLeft('right', 844, VIEWER_PIP_LOUPE_SIZE, 48), 844 - 48 - VIEWER_PIP_LOUPE_SIZE);
  assert.equal(
    resolvePipLoupeDockSide(48 + VIEWER_PIP_LOUPE_SIZE + 20, 40, 'left', 844, 0, VIEWER_PIP_LOUPE_SIZE, 24, 48),
    'right',
  );
  assert.match(canvasSrc, /safeLeftInset/);
  assert.match(canvasSrc, /safeRightInset/);
  assert.match(viewerSrc, /safeLeftInset=\{insets\.left\}/);
  assert.match(viewerSrc, /safeRightInset=\{insets\.right\}/);

  const hudSrc = readProjectFile('src/components/viewer/ViewerHudOverlay.tsx');
  assert.match(hudSrc, /loupeActive\s*=/);
  assert.match(hudSrc, /reducedMotion\s*=/);
  assert.match(hudSrc, /Animated\.multiply\(controlsOpacity, loupeFadeOpacity\)/);

  // Gallery return anti-misalignment & anti-flicker contracts
  const collectionSrc = readProjectFile('src/components/VirtualizedAssetCollection.tsx');
  assert.doesNotMatch(collectionSrc, /heroCellWrap/);
  assert.match(collectionSrc, /heroHiddenAssetIdShared\s*\?\s*heroHiddenAssetIdShared\.value\s*:\s*-1/);
  assert.match(collectionSrc, /useStableTopInset/);

  assert.match(dismissSrc, /HERO_ASPECT_DIVERGENCE_THRESHOLD = 1\.5/);
  assert.match(dismissSrc, /heroHiddenAssetIdSV\.value = -1/);

  assert.match(viewerSrc, /isExitingRef/);
  assert.match(viewerSrc, /waitForPortraitDimensions/);
  assert.match(viewerSrc, /getGalleryHeroHiddenSharedValue/);
  assert.match(viewerSrc, /toShellLocalRect/);
  assert.match(viewerSrc, /shellViewRef/);

  const spreadSrc = readProjectFile('src/components/gallery/HomeGallerySpreadView.tsx');
  assert.match(spreadSrc, /useStableTopInset/);
  assert.match(spreadSrc, /removeClippedSubviews=\{false\}/);
  const headersSrc = readProjectFile('src/components/GalleryHeaders.tsx');
  assert.match(headersSrc, /useStableTopInset/);
  const chromeSrc = readProjectFile('src/components/ImmersiveIpGalleryChrome.tsx');
  assert.match(chromeSrc, /useStableTopInset/);
  const scaffoldSrc = readProjectFile('src/components/ScreenScaffold.tsx');
  assert.match(scaffoldSrc, /useStableTopInset/);

  const sharedHeroSrc = readProjectFile('src/components/SharedAssetHeroOverlay.tsx');
  assert.match(sharedHeroSrc, /originOffsetXSV/);
  assert.match(sharedHeroSrc, /originOffsetYSV/);
  assert.match(viewerSrc, /originOffsetX=\{shellMetrics\.originX\}/);
});
