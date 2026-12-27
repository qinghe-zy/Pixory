const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

const physics = loadTsModule('src/components/tabBar/tabBarPhysics.ts', {});
const shared = loadTsModule('src/components/tabBar/tabBarShared.ts', {});

test('computeSpanMomentum scales nonlinearly within 2.2x-2.6x for span=4 vs span=1', () => {
  const m1 = physics.computeSpanMomentum(1);
  const m2 = physics.computeSpanMomentum(2);
  const m3 = physics.computeSpanMomentum(3);
  const m4 = physics.computeSpanMomentum(4);
  assert.equal(m1, 1);
  assert.ok(m2 > m1 && m3 > m2 && m4 > m3, 'momentum must be strictly monotonic');
  assert.ok(m4 >= 2.2 && m4 <= 2.6, `expected span=4 momentum in [2.2, 2.6], got ${m4}`);
});

test('02 Drawer Bookmarks v3.2: collision-free init angles, ±4.8deg outer walls, single ~2.95dp knock bounce, domino lift, 60Hz/120Hz consistency', () => {
  const dt = 1 / 60;

  // Initial rest angles must satisfy adjacent gap & outer wall bounds (ZERO initial-frame collision snap)
  const initState = physics.createInitialBookmarkState(2);
  assert.ok(
    initState.theta[0] >= -physics.BOOKMARK_OUTER_WALL_DEG &&
      initState.theta[4] <= physics.BOOKMARK_OUTER_WALL_DEG,
    `outer cards must sit strictly inside +/-${physics.BOOKMARK_OUTER_WALL_DEG} deg walls`,
  );
  for (let i = 0; i < 4; i += 1) {
    assert.ok(
      initState.theta[i] - initState.theta[i + 1] <= physics.BOOKMARK_CONTACT_GAP_DEG,
      `initial adjacent pair ${i}/${i + 1} violates contact gap`,
    );
  }
  const initStep = physics.stepBookmarkRigidBody(initState, dt);
  assert.equal(initStep.hadCollision, false, 'initial resting state must have zero initial collision');

  // Monotonic angular impulse magnitude: span=4 > 2x span=1
  const s1 = physics.createInitialBookmarkState(0);
  physics.applyBookmarkSelectionImpulse(s1, 0, 1, 0);
  const s4 = physics.createInitialBookmarkState(0);
  physics.applyBookmarkSelectionImpulse(s4, 0, 4, 0);
  assert.ok(
    Math.abs(s4.omega[0]) > Math.abs(s1.omega[0]) * 2.0,
    `expected span=4 angular impulse (${s4.omega[0]}) > 2x span=1 (${s1.omega[0]})`,
  );

  // Full span=4 drop: tracks neighbor collision, single ~2.5-3.5dp floor knock bounce, domino micro-lift 4-6dp+, sleep convergence
  const bm = physics.createInitialBookmarkState(0);
  bm.theta[1] = -2.2;
  bm.thetaRest[1] = -2.2;
  physics.applyBookmarkSelectionImpulse(bm, 0, 4, 0.25);

  let hadCollision = false;
  let hitBottom = false;
  let maxCard1Swing = 0;
  let maxDominoLiftDp = 0;
  let knockCount = 0;
  let sawFirstDrop = false;
  let maxBounceDp = 0;
  let converged = false;
  for (let step = 0; step < 360; step += 1) {
    const prevKnocked = bm.hasKnocked[0];
    const res = physics.stepBookmarkRigidBody(bm, dt);
    if (res.hadCollision) hadCollision = true;
    if (res.hitBottom) hitBottom = true;
    if (prevKnocked === 0 && bm.hasKnocked[0] === 1) {
      sawFirstDrop = true;
      knockCount += 1;
    }
    if (sawFirstDrop) {
      maxBounceDp = Math.max(maxBounceDp, bm.y[0] * 22);
    }
    maxDominoLiftDp = Math.max(maxDominoLiftDp, bm.y[2] * 22);
    maxCard1Swing = Math.max(maxCard1Swing, Math.abs(bm.theta[1] - -2.2));
    for (let i = 0; i < 4; i += 1) {
      assert.ok(
        bm.theta[i] - bm.theta[i + 1] <= physics.BOOKMARK_CONTACT_GAP_DEG + 1e-4,
        `penetration detected between card ${i} (${bm.theta[i]}) and ${i + 1} (${bm.theta[i + 1]})`,
      );
    }
    assert.ok(bm.y[0] >= 0, 'floor stop must never go negative');
    if (!res.active) {
      converged = true;
      break;
    }
  }
  assert.equal(hadCollision, true, 'expected neighbor collision during span=4 drop');
  assert.equal(hitBottom, true, 'expected floor hit haptic trigger');
  assert.equal(knockCount, 1, 'departing card must perform strictly ONE crisp knock rebound');
  assert.ok(
    maxBounceDp >= 2.5 && maxBounceDp <= 3.5,
    `single floor knock rebound must fall in [2.5, 3.5]dp, got ${maxBounceDp}`,
  );
  assert.ok(
    maxDominoLiftDp >= 4.0,
    `domino micro-lift on intermediate cards must reach >= 4.0dp, got ${maxDominoLiftDp}`,
  );
  assert.ok(maxCard1Swing > 0.5, `expected neighbor card 1 deflection > 0.5 deg, got ${maxCard1Swing}`);
  assert.equal(converged, true, 'bookmark system must sleep upon convergence');
  assert.ok(
    Math.abs(bm.theta[4]) <= physics.BOOKMARK_ACTIVE_MAX_REST_DEG + 1e-4,
    `active card must stay within +/-${physics.BOOKMARK_ACTIVE_MAX_REST_DEG} deg, got ${bm.theta[4]}`,
  );

  // Unconditional non-penetration even when vRel <= 0
  const overlapState = physics.createInitialBookmarkState(4);
  overlapState.theta[0] = 4.5;
  overlapState.theta[1] = -4.5; // rel = 9.0 > 6.2
  overlapState.omega[0] = -1.0;
  overlapState.omega[1] = 1.0;
  physics.stepBookmarkRigidBody(overlapState, dt);
  assert.ok(
    overlapState.theta[0] - overlapState.theta[1] <= physics.BOOKMARK_CONTACT_GAP_DEG + 1e-4,
    'non-penetration must run unconditionally regardless of vRel sign',
  );

  // Apex stall guard: omega === 0 while |theta - thetaRest| >= 0.05 must keep running
  const apexState = physics.createInitialBookmarkState(2);
  apexState.theta[0] = apexState.thetaRest[0] + 0.8;
  apexState.omega[0] = 0;
  assert.equal(physics.stepBookmarkRigidBody(apexState, dt).active, true);

  // 60Hz vs 120Hz fixed-substep (1/240s) consistency
  const runBmFps = (fps) => {
    const stepDt = 1 / fps;
    const st = physics.createInitialBookmarkState(0);
    st.theta[1] = -2.2;
    st.thetaRest[1] = -2.2;
    physics.applyBookmarkSelectionImpulse(st, 0, 4, 0.25);
    let maxTheta1 = -99;
    for (let k = 0; k < fps * 3; k += 1) {
      const r = physics.stepBookmarkRigidBody(st, stepDt);
      if (st.theta[1] > maxTheta1) maxTheta1 = st.theta[1];
      if (!r.active) break;
    }
    return { finalTheta0: st.theta[0], maxTheta1 };
  };
  const bm60 = runBmFps(60);
  const bm120 = runBmFps(120);
  assert.ok(Math.abs(bm60.finalTheta0 - bm120.finalTheta0) < 0.08);
  assert.ok(Math.abs(bm60.maxTheta1 - bm120.maxTheta1) < 0.12);
});

