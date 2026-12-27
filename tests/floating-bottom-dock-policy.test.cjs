const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

function hexToHsl(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(m, `expected 6-digit hex color, got ${hex}`);
  const r = parseInt(m[1].slice(0, 2), 16) / 255;
  const g = parseInt(m[1].slice(2, 4), 16) / 255;
  const b = parseInt(m[1].slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { l, s };
}

test('resolveDockRibbonAccentHex clamps chromatic covers into calm editorial ink bands and falls back cleanly', () => {
  const {
    resolveDockRibbonAccentHex,
    DOCK_RIBBON_DEFAULT_LIGHT_HEX,
    DOCK_RIBBON_DEFAULT_DARK_HEX,
  } = loadTsModule('src/services/imagePaletteService.ts', {
    './jsDominantColorFallback': {
      extractImagePaletteDetailedJs: async () => ({ status: 'empty', swatches: [] }),
      extractImagePaletteJs: async () => [],
    },
  });

  // Null, invalid, and near-achromatic colors fall back to pure ink / warm cotton white
  for (const input of [null, undefined, '', 'not-a-hex', '#808080', '#18181B', '#F5F5F5']) {
    assert.equal(resolveDockRibbonAccentHex(input, 'light'), DOCK_RIBBON_DEFAULT_LIGHT_HEX);
    assert.equal(resolveDockRibbonAccentHex(input, 'dark'), DOCK_RIBBON_DEFAULT_DARK_HEX);
  }

  // Chromatic covers clamp cleanly into readable low-saturation light/dark bands
  for (const hex of ['#FF1E00', '#00E676', '#2979FF', '#E91E63', '#D4AF37', '#9C27B0']) {
    const lightInk = resolveDockRibbonAccentHex(hex, 'light');
    const darkInk = resolveDockRibbonAccentHex(hex, 'dark');
    const lightHsl = hexToHsl(lightInk);
    const darkHsl = hexToHsl(darkInk);

    assert.ok(lightHsl.s >= 0.16 && lightHsl.s <= 0.44, `light saturation out of band for ${hex}: ${lightHsl.s}`);
    assert.ok(lightHsl.l >= 0.26 && lightHsl.l <= 0.42, `light lightness out of band for ${hex}: ${lightHsl.l}`);

    assert.ok(darkHsl.s >= 0.14 && darkHsl.s <= 0.40, `dark saturation out of band for ${hex}: ${darkHsl.s}`);
    assert.ok(darkHsl.l >= 0.66 && darkHsl.l <= 0.80, `dark lightness out of band for ${hex}: ${darkHsl.l}`);
  }

  // Yellow-green neon guard keeps lightness strictly dark enough on white glass
  const neonYellowLight = hexToHsl(resolveDockRibbonAccentHex('#EEFF00', 'light'));
  assert.ok(neonYellowLight.l <= 0.36, `yellow-green lightness must stay grounded: ${neonYellowLight.l}`);
});

test('BottomTabBar enforces dual-spring ink ribbon, thumb scrubbing guardrails, constant hairline border, and anti-bleed seam mask', () => {
  const src = readProjectFile('src/components/BottomTabBar.tsx');

  // Legacy inner gray pill completely removed
  assert.doesNotMatch(src, /activePillTrack|activePillLight|activePillDark/);

  // Glass shells preserved: unified warm translucent white glass across all 5 normal tabs + darkroom smoked glass strictly for personal space
  assert.match(src, /LIGHT_SHELL_BG = 'rgba\(255, 253, 250, 0\.88\)'/);
  assert.match(src, /LIGHT_SHELL_BORDER = 'rgba\(15, 23, 42, 0\.08\)'/);
  assert.match(src, /LIGHT_INNER_RIM_BORDER = 'rgba\(255, 255, 255, 0\.55\)'/);
  assert.match(src, /DARK_SHELL_BG = 'rgba\(26, 25, 29, 0\.78\)'/);
  assert.match(src, /SHELL_BORDER_WIDTH = 0\.8/);
  assert.doesNotMatch(src, /borderWidth:\s*interpolate\(/);

  // Dual-spring 0.5s liquid ink ribbon physics, midpoint reversal, corner-safe inner clamping, and 2dp label lift
  assert.match(src, /RIBBON_BASE_WIDTH = 18/);
  assert.match(src, /RIBBON_HEIGHT = 2/);
  assert.match(src, /RIBBON_RADIUS = 1/);
  assert.match(src, /RIBBON_BOTTOM = 4\.5/);
  assert.match(src, /stiffness:\s*320,\s*damping:\s*24,\s*mass:\s*0\.7/);
  assert.match(src, /stiffness:\s*95,\s*damping:\s*16,\s*mass:\s*1\.0/);
  assert.match(src, /\(leadingX\.value \+ trailingX\.value\) \* 0\.5/);
  assert.match(src, /safeMinEdge/);
  assert.match(src, /safeMaxEdge/);
  assert.match(src, /paddingBottom:\s*spacing\[2\]/);
  assert.match(src, /Math\.abs\(prevWidth - innerSlotWidth\) > 2/);

  // Thumb scrubbing guardrails: collapsable={false} host, ±8 horizontal activation, ±12 vertical fail, zero snap-back lock, Android press debounce
  assert.match(src, /collapsable=\{false\}/);
  assert.match(src, /Gesture\.Pan\(\)[\s\S]{0,120}\.activeOffsetX\(\[-8, 8\]\)[\s\S]{0,80}\.failOffsetY\(\[-12, 12\]\)/);
  assert.match(src, /pendingVisualTargetSV/);
  assert.match(src, /pendingCommitTabRef/);
  assert.match(src, /pendingCommitTimerRef/);
  assert.match(src, /registerPendingCommit/);
  assert.match(src, /targetTab === activeTabRef\.current/);
  assert.match(src, /SCRUB_PRESS_SUPPRESS_MS/);
  assert.match(src, /Haptics\.selectionAsync/);

  // Typography & large-font safety + reduced motion + cross-page smooth color interpolation
  assert.match(src, /typography\.createControlLabelStyle\(10\)/);
  assert.match(src, /allowFontScaling=\{false\}/);
  assert.match(src, /useReducedMotion\(\)/);
  assert.match(src, /interpolateColor/);

  // Bottom-seam fade mask is pinned to bottom: 0, covers dock lower half behind dockAnchor, and never precedes/blocks shadow halo
  const maskIdx = src.indexOf('styles.bottomSeamMask');
  const haloIdx = src.indexOf('styles.floatingShadowHalo');
  assert.ok(maskIdx > 0 && haloIdx > maskIdx, 'bottomSeamMask must render strictly behind floatingShadowHalo');
  assert.match(src, /bottomSeamMaskHeight = metrics\.dockBottomPadding \+ Math\.round\(metrics\.barHeight \* 0\.5\)/);
  assert.match(src, /hexToRgba\(fadeMaskColor, 1\)/);
  assert.match(src, /rgba\(12, 16, 24, 0\.14\)/);

  // High-craft polish: 3-step feathered crystal sweep, 3-tier conditional pigment glow (no gray fog, no LinearGradient dynamic colors), volume ribbon, edge hysteresis & Gaussian wave
  assert.match(src, /topCrystalSweepLine/);
  assert.match(src, /topCrystalSweepBand/);
  assert.match(src, /pigmentGlowInner/);
  assert.match(src, /pigmentGlowMid/);
  assert.match(src, /hasChromaticAccentSV\.value = withTiming\(/);
  assert.match(src, /item\.key === 'home' \|\| item\.key === 'organize'/);
  assert.match(src, /hasChromaticAccentSV\.value \* sheenActivitySV\.value/);
  assert.doesNotMatch(src, /<LinearGradient[^>]*colors=\{\[[^\]]*interpolateColor/);
  assert.match(src, /Math\.max\(0\.80, Math\.pow\(stretchRatio, -0\.14\)\)/);
  assert.match(src, /const swellDelayMs = 90 \+ steps \* 48/);
  assert.match(src, /EDGE_HAPTIC_TRIGGER_DP = 12/);
  assert.match(src, /EDGE_HAPTIC_RESET_DP = 6/);
  assert.match(src, /if \(shellOverscrollX\.value !== 0\)/);
  assert.match(src, /shellOverscrollX/);
  assert.match(src, /Math\.exp\(-\(normDist \* normDist\) \* 1\.4\)/);
});

test('InkDockIcons and inkDockPaths implement dual-track Skia+SVG 0.5s full-icon ink draw with L1 sketch underlay and Android guardrails', () => {
  const pathsSrc = readProjectFile('src/components/icons/inkDockPaths.ts');
  const src = readProjectFile('src/components/icons/InkDockIcons.tsx');

  // Single-arc home horizon (no zigzag), closed organize left lid lip, raised L1 underlay opacities
  assert.match(pathsSrc, /home:[\s\S]{0,360}secondaryD:\s*'M6\.75 15\.25Q12 10\.75 17\.25 14\.35'/);
  assert.match(pathsSrc, /organize:[\s\S]{0,360}M5 8\.25H3\.75V6\.25/);
  assert.match(pathsSrc, /INK_DOCK_STROKE_WIDTH = 1\.7/);
  assert.match(pathsSrc, /INK_DOCK_DUOTONE_FILL_OPACITY = 0\.14/);
  assert.match(pathsSrc, /INK_DOCK_SKETCH_LIGHT_OPACITY = 0\.36/);
  assert.match(pathsSrc, /INK_DOCK_SKETCH_DARK_OPACITY = 0\.40/);
  assert.match(pathsSrc, /INK_DOCK_SKETCH_DRAW_DIM_OPACITY = 0\.22/);
  assert.match(pathsSrc, /INK_DOCK_WET_TIP_FRACTION = 0\.16/);
  assert.match(pathsSrc, /INK_DOCK_WET_TIP_STROKE_BONUS = 0\.85/);
  assert.match(pathsSrc, /INK_DOCK_WET_TIP_PEAK_OPACITY = 0\.88/);
  assert.match(pathsSrc, /INK_DOCK_WET_TIP_GAP_PAD = 4/);

  // Dual-track safe Skia probe + exact-perimeter RN-SVG fallback with explicit "L L" dasharray
  assert.match(src, /isSkiaRuntimeAvailable\(\)/);
  assert.match(src, /getSkiaModule\(\)/);
  assert.doesNotMatch(src, /require\(['"]@shopify\/react-native-skia['"]\)/);
  assert.match(src, /origin:\s*\{\s*x:\s*12,\s*y:\s*12\s*\}/);
  assert.match(src, /SkiaCanvas,\s*\{\s*pointerEvents:\s*'none'/);
  assert.match(src, /strokeDasharray=\{\`\$\{pLen\} \$\{pLen\}\`\}/);
  assert.match(src, /pPeriod \+ pTipLen - p \* pLen/);
  assert.match(src, /primaryTipStartDV/);
  assert.match(src, /function computeWetTipOpacity/);
  assert.match(src, /EASE_STAR_BLOOM/);
  assert.match(src, /ZERO_DOT_EPSILON = 0\.005/);

  // Timing choreography, 30ms buffer, 70ms ai stagger, cancelAnimation rapid-tap guard, reduced motion
  assert.match(src, /DRAW_START_BUFFER_MS = 30/);
  assert.match(src, /PRIMARY_DRAW_DURATION_MS = 340/);
  assert.match(src, /AI_LINE2_STAGGER_MS = 70/);
  assert.match(src, /ACTIVE_LIFT_Y = -1\.5/);
  assert.match(src, /cancelAnimation\(primaryDraw\)/);
  assert.doesNotMatch(src, /hoverShift/, 'InkDockIcon must not duplicate DockTabSlot scrub hover lift');
  assert.doesNotMatch(src, /primaryDraw\.value = withTiming\(0/, 'Deactivating icon must snap stroke cleanly back to L1 underlay');
  assert.match(src, /useReducedMotion\(\)/);
  assert.match(src, /Math\.PI \/ 2/);

  // No color strings animated inside useAnimatedProps (Android Fabric SVG safety)
  assert.doesNotMatch(src, /useAnimatedProps\(\(\) => \(\{[\s\S]{0,120}(?:stroke|fill):\s*interpolateColor/);
});

test('useDockDominantHex and App.tsx keep metadata-only borrowing, privacy-only dark dock, startTransition, and root overlay hierarchy intact', () => {
  const hookSrc = readProjectFile('src/hooks/useDockDominantHex.ts');
  assert.match(hookSrc, /export function useDockDominantHex/);
  assert.match(hookSrc, /if \(!enabled \|\| resolved\.space !== space\)\s*\{\s*return null;\s*\}/);
  assert.match(hookSrc, /if \(space === 'personal'\)/);
  assert.doesNotMatch(hookSrc, /getImagePaletteDetailed|buildImmersiveBackdropTheme/);

  const appSrc = readProjectFile('App.tsx');
  assert.match(appSrc, /useDockDominantHex/);
  assert.match(appSrc, /startTransition\(\(\) => \{\s*setRouteStack\(\[\{ name: 'root', tab \}\]\);/);
  assert.match(
    appSrc,
    /const bottomBarVisualMode = space === 'personal' \? 'dark' : 'light';/,
  );

  // FloatingRootFooter stays strictly below RootOverlayHost scope="root" (zIndex: 9) and routeStack (zIndex: 10 + index)
  assert.match(appSrc, /<RootOverlayHost scope="root" style=\{\{ zIndex: 9 \}\} \/>/);
  assert.match(appSrc, /zIndex:\s*10 \+ index/);
  const footerFnStart = appSrc.indexOf('function FloatingRootFooter(');
  const footerFnEnd = appSrc.indexOf('function AppUpdateAppliedNotice(', footerFnStart);
  const footerBlock = appSrc.slice(footerFnStart, footerFnEnd);
  assert.doesNotMatch(footerBlock, /zIndex:\s*(?:9|[1-9]\d+)/, 'FloatingRootFooter must never elevate above RootOverlayHost/routeStack');
});
