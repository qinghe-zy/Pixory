const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');
const readProjectFile = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

const {
  buildContactSheetMetrics,
  resolveContactSheetIndexAtPoint,
  resolveLoupeFramePosition,
  formatFilmFrameCode,
} = loadTsModule('src/utils/contactSheetGeometry.ts');

test('contactSheetGeometry computes deterministic 4/5-col O(1) hit indices with scroll offset', () => {
  const m4 = buildContactSheetMetrics(400, 4);
  assert.equal(m4.columns, 4);
  assert.ok(m4.cellWidth > 70);
  assert.equal(m4.cellHeight, m4.cellWidth + m4.labelHeight);

  // First cell top-left interior
  const idx0 = resolveContactSheetIndexAtPoint(
    m4.horizontalPadding + 10,
    m4.topPadding + 10,
    0,
    25,
    m4,
  );
  assert.equal(idx0, 0);

  // Column 3 of row 0
  const idx3 = resolveContactSheetIndexAtPoint(
    m4.horizontalPadding + 3 * (m4.cellWidth + m4.gap) + 8,
    m4.topPadding + 10,
    0,
    25,
    m4,
  );
  assert.equal(idx3, 3);

  // Scrolled down by 2 rows -> visual row 0 hits logical row 2 (index 8)
  const idxScrolled = resolveContactSheetIndexAtPoint(
    m4.horizontalPadding + 10,
    m4.topPadding + 10,
    m4.rowHeight * 2,
    25,
    m4,
  );
  assert.equal(idxScrolled, 8);

  // Out of item count returns null
  const idxOob = resolveContactSheetIndexAtPoint(
    m4.horizontalPadding + 3 * (m4.cellWidth + m4.gap) + 8,
    m4.topPadding + m4.rowHeight * 10,
    0,
    25,
    m4,
  );
  assert.equal(idxOob, null);
});

test('resolveLoupeFramePosition keeps lens above finger and flips below near top safe area', () => {
  const normalPos = resolveLoupeFramePosition(200, 460, 400, 800, 12, 24, 196, 222, 52);
  assert.equal(normalPos.flippedBelow, false);
  assert.ok(normalPos.top < 460 - 222);
  assert.ok(normalPos.left >= 12 && normalPos.left <= 400 - 196 - 12);

  // Near top edge -> must flip below fingertip so lens is never clipped
  const topEdgePos = resolveLoupeFramePosition(20, 60, 400, 800, 12, 24, 196, 222, 52);
  assert.equal(topEdgePos.flippedBelow, true);
  assert.ok(topEdgePos.top > 60);
  assert.equal(topEdgePos.left, 12);
});

test('formatFilmFrameCode outputs classic padded 35mm frame codes', () => {
  assert.equal(formatFilmFrameCode(0), '01A');
  assert.equal(formatFilmFrameCode(8), '09A');
  assert.equal(formatFilmFrameCode(35), '36A');
});

test('ContactSheetLoupeModal enforces InWindowModal, anti-decode-storm debounce, native gesture mutex, contain 1x, transition={0}, and pagination', () => {
  const src = readProjectFile('src/components/gallery/ContactSheetLoupeModal.tsx');
  assert.match(src, /from '\.\.\/InWindowModal'/);
  assert.doesNotMatch(src, /from 'react-native'[\s\S]{0,400}\bModal\b/);
  assert.match(src, /<PersonalStealthCurtain space=\{space\}/);
  assert.match(src, /activateAfterLongPress\(220\)/);
  assert.match(src, /blocksExternalGesture\(nativeListGesture\)/);
  assert.match(src, /LOUPE_HD_DEBOUNCE_MS\s*=\s*90/);
  assert.match(src, /contentFit=\{loupeZoom === 1 \? 'contain' : 'cover'\}/);
  assert.match(src, /transition=\{0\}/);
  assert.match(src, /onEndReached=\{hasMore && !isLoadingMore \? onLoadMore : undefined\}/);
});