test('03 Spotlight v3.2 tanh-saturated pendulum hits span=1 ~8-10deg, span=4 ~22-30deg & counter-swing across 60Hz/120Hz', () => {
  const runSpot = (span, fps) => {
    const dt = 1 / fps;
    const st = physics.createInitialSpotlightState(0);
    st.xTarget = span;
    let maxForwardPos = 0;
    let passedForwardPeak = false;
    let counterNeg = 0;
    let slept = false;
    for (let k = 0; k < fps * 5; k += 1) {
      const act = physics.stepSpotlightPendulum(st, dt, false);
      const visDeg = physics.resolveSpotlightVisualAngleDeg(st.theta);
      if (visDeg > maxForwardPos) {
        maxForwardPos = visDeg;
        if (visDeg > 2.0) passedForwardPeak = true;
      }
      if (passedForwardPeak && visDeg < counterNeg) {
        counterNeg = visDeg;
      }
      if (!act) {
        slept = true;
        break;
      }
    }
    return { maxForwardPos, counterNeg, slept };
  };

  for (const fps of [60, 120]) {
    const r1 = runSpot(1, fps);
    const r4 = runSpot(4, fps);
    assert.equal(r1.slept, true);
    assert.equal(r4.slept, true);
    assert.ok(
      r1.maxForwardPos >= 7.0 && r1.maxForwardPos <= 10.0,
      `fps=${fps} span=1 forward brake swing must fall in [7.0, 10.0] deg, got ${r1.maxForwardPos}`,
    );
    assert.ok(
      r4.maxForwardPos >= 22.0 && r4.maxForwardPos <= 30.0,
      `fps=${fps} span=4 forward brake swing must fall in [22.0, 30.0] deg, got ${r4.maxForwardPos}`,
    );
    assert.ok(
      r4.counterNeg <= -7.0 && r4.counterNeg >= -12.5,
      `fps=${fps} span=4 graceful counter-swing must fall in [-12.5, -7.0] deg, got ${r4.counterNeg}`,
    );
  }

  const s60 = runSpot(4, 60);
  const s120 = runSpot(4, 120);
  assert.ok(
    Math.abs(s60.maxForwardPos - s120.maxForwardPos) < 0.35,
    `03 spotlight 60Hz (${s60.maxForwardPos}) vs 120Hz (${s120.maxForwardPos}) drift must stay < 0.35 deg`,
  );
});

test('04 Vernier rail v3.2 analytical carriage hits 2.5-3.5dp (span=1) & 6.0-9.0dp (span=4) across 60Hz/120Hz', () => {
  const runVernier = (span, fps) => {
    const dt = 1 / fps;
    const st = physics.createInitialVernierState(0);
    physics.applyVernierTarget(st, span);
    let maxOverDp = 0;
    let ticks = 0;
    let slept = false;
    for (let k = 0; k < fps * 3; k += 1) {
      const r = physics.stepVernierRail(st, dt, false);
      if (st.x > span) maxOverDp = Math.max(maxOverDp, (st.x - span) * 64);
      if (r.crossedSlot >= 0) ticks += 1;
      if (!r.active) {
        slept = true;
        break;
      }
    }
    return { maxOverDp, ticks, slept };
  };

  for (const fps of [60, 120]) {
    const v1 = runVernier(1, fps);
    const v4 = runVernier(4, fps);
    assert.equal(v1.slept, true, `fps=${fps} span=1 must converge`);
    assert.equal(v4.slept, true, `fps=${fps} span=4 must converge`);
    assert.ok(v1.maxOverDp >= 2.5 && v1.maxOverDp <= 3.5, `fps=${fps} span=1 overshoot expected [2.5, 3.5]dp, got ${v1.maxOverDp}`);
    assert.ok(v4.maxOverDp >= 6.0 && v4.maxOverDp <= 9.0, `fps=${fps} span=4 overshoot expected [6.0, 9.0]dp, got ${v4.maxOverDp}`);
    assert.ok(v4.ticks >= 4, `fps=${fps} span=4 should cross intermediate slot detents, got ${v4.ticks}`);
  }

  const over60 = runVernier(4, 60).maxOverDp;
  const over120 = runVernier(4, 120).maxOverDp;
  assert.ok(Math.abs(over120 - over60) < 0.35, `60Hz (${over60}) vs 120Hz (${over120}) overshoot drift must stay < 0.35dp`);
});

test('Physics kernel guards against NaN / Infinity / negative dt without poisoning state', () => {
  const bm = physics.createInitialBookmarkState(0);
  physics.applyBookmarkSelectionImpulse(bm, 0, 3, 0.2);
  physics.stepBookmarkRigidBody(bm, Number.NaN);
  physics.stepBookmarkRigidBody(bm, -1);
  assert.ok(bm.y.every(Number.isFinite) && bm.theta.every(Number.isFinite));

  const sp = physics.createInitialSpotlightState(0);
  sp.xTarget = 3;
  physics.stepSpotlightPendulum(sp, Number.NaN);
  assert.ok(Number.isFinite(sp.x) && Number.isFinite(sp.theta));

  const vr = physics.createInitialVernierState(0);
  physics.applyVernierTarget(vr, 4);
  physics.stepVernierRail(vr, Number.POSITIVE_INFINITY);
  assert.ok(Number.isFinite(vr.x) && Number.isFinite(vr.vx));

  const pb = physics.createInitialParabolicState(0);
  physics.launchParabolicBead(pb, 4);
  physics.stepParabolicBead(pb, Number.NaN);
  assert.ok(Number.isFinite(pb.x) && Number.isFinite(pb.y) && Number.isFinite(pb.dent));
});

