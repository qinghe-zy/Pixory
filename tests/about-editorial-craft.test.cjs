const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function loadTsModule(relPath) {
  const source = read(relPath);
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(
    (specifier) => {
      throw new Error(`Unexpected runtime require in pure helper: ${specifier}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const helpers = loadTsModule('src/components/about/aboutJournalHelpers.ts');

test('resolveLocalCalendarDayIndex aligns cross-midnight and 7-day achievements without 1-day drift', () => {
  // May 6 22:00 -> May 7 09:00 is only 11 hours apart, yet Calendar Day 2
  const firstUse = new Date(2026, 4, 6, 22, 0, 0).getTime();
  const nextMorning = new Date(2026, 4, 7, 9, 0, 0).getTime();
  assert.equal(helpers.resolveLocalCalendarDayIndex(nextMorning, firstUse), 2);

  // Same calendar day resolves to Day 1
  const sameDayLater = new Date(2026, 4, 6, 23, 55, 0).getTime();
  assert.equal(helpers.resolveLocalCalendarDayIndex(sameDayLater, firstUse), 1);

  // 6 * 86400000ms offset from May 6 lands on May 12 -> exact Day 7 (七日成诗)
  const sevenDayAchievement = firstUse + 6 * 86_400_000;
  assert.equal(helpers.resolveLocalCalendarDayIndex(sevenDayAchievement, firstUse, 7), 7);

  // Clamps within [1, maxDay]
  assert.equal(helpers.resolveLocalCalendarDayIndex(firstUse - 86_400_000, firstUse, 10), 1);
  assert.equal(helpers.resolveLocalCalendarDayIndex(firstUse + 20 * 86_400_000, firstUse, 10), 10);

  // Reverse calendar date helper avoids late-night / DST drift
  const daySevenTs = helpers.resolveLocalDateForDayIndex(firstUse, 7);
  assert.equal(helpers.formatArchivalDateDot(daySevenTs), '2026.05.12');
});

test('groupAchievementsByDay preserves multiple achievements unlocked on the same calendar day', () => {
  const firstUse = new Date(2026, 4, 6, 10, 0, 0).getTime();
  const dayThreeMorning = new Date(2026, 4, 8, 9, 30, 0).getTime();
  const dayThreeNight = new Date(2026, 4, 8, 22, 15, 0).getTime();

  const projection = {
    categories: [
      {
        id: 'journey',
        title: '启程',
        hasUnread: true,
        achievements: [
          {
            id: 1,
            space: 'normal',
            achievementId: 'first-light',
            category: 'journey',
            title: '第一份光影',
            description: 'desc 1',
            requirement: 'req 1',
            occurredAt: dayThreeNight,
            unlockedAt: dayThreeNight,
            readAt: null,
            sourceType: 'asset',
            sourceId: '101',
            sourcePayload: {},
            routeKind: 'asset',
          },
          {
            id: 2,
            space: 'normal',
            achievementId: 'first-conversation',
            category: 'journey',
            title: '第一次对话',
            description: 'desc 2',
            requirement: 'req 2',
            occurredAt: dayThreeMorning,
            unlockedAt: dayThreeMorning,
            readAt: null,
            sourceType: 'thread',
            sourceId: 't-1',
            sourcePayload: { messageId: 'm-1' },
            routeKind: 'thread',
          },
        ],
      },
    ],
    unreadCategoryIds: ['journey'],
    generatedAt: Date.now(),
  };

  const grouped = helpers.groupAchievementsByDay(projection, firstUse, 10);
  const dayThreeList = grouped.get(3);
  assert.equal(dayThreeList.length, 2);
  assert.equal(dayThreeList[0].title, '第一次对话');
  assert.equal(dayThreeList[1].title, '第一份光影');
  assert.equal(dayThreeList[0].isNavigable, true);
});

test('isAchievementNavigable rejects calculation achievements and memory-board without threadId', () => {
  assert.equal(
    helpers.isAchievementNavigable({ routeKind: 'calculation', sourceId: null, sourcePayload: {} }),
    false,
  );
  assert.equal(
    helpers.isAchievementNavigable({ routeKind: 'memory-board', sourceId: 'm1', sourcePayload: {} }),
    false,
  );
  assert.equal(
    helpers.isAchievementNavigable({
      routeKind: 'memory-board',
      sourceId: 'm1',
      sourcePayload: { threadId: 't-42' },
    }),
    true,
  );
  assert.equal(
    helpers.isAchievementNavigable({ routeKind: 'group', sourceId: '5', sourcePayload: {} }),
    false,
  );
  assert.equal(
    helpers.isAchievementNavigable({ routeKind: 'group', sourceId: '5', sourcePayload: { ipId: 2 } }),
    true,
  );
});

test('hanko stamp glyph mapping and deterministic hand-stamped tilt stay bounded and stable', () => {
  assert.equal(helpers.resolveHankoGlyph('journey'), '启');
  assert.equal(helpers.resolveHankoGlyph('connection'), '心');
  assert.equal(helpers.resolveHankoGlyph('time'), '时');
  assert.equal(helpers.resolveHankoGlyph('world'), '境');
  assert.equal(helpers.resolveHankoGlyph('organize'), '影');

  const a1 = helpers.resolveDeterministicStampAngle('seven-days-poem');
  const a2 = helpers.resolveDeterministicStampAngle('seven-days-poem');
  assert.equal(a1, a2);
  assert.ok(a1 >= -2.6 && a1 <= 2.6);
});

test('About editorial craft removes neon light sweep and enforces OTA-safe GPU & Android guardrails', () => {
  const about = read('src/screens/AboutScreen.tsx');
  const paper = read('src/components/about/AboutArchivalPaper.tsx');
  const stamp = read('src/components/about/JournalHankoStamp.tsx');
  const ruler = read('src/components/about/AboutVernierRuler.tsx');
  const modal = read('src/components/about/ArchivalKeepsakeModal.tsx');

  // Subtraction: no neon light sweep, no old profile storage box background
  assert.doesNotMatch(about, /ParallaxLightSweep/);
  assert.doesNotMatch(about, /backgroundVariant="profile"/);
  assert.match(about, /AboutArchivalPaper/);
  assert.match(about, /overScrollMode="never"/);
  assert.match(about, /FOOTER_CHARGE_DELAY_MS = 150/);

  // OTA safety: never statically import Skia or expo-sensors
  assert.doesNotMatch(paper, /from '@shopify\/react-native-skia'/);
  assert.match(paper, /getSkiaModule/);
  assert.match(paper, /MakeOffscreen/);
  assert.match(paper, /ImageShader/);
  assert.match(paper, /absoluteFillObject/);

  // Stamp uses lightweight SVG at >= 20dp, never Skia Canvas or RN Image
  assert.match(stamp, /from 'react-native-svg'/);
  assert.doesNotMatch(stamp, /@shopify\/react-native-skia/);
  assert.doesNotMatch(stamp, /\bImage\b/);
  assert.match(stamp, /size = 21/);

  // Ruler enforces virtual window, decay inertia, and >= 40ms haptic throttle
  assert.match(ruler, /VIRTUAL_WINDOW_RADIUS/);
  assert.match(ruler, /HAPTIC_THROTTLE_MS = 40/);
  assert.match(ruler, /withDecay/);
  assert.match(ruler, /safeTotalDays <= 1/);

  // Keepsake ticket avoids Android edge-swipe back collision and probes RNViewShot safely
  assert.match(modal, /TICKET_SIDE_MARGIN = 30/);
  assert.match(modal, /useDeviceTiltLighting/);
  assert.doesNotMatch(modal, /from 'expo-sensors'/);
  assert.doesNotMatch(modal, /from 'react-native-view-shot'/);
  assert.match(modal, /saveImageToSystemAlbum/);
  assert.match(modal, /standaloneExport/);
  assert.match(modal, /finishStubDetach/);

  // Code-review regressions: gesture finalize cleanup, shader disposal, space isolation, and real-device polish
  assert.match(ruler, /\.onFinalize\(/);
  assert.match(ruler, /if \(isUserInteractingSV\.value && nextDay !== prevDay\)/);
  assert.match(ruler, /achievementStage:/);
  assert.match(paper, /shader\?\.dispose\?\.\(\)/);
  assert.match(about, /setKeepsakeExtras\(null\)/);
  const ribbon = read('src/components/about/BookmarkRibbonPull.tsx');
  assert.match(ribbon, /TUCKED_RESERVE = 76/);
  assert.doesNotMatch(ribbon, /scaleY:/);
});
