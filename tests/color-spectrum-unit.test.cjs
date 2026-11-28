const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  CHROMATIC_HUE_BANDS,
  resolveHueBandById,
  getHueBucketSqlCondition,
} = loadTsModule('src/utils/colorSpectrum.ts');

test('Chromatic spectrum defines 7 non-overlapping hue bands including wrap-around red and monochrome', () => {
  assert.equal(CHROMATIC_HUE_BANDS.length, 7);

  const redSql = getHueBucketSqlCondition('red');
  assert.ok(redSql && redSql.includes('>= 330') && redSql.includes('< 22'));

  const monoSql = getHueBucketSqlCondition('monochrome');
  assert.ok(monoSql && monoSql.includes('= -1'));

  assert.equal(resolveHueBandById('blue')?.swatchHex, '#4A80C9');
  assert.equal(resolveHueBandById(null), null);
  assert.equal(getHueBucketSqlCondition(undefined), null);
});