test('05 Parabolic droplet v3.2 hits 14.0/27.5dp arcs, 8-12.5dp landing dent, teardrop stretch, and continuous mid-air double-jump', () => {
  const dt = 1 / 60;
  assert.equal(physics.PARABOLIC_MAX_HEIGHT_DP, 34);
  assert.equal(physics.computeParabolicArcHeightDp(1), 14);
  assert.equal(physics.computeParabolicArcHeightDp(4), 27.5);

  const stretch = physics.computeBeadFlightStretch(310);
  assert.ok(stretch.scaleY > 1.25 && stretch.scaleY <= 1.281);
  assert.ok(Math.abs(stretch.scaleX * stretch.scaleX * stretch.scaleY - 1) < 1e-4, 'volume-conserving stretch');

  const runPara = (span) => {
    const st = physics.createInitialParabolicState(0);
    physics.launchParabolicBead(st, span);
    let maxY = 0;
    let maxDent = 0;
    let landFrame = -1;
    let slept = false;
    for (let k = 0; k < 240; k += 1) {
      const r = physics.stepParabolicBead(st, dt, false);
      if (st.y > maxY) maxY = st.y;
      if (st.dent > maxDent) maxDent = st.dent;
      if (r.landed && landFrame < 0) landFrame = k + 1;
      if (!r.active) {
        slept = true;
        break;
      }
    }
    return { maxY, airMs: Math.round(landFrame * dt * 1000), maxDent, slept };
  };

  const p1 = runPara(1);
  const p4 = runPara(4);
  assert.equal(p1.slept, true);
  assert.equal(p4.slept, true);
  assert.ok(Math.abs(p1.maxY - 14) <= 0.35, `span=1 apex expected ~14dp, got ${p1.maxY}`);
  assert.ok(Math.abs(p4.maxY - 27.5) <= 0.35, `span=4 apex expected ~27.5dp, got ${p4.maxY}`);
  assert.ok(p1.maxDent >= 7.8 && p1.maxDent <= 9.6, `span=1 dent expected [7.8, 9.6]dp, got ${p1.maxDent}`);
  assert.ok(p4.maxDent >= 10.5 && p4.maxDent <= 12.6, `span=4 dent expected [10.5, 12.6]dp, got ${p4.maxDent}`);

  // Mid-air double-jump continuity
  const air = physics.createInitialParabolicState(0);
  physics.launchParabolicBead(air, 4);
  for (let k = 0; k < 6; k += 1) {
    physics.stepParabolicBead(air, dt, false);
  }
  const heightBefore = air.y;
  assert.ok(heightBefore > 6, `expected mid-air altitude > 6dp, got ${heightBefore}`);
  physics.launchParabolicBead(air, 2);
  assert.equal(air.y, heightBefore, 'mid-air double jump must preserve current height y without zeroing');
  assert.ok(air.vy > 0);
  physics.stepParabolicBead(air, dt, false);
  assert.ok(air.y > heightBefore);

  // Same-tab gentle hop (4.5dp) must trigger a softer proportional crater (< 8.0dp, >= 3.0dp)
  const tapHop = physics.createInitialParabolicState(2);
  physics.launchParabolicBead(tapHop, 2);
  let tapMaxDent = 0;
  for (let k = 0; k < 120; k += 1) {
    const r = physics.stepParabolicBead(tapHop, dt, false);
    if (tapHop.dent > tapMaxDent) tapMaxDent = tapHop.dent;
    if (!r.active) break;
  }
  assert.ok(
    tapMaxDent >= 3.0 && tapMaxDent < 7.8 && tapMaxDent < p1.maxDent,
    `same-tab gentle hop dent expected in [3.0, 7.8)dp and < span=1 (${p1.maxDent}), got ${tapMaxDent}`,
  );
});

test('06 Liquid Lens v3.2 kinematics enforce <=20% stretch, 1.06x press float, and 14-22dp SDF meniscus snap', () => {
  const tethered = physics.computeLiquidLensKinematics(11, 18, 64, 1);
  assert.equal(tethered.bridgeAttached, true);
  assert.ok(tethered.bridgeK >= 14.0 && tethered.bridgeK <= 22.0, `bridgeK out of range: ${tethered.bridgeK}`);
  assert.ok(tethered.scaleX <= 1.2 * 1.06 + 1e-4);
  assert.ok(tethered.scaleY < tethered.scaleX);

  const snapped = physics.computeLiquidLensKinematics(11, 40, 64, 0);
  assert.equal(snapped.bridgeAttached, false);
  assert.equal(snapped.bridgeK, 0);
});

test('settingsRepository persistence, random cooldown, non-repeating sampler, and v3.2 extra heights', async () => {
  const store = new Map();
  const mockDb = {
    getFirstAsync: async (_sql, key) => (store.has(key) ? { key, value: store.get(key) } : null),
    runAsync: async (_sql, key, value) => {
      store.set(key, value);
    },
  };

  const repoMod = loadTsModule('src/database/repositories/settingsRepository.ts', {});
  const repo = repoMod.settingsRepository;

  assert.equal(await repo.getBottomTabBarStyleMode(mockDb), 'ink_ribbon');
  store.set(repoMod.BOTTOM_TAB_BAR_STYLE_MODE_KEY, 'orbital_center');
  assert.equal(await repo.getBottomTabBarStyleMode(mockDb), 'ink_ribbon');

  for (const mode of repoMod.VALID_BOTTOM_TAB_BAR_STYLE_MODES) {
    await repo.setBottomTabBarStyleMode(mockDb, mode);
    assert.equal(await repo.getBottomTabBarStyleMode(mockDb), mode);
  }

  // Default auto-random is ON when unset; explicit '0' turns it OFF
  assert.equal(await repo.getBottomTabBarAutoRandomEnabled(mockDb), true);
  await repo.setBottomTabBarAutoRandomEnabled(mockDb, false);
  assert.equal(await repo.getBottomTabBarAutoRandomEnabled(mockDb), false);
  await repo.setBottomTabBarAutoRandomEnabled(mockDb, true);
  assert.equal(await repo.getBottomTabBarAutoRandomEnabled(mockDb), true);
  await repo.setBottomTabBarLastRandomStyle(mockDb, 'liquid_lens');
  assert.equal(await repo.getBottomTabBarLastRandomStyle(mockDb), 'liquid_lens');
  await repo.setBottomTabBarLastRandomAt(mockDb, 1735200000000);
  assert.equal(await repo.getBottomTabBarLastRandomAt(mockDb), 1735200000000);

  // Extra footer heights: 02=82dp (+24 miniature box), 05=64dp (+6), others=58dp (+0)
  assert.equal(shared.resolveBottomBarStyleExtraHeight('drawer_bookmarks'), 24);
  assert.equal(shared.resolveBottomBarStyleExtraHeight('parabolic_droplet'), 6);
  for (const mode of ['ink_ribbon', 'spotlight_track', 'vernier_rail', 'liquid_lens']) {
    assert.equal(shared.resolveBottomBarStyleExtraHeight(mode), 0);
  }

  const prefMod = loadTsModule('src/services/aiChatPreferences.ts', {
    react: { useCallback: (f) => f, useEffect: () => {}, useState: (v) => [v, () => {}] },
    '../database': {
      runWithDatabaseSpace: async () => undefined,
      settingsRepository: repo,
      VALID_BOTTOM_TAB_BAR_STYLE_MODES: repoMod.VALID_BOTTOM_TAB_BAR_STYLE_MODES,
    },
  });

  const morning = new Date(2026, 11, 26, 9, 0, 0).getTime();
  const sameDayAfternoon = new Date(2026, 11, 26, 17, 0, 0).getTime();
  const sameDayOver12h = new Date(2026, 11, 26, 21, 30, 0).getTime();
  const nextDayEarly = new Date(2026, 11, 27, 0, 30, 0).getTime();
  const clockRolledBack = new Date(2026, 11, 25, 10, 0, 0).getTime();

  assert.equal(prefMod.shouldRotateRandomStyleOnSpaceSwitch(morning, sameDayAfternoon), false);
  assert.equal(prefMod.shouldRotateRandomStyleOnSpaceSwitch(morning, sameDayOver12h), true);
  assert.equal(prefMod.shouldRotateRandomStyleOnSpaceSwitch(sameDayAfternoon, nextDayEarly), true);
  assert.equal(prefMod.shouldRotateRandomStyleOnSpaceSwitch(morning, clockRolledBack), false);

  const seen = new Set();
  assert.equal(prefMod.getCachedBottomTabBarStyleState('normal').autoRandomEnabled, true);
  assert.equal(prefMod.getCachedBottomTabBarStyleState('personal').autoRandomEnabled, true);
  let prev = 'ink_ribbon';
  for (let i = 0; i < 100; i += 1) {
    const next = prefMod.pickNextRandomBottomTabBarStyle(prev, () => (i * 0.173) % 1);
    assert.notEqual(next, prev);
    seen.add(next);
    prev = next;
  }
  assert.equal(seen.size, 6);
});

test('Static guardrails v3.2: OTA Skia safety, direct glass shader (zero saveLayer/eval/grain), 02 docked stationery, 03 obsidian, 04 zero ticks, 05 11.2dp orb', () => {
  const barFiles = [
    'src/components/tabBar/DrawerBookmarksTabBar.tsx',
    'src/components/tabBar/SpotlightTrackTabBar.tsx',
    'src/components/tabBar/VernierRailTabBar.tsx',
    'src/components/tabBar/ParabolicDropletTabBar.tsx',
    'src/components/tabBar/LiquidLensTabBar.tsx',
  ];

  for (const rel of barFiles) {
    const src = readProjectFile(rel);
    assert.doesNotMatch(
      src,
      /from\s+['"]@shopify\/react-native-skia['"]|require\(['"]@shopify\/react-native-skia['"]\)/,
      `${rel} must never import/require @shopify/react-native-skia directly`,
    );
    assert.doesNotMatch(
      src,
      /useAnimatedProps\(\(\) => \(\{[\s\S]{0,140}(?:stroke|fill):\s*interpolateColor/,
      `${rel} must not animate SVG color strings in useAnimatedProps`,
    );
    assert.match(src, /<DraggableBadge/);
    assert.match(src, /allowFontScaling=\{false\}/);
    assert.match(src, /accessibilityState=\{\{\s*selected:\s*isActive\s*\}\}/);
    assert.match(src, /createArbitratedPanGesture/);
    assert.match(src, /reducedMotionSV\.value/);
    assert.match(src, /usePhysicsFrameLoop/);
    assert.doesNotMatch(src, /\.setActive\(/);
    assert.doesNotMatch(src, /physicsSV\.value\.\w+\s*=/);
    assert.doesNotMatch(src, /useSharedValue\([^)]*\.value\./);
  }

  // 02 Drawer Bookmarks v3.2: docked-edge stationery index tabs, zero handle bar pill, zero grain overlay, full-height touch row
  const drawerSrc = readProjectFile('src/components/tabBar/DrawerBookmarksTabBar.tsx');
  assert.match(drawerSrc, /layoutMode="docked-edge"/);
  assert.match(drawerSrc, /DRAWER_BOOKMARK_LIGHT_CARD_COLORS/);
  assert.match(drawerSrc, /DRAWER_BOOKMARK_LIGHT_SIGNET_COLORS/);
  assert.match(drawerSrc, /transparentTouchRow/);
  assert.match(drawerSrc, /bottomInsetDp:/);
  assert.match(drawerSrc, /marginTop:\s*DRAWER_CLIP_TOP_HEADROOM/);
  assert.match(drawerSrc, /interpolate\(liftSV\.value,\s*\[0,\s*1\],\s*\[-1,\s*0\]/);
  assert.match(drawerSrc, /buildBoxFrontPath/);
  assert.match(drawerSrc, /boxBackWall/);
  assert.match(drawerSrc, /boxSideCheekLeft/);
  assert.match(drawerSrc, /boxSideCheekRight/);
  assert.match(drawerSrc, /boxFrontApronHost/);
  assert.match(drawerSrc, /APRON_TOP_SHADOW_BLEED/);
  assert.match(drawerSrc, /useId\(\)/);
  assert.match(drawerSrc, /cardsClipRegion:\s*\{\s*bottom:\s*0,/);
  assert.doesNotMatch(drawerSrc, /boxSlotInnerShadow/, '02 bite shadow must follow the curved scoop path inside SVG');
  assert.doesNotMatch(drawerSrc, /DRAWER_BOOKMARK_DARK_CARD_COLORS|DRAWER_BOOKMARK_DARK_SIGNET_COLORS|isDarkDock|#121318/, '02 bookmarks must keep crisp light stationery appearance even in Personal dark mode');
  assert.doesNotMatch(drawerSrc, /debossedGroove|frontLipShell|hash21|BOOKMARK_PAPER_GRAIN_SKSL/, '02 must have ZERO return-bar handle groove and ZERO dusty grain overlay');
  assert.doesNotMatch(drawerSrc, /transformOrigin/);
  assert.doesNotMatch(drawerSrc, /elevation:/);

  // 03 Spotlight v3.2: obsidian floating pill, r=19, top glow bleed=6, zero top double-line track
  const spotSrc = readProjectFile('src/components/tabBar/SpotlightTrackTabBar.tsx');
  assert.match(spotSrc, /SPOTLIGHT_BAR_RADIUS = 19/);
  assert.match(spotSrc, /TOP_GLOW_BLEED_DP = 6/);
  assert.match(spotSrc, /resolveSpotlightVisualAngleDeg/);
  assert.match(spotSrc, /shellShadowLip/);
  assert.match(spotSrc, /left:\s*-0\.8/);
  assert.match(spotSrc, /useTabBarTilt/);
  assert.match(spotSrc, /SPOTLIGHT_GYRO_MAX_SWAY_DEG = 4\.8/);
  assert.doesNotMatch(spotSrc, /topLightRail/, '03 must remove double-line top rail');

  // 04 Vernier v3.2: clean cool-white rail, zero tick marks, pure #111114 top mark
  const vernierSrc = readProjectFile('src/components/tabBar/VernierRailTabBar.tsx');
  assert.doesNotMatch(vernierSrc, /orbital|shortestRingDelta/i);
  assert.doesNotMatch(vernierSrc, /VernierScaleTicks|ticksSvg|MINOR_TICKS_PER_SLOT/, '04 must remove all tick clutter');
  assert.match(vernierSrc, /rgba\(238, 240, 244, 0\.88\)/);
  assert.match(vernierSrc, /#111114/);

  // 05 Parabolic v3.2: docked-edge translucent horizon matching Ink Ribbon (0.88 light / 0.78 dark), 11.2dp orb (r=5.6), 8.2dp resting dent, 40dp airspace
  const paraSrc = readProjectFile('src/components/tabBar/ParabolicDropletTabBar.tsx');
  assert.match(paraSrc, /layoutMode="docked-edge"/);
  assert.match(paraSrc, /LIGHT_HORIZON_BG = 'rgba\(255, 255, 255, 0\.88\)'/);
  assert.match(paraSrc, /DARK_HORIZON_BG = 'rgba\(18, 19, 22, 0\.78\)'/);
  assert.match(paraSrc, /BEAD_RADIUS = 5\.6/);
  assert.match(paraSrc, /REST_INDENT_DEPTH = 8\.2/);
  assert.match(paraSrc, /AIRSPACE_TOP_DP = 40/);
  assert.match(paraSrc, /PARABOLIC_BAR_HEIGHT = 64/);
  assert.match(paraSrc, /bottomInsetDp:/);
  assert.match(paraSrc, /specDotProps/);
  assert.match(paraSrc, /bounceCrescentProps/);

  // 06 Liquid Lens v3.2: direct analytical SDF <Fill><Shader>, ZERO saveLayer/image.eval/0.001 anchor, 16dp bleed, sharp RN Text, __DEV__ branch log
  const liquidSrc = readProjectFile('src/components/tabBar/LiquidLensTabBar.tsx');
  assert.match(liquidSrc, /RuntimeEffect\?\.Make/);
  assert.match(liquidSrc, /float smin\(/);
  assert.match(liquidSrc, /CANVAS_BLEED_DP = 16/);
  assert.match(liquidSrc, /maxSafeEdgePullDp = 10\.5/);
  assert.match(liquidSrc, /rgba\(235, 238, 244, 0\.74\)/);
  assert.match(liquidSrc, /\[LiquidLens\] branch =/);
  assert.match(liquidSrc, /if \(draggingSV\.value\) return;/);
  assert.match(liquidSrc, /shellShadowLip/);
  assert.match(liquidSrc, /useTabBarTilt/);
  assert.match(liquidSrc, /uniform float2 uTilt;/);
  assert.doesNotMatch(liquidSrc, /image\.eval\(|rgba\(0, 0, 0, 0\.001\)|SkiaParagraph|RuntimeShaderImageFilter/, '06 must never use saveLayer + image.eval or 0.001 anchor rect');

  // Shared low-power 25Hz foreground-only gyroscope hook (zero crash on legacy OTA without ExponentDeviceMotion)
  const tiltSrc = readProjectFile('src/components/tabBar/useTabBarTilt.ts');
  assert.match(tiltSrc, /SENSOR_INTERVAL_MS = 40/);
  assert.match(tiltSrc, /TILT_DEAD_ZONE = 0\.008/);
  assert.match(tiltSrc, /AppState\.addEventListener/);
  assert.match(tiltSrc, /deviceMotionRuntime/);
  assert.doesNotMatch(tiltSrc, /from\s+['"]expo-sensors['"]|require\(['"]expo-sensors['"]\)/, 'useTabBarTilt must probe through deviceMotionRuntime, never direct expo-sensors import');

  const sharedSrc = readProjectFile('src/components/tabBar/tabBarShared.ts');
  assert.doesNotMatch(sharedSrc, /顶部灯轨随动|刻度咔嗒锁止|玻璃边缘柱面折射/, 'catalog subtitles must reflect v3.2 visual design');

  // Gesture arbitration, __DEV__ reducedMotion log & cold-start timeout guard
  const ctrlSrc = readProjectFile('src/components/tabBar/useTabBarController.ts');
  assert.match(ctrlSrc, /bottomInsetDp\?:/);
  assert.match(ctrlSrc, /reducedMotionSV/);
  assert.match(ctrlSrc, /\[TabBar\] useReducedMotion\(\) = true/);
  assert.doesNotMatch(ctrlSrc, /useWindowDimensions|absoluteY/);

  const appSrc = readProjectFile('App.tsx');
  assert.match(appSrc, /Promise\.race\(\[\s*preloadBottomTabBarStylePreference\('normal'\)/);

  const skelSrc = readProjectFile('src/components/appearance/BottomTabBarSkeletonPreviews.tsx');
  assert.doesNotMatch(skelSrc, /isSkiaRuntimeAvailable|getSkiaModule/);
  assert.match(skelSrc, /paddingTop:\s*40/);
  assert.doesNotMatch(skelSrc, /miniDrawerGroove|miniVernierTicks|miniSpotRail/);
  assert.doesNotMatch(skelSrc, /imUnreadCount=\{/, 'Appearance preview must never render IM red unread dot');
  assert.match(skelSrc, /MiniTrackedDot/, 'Mini skeleton dots must dynamically track active indicator position');
  assert.match(skelSrc, /AnimatedSvgPath/, 'Parabolic & Spotlight mini previews must animate via Android-safe SVG Path `d`');
  assert.match(skelSrc, /spotBeamPathProps/, 'Spotlight mini preview must animate directional pendulum beam via Path `d`');
  assert.match(skelSrc, /spotBeamGradId/, 'Spotlight mini preview must use useId() for collision-safe SVG gradient IDs');
  assert.doesNotMatch(skelSrc, /AnimatedSvgPolygon/, 'Spotlight mini preview must not use Polygon `points` animatedProps (breaks on Android Fabric)');
  assert.doesNotMatch(
    skelSrc,
    /miniSpotObsidianShell:\s*\{[\s\S]{0,120}alignItems:\s*'center'/,
    'miniSpotObsidianShell must not center-shrink miniDotsRow (causes all 5 dots to bunch together)',
  );

  // Long-press switcher: pure typographic index rail, zero unread badge, free-glide toggle, and one-time hints
  const switcherSrc = readProjectFile('src/components/tabBar/BottomTabBarQuickSwitcher.tsx');
  assert.match(switcherSrc, /RootOverlayPortal/);
  assert.match(switcherSrc, /自由滑动 · /);
  assert.match(switcherSrc, /wasVisibleRef/, 'Quick switcher must initialize draft strictly on false->true open edge');
  assert.match(switcherSrc, /draftStyleRef\.current/);
  assert.match(switcherSrc, /beginScrub:/);
  assert.doesNotMatch(switcherSrc, /imUnreadCount=\{/, 'Quick switcher preview must never render IM red unread dot');

  // InkRibbon badge arbitration & mid-flight same-tab interrupt recovery
  const inkSrc = readProjectFile('src/components/BottomTabBar.tsx');
  assert.match(inkSrc, /externalActiveSV=\{badgeCaptureLockSV\}/);
  assert.match(inkSrc, /const wasBouncing = inkBounceActiveSV\.value;/);

  // Zero render-time SharedValue copy across rebound variants
  for (const rel of [
    'src/components/tabBar/VernierRailTabBar.tsx',
    'src/components/tabBar/SpotlightTrackTabBar.tsx',
    'src/components/tabBar/LiquidLensTabBar.tsx',
  ]) {
    const src = readProjectFile(rel);
    assert.doesNotMatch(
      src,
      /dampingCodeRefSV\.value\s*=\s*controller\.dampingCodeSV\.value/,
      `${rel} must sync dampingCodeRefSV in useEffect, never during render`,
    );
  }

  assert.match(appSrc, /BottomTabBarQuickSwitcher/);
  assert.match(appSrc, /getBottomTabBarLongPressHintSeen/);
  assert.match(appSrc, /getBottomTabBarSwitcherTipSeen/);
});

test('Configurable free-glide thresholds, soft-knee launch speed, geared Vernier, viscoelastic bounce, and skipping Parabolic droplet', async () => {
  // 0) Clear non-ambiguous UI labels: 容易 / 适中 / 克制 / 关闭
  assert.equal(shared.getBottomTabBarDampingLabel('low'), '容易');
  assert.equal(shared.getBottomTabBarDampingLabel('medium'), '适中');
  assert.equal(shared.getBottomTabBarDampingLabel('high'), '克制');
  assert.equal(shared.getBottomTabBarDampingLabel('off'), '关闭');
  assert.equal(physics.dampingLevelToCode(undefined), physics.TAB_BAR_DAMPING_CODE_HIGH);

  // 1) Fling tier thresholds strictly scale monotonically across low (容易) -> medium (适中) -> high (克制) -> off (关闭)
  assert.equal(physics.resolveFlingTier(800, 'low'), 'none');
  assert.equal(physics.resolveFlingTier(900, 'low'), 'glide');
  assert.equal(physics.resolveFlingTier(900, 'medium'), 'none');
  assert.equal(physics.resolveFlingTier(1250, 'medium'), 'glide');
  assert.equal(physics.resolveFlingTier(1250, 'high'), 'none');
  assert.equal(physics.resolveFlingTier(1700, 'high'), 'glide');
  assert.equal(physics.resolveFlingTier(1800, 'low'), 'extreme');
  assert.equal(physics.resolveFlingTier(1800, 'medium'), 'glide');
  assert.equal(physics.resolveFlingTier(2600, 'medium'), 'extreme');
  assert.equal(physics.resolveFlingTier(2600, 'high'), 'glide');
  assert.equal(physics.resolveFlingTier(3500, 'high'), 'extreme');
  assert.equal(physics.resolveFlingTier(5000, 'off'), 'none');

  // Soft-knee logarithmic launch velocity shaper: linear below 9 slots/s, smoothly compressed <= 20.5 slots/s
  assert.ok(Math.abs(physics.clampFlingSlotVelocity(560, 70) - 8.0) < 1e-6);
  const vHighFlick = physics.clampFlingSlotVelocity(2150, 70);
  assert.ok(
    vHighFlick > 15 && vHighFlick < 18,
    `high flick 2150dp/s should compress to readable 15..18 slots/s, got ${vHighFlick}`,
  );
  assert.ok(
    physics.clampFlingSlotVelocity(8000, 70) <= physics.FLING_MAX_VELOCITY_SLOTS_PER_SEC + 1e-6,
    'launch velocity must never exceed FLING_MAX_VELOCITY_SLOTS_PER_SEC',
  );

  // Off mode always lands cleanly on release slot
  assert.equal(physics.resolveGlideTargetSlot(1, 2500, 'off'), 1);
  // Medium glide advances forward within [0..4]
  const glided = physics.resolveGlideTargetSlot(1, 1600, 'medium', 1.0);
  assert.ok(glided > 1 && glided <= 4, `expected forward glide > 1, got ${glided}`);

  // 2) Vernier geared rigid rail: heavier mechanical drag + sinusoidal gear-tooth feel + rigid rebound
  const runRigid = (dampingCode, v0, config, fps = 60) => {
    const dt = 1 / fps;
    const st = physics.createRigidBounceState(1, v0);
    let wallHits = 0;
    let ticks = 0;
    let maxRecoil = 0;
    let totalDeltaVx = 0;
    let settled = -1;
    for (let k = 0; k < fps * 4; k += 1) {
      const res = physics.stepRigidBounceRail(st, dt, dampingCode, config);
      if (res.wallImpactSide !== 0) {
        wallHits += 1;
        totalDeltaVx += Math.abs(res.impactDeltaVx);
      }
      if (res.crossedSlot >= 0) ticks += 1;
      maxRecoil = Math.max(maxRecoil, Math.abs(st.shellRecoilX));
      if (!res.coasting) {
        settled = res.settledSlot;
        break;
      }
    }
    return { wallHits, ticks, maxRecoil, totalDeltaVx, settled, active: st.active, elapsed: st.elapsed };
  };

  const vernierLow = runRigid(physics.TAB_BAR_DAMPING_CODE_LOW, 18, physics.VERNIER_RIGID_BOUNCE_CONFIG, 60);
  assert.equal(vernierLow.active, false, 'vernier rigid bounce must converge');
  assert.ok(vernierLow.wallHits >= 1, `low-damping vernier must hit wall & rebound >=1 time, got ${vernierLow.wallHits}`);
  assert.ok(vernierLow.ticks >= 4, `vernier geared coast should cross slots with ratchet clicks, got ${vernierLow.ticks}`);
  assert.ok(vernierLow.maxRecoil > 0.3, `rigid wall hit must impart shell recoil, got ${vernierLow.maxRecoil}`);
  assert.ok(vernierLow.settled >= 0 && vernierLow.settled <= 4);

  const vernierLow120 = runRigid(physics.TAB_BAR_DAMPING_CODE_LOW, 18, physics.VERNIER_RIGID_BOUNCE_CONFIG, 120);
  assert.equal(vernierLow.wallHits, vernierLow120.wallHits, '60Hz vs 120Hz bounce count must match');
  assert.equal(vernierLow.settled, vernierLow120.settled, '60Hz vs 120Hz settled slot must match');

  // Gear-tooth valley pull: slow carriage on a tooth slope rolls cleanly into nearest integer valley
  const gearCrest = physics.createRigidBounceState(1.38, 0.25);
  for (let k = 0; k < 180; k += 1) {
    const r = physics.stepRigidBounceRail(
      gearCrest,
      1 / 60,
      physics.TAB_BAR_DAMPING_CODE_MEDIUM,
      physics.VERNIER_RIGID_BOUNCE_CONFIG,
    );
    if (!r.coasting) break;
  }
  assert.equal(gearCrest.active, false, 'geared vernier must settle into a tooth valley');
  assert.ok(Math.abs(gearCrest.x - Math.round(gearCrest.x)) < 0.22, 'geared vernier must never stall on a tooth crest');

  // Spotlight rigid bounce produces sharper multi-bounce & strong deltaVx for pendulum whip (lighter drag than Vernier)
  const spotMed = runRigid(physics.TAB_BAR_DAMPING_CODE_MEDIUM, 18, physics.SPOTLIGHT_RIGID_BOUNCE_CONFIG, 60);
  assert.equal(spotMed.active, false);
  assert.ok(spotMed.wallHits >= 2, `spotlight extreme flick must bounce >=2 times, got ${spotMed.wallHits}`);
  assert.ok(spotMed.totalDeltaVx > 16, `spotlight wall collision must produce strong deltaVx for pendulum whip`);

  // Vernier mechanical drag must be visibly heavier than Spotlight at identical launch speed
  const vernierMed = runRigid(physics.TAB_BAR_DAMPING_CODE_MEDIUM, 18, physics.VERNIER_RIGID_BOUNCE_CONFIG, 60);
  assert.ok(
    vernierMed.wallHits < spotMed.wallHits || vernierMed.elapsed < spotMed.elapsed,
    `vernier (${vernierMed.wallHits} hits, ${vernierMed.elapsed.toFixed(2)}s) must feel noticeably heavier than spotlight (${spotMed.wallHits} hits, ${spotMed.elapsed.toFixed(2)}s)`,
  );

  // 3) Liquid lens viscoelastic wall compression: compresses scaleX <= 0.84, bulges scaleY >= 1.09 volume-conservingly, bounces >= 2x
  const liq = physics.createViscoelasticBounceState(1, 18);
  let liqMinScaleX = 1;
  let liqMaxScaleY = 1;
  let liqMaxStretchX = 1;
  let liqWallHits = 0;
  let liqSettled = -1;
  for (let k = 0; k < 240; k += 1) {
    const res = physics.stepViscoelasticBounceWall(liq, 1 / 60, physics.TAB_BAR_DAMPING_CODE_LOW);
    liqMinScaleX = Math.min(liqMinScaleX, liq.scaleX);
    liqMaxScaleY = Math.max(liqMaxScaleY, liq.scaleY);
    liqMaxStretchX = Math.max(liqMaxStretchX, liq.scaleX);
    assert.ok(
      Math.abs(liq.scaleX * liq.scaleY * liq.scaleY - 1) < 1e-4,
      'liquid lens deformation must strictly conserve volume (scaleX * scaleY^2 == 1)',
    );
    if (res.wallImpactSide !== 0) liqWallHits += 1;
    if (!res.coasting) {
      liqSettled = res.settledSlot;
      break;
    }
  }
  assert.equal(liq.active, false, 'liquid bounce must converge');
  assert.ok(liqWallHits >= 2, `liquid low-damping must bounce >=2 times, got ${liqWallHits}`);
  assert.ok(liqMinScaleX <= 0.84, `liquid wall compression scaleX must squash <= 0.84, got ${liqMinScaleX}`);
  assert.ok(liqMaxScaleY >= 1.09, `liquid wall compression scaleY must bulge >= 1.09, got ${liqMaxScaleY}`);
  assert.ok(liqMaxStretchX >= 1.12, `liquid free flight must stretch >= 1.12, got ${liqMaxStretchX}`);
  assert.ok(liqSettled >= 0 && liqSettled <= 4);

  // 4) Ink ribbon dual-particle bounce: wall compression shrinks width & swells height, bounces >= 2x
  const ink = physics.createInkRibbonBounceState(1, 18);
  let inkMinWidthScale = 1;
  let inkMaxSwellY = 1;
  let inkWallHits = 0;
  let inkSettled = -1;
  for (let k = 0; k < 240; k += 1) {
    const res = physics.stepInkRibbonBounce(ink, 1 / 60, physics.TAB_BAR_DAMPING_CODE_LOW);
    inkMinWidthScale = Math.min(inkMinWidthScale, ink.widthCompressScale);
    inkMaxSwellY = Math.max(inkMaxSwellY, ink.swellScaleY);
    if (res.wallImpactSide !== 0) inkWallHits += 1;
    if (!res.coasting) {
      inkSettled = res.settledSlot;
      break;
    }
  }
  assert.equal(ink.active, false, 'ink ribbon bounce must converge');
  assert.ok(inkWallHits >= 2, `ink ribbon low-damping must bounce >=2 times, got ${inkWallHits}`);
  assert.ok(inkMinWidthScale <= 0.8, `ink wall compression width scale must compress <= 0.8, got ${inkMinWidthScale}`);
  assert.ok(inkMaxSwellY >= 1.5, `ink wall compression height swell must bulge >= 1.5x, got ${inkMaxSwellY}`);
  assert.ok(inkSettled >= 0 && inkSettled <= 4);

  // 5) Parabolic droplet Tier 1 high ballistic arc & Tier 2 decaying skipping-stone (打水漂)
  const highArc = physics.createParabolicHighArcState(0, 3, 0, 0);
  let arcMaxY = 0;
  let arcLandings = 0;
  let arcSettled = -1;
  for (let k = 0; k < 240; k += 1) {
    const res = physics.stepParabolicSkipFlight(highArc, 1 / 60);
    arcMaxY = Math.max(arcMaxY, highArc.y);
    if (res.landed) arcLandings += 1;
    if (!res.active) {
      arcSettled = res.settledSlot;
      break;
    }
  }
  assert.equal(highArc.active, false, 'high ballistic arc must converge');
  assert.equal(arcSettled, 3, 'high ballistic arc must land dead-center on target slot');
  assert.ok(arcMaxY >= 26 && arcMaxY <= 34, `span=3 high arc peak expected [26, 34]dp, got ${arcMaxY}`);
  assert.equal(arcLandings, 2, 'high ballistic arc should perform main landing + 1 crisp settle micro-bounce');

  const skipSt = physics.createParabolicSkippingState(0, 1750, 70, physics.TAB_BAR_DAMPING_CODE_LOW);
  const hopPeaks = [0];
  let skipLandings = 0;
  let skipSettled = -1;
  for (let k = 0; k < 240; k += 1) {
    const res = physics.stepParabolicSkipFlight(skipSt, 1 / 60);
    const curHopIdx = Math.min(skipSt.hops, hopPeaks.length - 1);
    hopPeaks[curHopIdx] = Math.max(hopPeaks[curHopIdx], skipSt.y);
    if (res.landed) {
      skipLandings += 1;
      if (skipSt.vy > 0) hopPeaks.push(0);
    }
    if (!res.active) {
      skipSettled = res.settledSlot;
      break;
    }
  }
  assert.equal(skipSt.active, false, 'skipping-stone flight must converge');
  assert.ok(skipLandings >= 3, `skipping stone in low gear must bounce >=3 times, got ${skipLandings}`);
  assert.ok(
    hopPeaks.length >= 3 && hopPeaks[0] > hopPeaks[1] && hopPeaks[1] > hopPeaks[2],
    `skipping stone peak heights must decay strictly (打水漂越来越低), got ${JSON.stringify(hopPeaks)}`,
  );
  assert.ok(skipSettled >= 1 && skipSettled <= 4, `skipping stone must advance across slots, settled at ${skipSettled}`);

  // NaN / Infinity / OFF self-defense in parabolic skip factories
  const nanArc = physics.createParabolicHighArcState(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN, Number.NaN);
  assert.ok(Number.isFinite(nanArc.x) && Number.isFinite(nanArc.vx) && Number.isFinite(nanArc.vy) && Number.isFinite(nanArc.dent));
  const offSkip = physics.createParabolicSkippingState(2, 3000, 70, physics.TAB_BAR_DAMPING_CODE_OFF);
  assert.equal(offSkip.mode, 'high_arc', 'OFF damping code must degrade safely without skipping');
  assert.equal(offSkip.lockedTargetSlot, 2);

  // 6) Persistence for dampingLevel (default 'high' = 克制) & one-time hint/tip flags
  const store = new Map();
  const mockDb = {
    getFirstAsync: async (_sql, key) => (store.has(key) ? { key, value: store.get(key) } : null),
    runAsync: async (_sql, key, value) => {
      store.set(key, value);
    },
  };
  const repoMod = loadTsModule('src/database/repositories/settingsRepository.ts', {});
  const repo = repoMod.settingsRepository;

  assert.equal(await repo.getBottomTabBarDampingLevel(mockDb), 'high');
  for (const level of repoMod.VALID_BOTTOM_TAB_BAR_DAMPING_LEVELS) {
    await repo.setBottomTabBarDampingLevel(mockDb, level);
    assert.equal(await repo.getBottomTabBarDampingLevel(mockDb), level);
  }
  store.set(repoMod.BOTTOM_TAB_BAR_DAMPING_LEVEL_KEY, 'invalid_gear');
  assert.equal(await repo.getBottomTabBarDampingLevel(mockDb), 'high');

  assert.equal(await repo.getBottomTabBarLongPressHintSeen(mockDb), false);
  await repo.setBottomTabBarLongPressHintSeen(mockDb, true);
  assert.equal(await repo.getBottomTabBarLongPressHintSeen(mockDb), true);

  assert.equal(await repo.getBottomTabBarSwitcherTipSeen(mockDb), false);
  await repo.setBottomTabBarSwitcherTipSeen(mockDb, true);
  assert.equal(await repo.getBottomTabBarSwitcherTipSeen(mockDb), true);
});
