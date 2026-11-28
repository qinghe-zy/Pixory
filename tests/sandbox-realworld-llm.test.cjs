'use strict';
/**
 * 测试真实 LLM 生成的数据可视化脚本能否在沙箱中运行
 * 对应截图中 AI 描述的 Q3 BYD vs Tesla 销量计算场景
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const { evaluateSafeScript } = loadTsModule('src/plugins/js-sandbox/index.ts');

// Scenario 1: Object.entries + destructuring params [k, v]
test('R-01: Object.entries + 解构参数 [company, stats]', () => {
  const script = `
    const data = {
      BYD: { Q3: 1323100, dailyAvg: 14382 },
      Tesla: { Q3: 486532, dailyAvg: 5288 },
    };
    const result = Object.entries(data).map(([company, stats]) => ({
      company,
      ratio: (stats.dailyAvg / 5288).toFixed(2),
    }));
    return result;
  `;
  const r = evaluateSafeScript(script);
  assert.equal(r.value[0].company, 'BYD');
  assert.equal(r.value[0].ratio, '2.72');
  assert.equal(r.value[1].company, 'Tesla');
});

// Scenario 2: Chinese string keys in object (quoted)
test('R-02: 中文字符串引号键名 Object.entries + 嵌套解构', () => {
  const script = `
    const sales = {
      "比亚迪": 1323100,
      "特斯拉": 486532,
    };
    const total = Object.values(sales).reduce((a, b) => a + b, 0);
    const entries = Object.entries(sales);
    const maxEntry = entries.reduce(([mk, mv], [k, v]) => v > mv ? [k, v] : [mk, mv]);
    return { total, leader: maxEntry[0], leadSales: maxEntry[1] };
  `;
  const r = evaluateSafeScript(script);
  assert.equal(r.value.total, 1809632);
  assert.equal(r.value.leader, '比亚迪');
});

// Scenario 3: Spread in function call Math.max(...arr)
test('R-03: spread 传参 Math.max(...nums)', () => {
  const script = `
    const nums = [331.9, 241.6, 264.3];
    const max = Math.max(...nums);
    const min = Math.min(...nums);
    return { max, min, spread: parseFloat((max - min).toFixed(1)) };
  `;
  const r = evaluateSafeScript(script);
  assert.ok(Math.abs(r.value.max - 331.9) < 0.01);
  assert.ok(Math.abs(r.value.min - 241.6) < 0.01);
});

// Scenario 4: Object spread { ...obj }
test('R-04: 对象展开 { ...obj, extra }', () => {
  const script = `
    const base = { 比亚迪: 524.9, 特斯拉: 193.0 };
    const withTotal = { ...base, 差值: parseFloat((base.比亚迪 - base.特斯拉).toFixed(1)) };
    return withTotal;
  `;
  const r = evaluateSafeScript(script);
  assert.ok(Math.abs(r.value.差值 - 331.9) < 0.01);
  assert.ok(Math.abs(r.value.比亚迪 - 524.9) < 0.01);
});

// Scenario 5: Nested destructuring in for..of
test('R-05: for..of + 嵌套解构 const [k, v]', () => {
  const script = `
    const map = [["比亚迪", 524.9], ["特斯拉", 193.0], ["小鹏", 50.0]];
    let top = null;
    for (const [name, sales] of map) {
      if (!top || sales > top.sales) top = { name, sales };
    }
    return top;
  `;
  const r = evaluateSafeScript(script);
  assert.equal(r.value.name, '比亚迪');
  assert.ok(Math.abs(r.value.sales - 524.9) < 0.01);
});

// Scenario 6: Array.from with mapping
test('R-06: Array.from({ length: n }, mapper)', () => {
  const script = `
    const quarters = Array.from({ length: 4 }, (_, i) => 'Q' + (i + 1));
    return quarters;
  `;
  const r = evaluateSafeScript(script);
  assert.deepEqual(r.value, ['Q1', 'Q2', 'Q3', 'Q4']);
});

// Scenario 7: Nullish coalescing and optional chaining
test('R-07: 可选链 ?. 和空值合并 ??', () => {
  const script = `
    const data = { byd: { sales: 524.9 }, tesla: null };
    const bydSales = data?.byd?.sales ?? 0;
    const xiaomiSales = data?.xiaomi?.sales ?? 0;
    const teslaName = data?.tesla?.name ?? 'default';
    return { bydSales, xiaomiSales, teslaName };
  `;
  const r = evaluateSafeScript(script);
  assert.ok(Math.abs(r.value.bydSales - 524.9) < 0.01);
  assert.equal(r.value.xiaomiSales, 0);
  assert.equal(r.value.teslaName, 'default');
});

// Scenario 8: Template literals with Chinese
test('R-08: 模板字符串 + 中文 + 数值计算', () => {
  const script = `
    const byd = 524.9;
    const tesla = 193.0;
    const ratio = (byd / tesla).toFixed(2);
    const msg = \`比亚迪是特斯拉的 \${ratio} 倍，差值 \${(byd - tesla).toFixed(1)} 万辆\`;
    return msg;
  `;
  const r = evaluateSafeScript(script);
  assert.ok(typeof r.value === 'string');
  assert.ok(r.value.includes('2.72'));
});

// Scenario 9: typeof undeclared variable (should not throw)
test('R-09: typeof 未声明变量不抛异常', () => {
  const script = `
    const t1 = typeof undeclaredVar;
    const t2 = typeof null;
    const t3 = typeof undefined;
    return { t1, t2, t3 };
  `;
  const r = evaluateSafeScript(script);
  assert.equal(r.value.t1, 'undefined');
  assert.equal(r.value.t2, 'object');
  assert.equal(r.value.t3, 'undefined');
});

// Scenario 10: new Map(), new Set()
test('R-10: new Map / Set 构造器', () => {
  const script = `
    const m = new Map([['a', 1], ['b', 2]]);
    const s = new Set([1, 2, 2, 3]);
    return { mapSize: m.size, setSize: s.size, hasA: m.has('a') };
  `;
  const r = evaluateSafeScript(script);
  assert.equal(r.value.mapSize, 2);
  assert.equal(r.value.setSize, 3);
  assert.equal(r.value.hasA, true);
});

// Scenario 11: Scientific notation numbers (1e6, 1.5e-3)
test('R-11: 科学计数法 1e6 / 1.5e-3', () => {
  const script = `
    const million = 1e6;
    const tiny = 1.5e-3;
    return { million, tiny, product: million * tiny };
  `;
  const r = evaluateSafeScript(script);
  assert.equal(r.value.million, 1000000);
  assert.ok(Math.abs(r.value.tiny - 0.0015) < 1e-10);
  assert.ok(Math.abs(r.value.product - 1500) < 0.001);
});

// Scenario 12: Chained array method calls typical in LLM data viz
test('R-12: 链式数组方法 filter + map + reduce', () => {
  const script = `
    const brands = [
      { name: '比亚迪', sales: 524.9, region: 'CN' },
      { name: '特斯拉', sales: 193.0, region: 'US' },
      { name: '大众', sales: 100.0, region: 'DE' },
      { name: '小鹏', sales: 50.0, region: 'CN' },
    ];
    const cnTotal = brands
      .filter(b => b.region === 'CN')
      .map(b => b.sales)
      .reduce((a, b) => a + b, 0);
    const names = brands.map(b => b.name).join('、');
    return { cnTotal, names };
  `;
  const r = evaluateSafeScript(script);
  assert.ok(Math.abs(r.value.cnTotal - 574.9) < 0.01);
  assert.ok(r.value.names.includes('比亚迪'));
});

test('R-13: 无 new 调用 Array(n).fill(...) 与 new Array(n)', () => {
  const script = `
    const a = Array(4).fill(2);
    const b = new Array(3).fill('x');
    return { a, b, isArr: Array.isArray(a) };
  `;
  const r = evaluateSafeScript(script);
  assert.deepEqual(r.value.a, [2, 2, 2, 2]);
  assert.deepEqual(r.value.b, ['x', 'x', 'x']);
  assert.equal(r.value.isArr, true);
});

test('R-14: Intl.NumberFormat 千分位与比例格式化', () => {
  const script = `
    const fmt = new Intl.NumberFormat('en-US');
    return {
      byd: fmt.format(1323100),
      tesla: Intl.NumberFormat('en-US').format(486532),
    };
  `;
  const r = evaluateSafeScript(script);
  assert.equal(r.value.byd, '1,323,100');
  assert.equal(r.value.tesla, '486,532');
});

test('R-15: 数组与对象解构赋值表达式 [a, b] = [b, a] 与 ({ x, y } = obj)', () => {
  const script = `
    let a = 1, b = 2;
    [a, b] = [b, a];
    let x = 0, y = 0;
    ({ x, y } = { x: 100, y: 200 });
    let head = 0, rest = [];
    [head, ...rest] = [9, 8, 7];
    return { a, b, x, y, head, rest };
  `;
  const r = evaluateSafeScript(script);
  assert.deepEqual(r.value, { a: 2, b: 1, x: 100, y: 200, head: 9, rest: [8, 7] });
});

test('R-16: 宿主全局内置对象完全不可变（防跨请求污染），同时沙箱内派生对象/数组保持正常可写', () => {
  const originalDateNow = Date.now;
  const originalMathRandom = Math.random;
  const originalMathRound = Math.round;

  assert.throws(() => evaluateSafeScript('Date.now = () => 0;'), /安全拦截/);
  assert.throws(() => evaluateSafeScript('Math.random = () => 0.5;'), /安全拦截/);
  assert.throws(() => evaluateSafeScript('delete Math.round;'), /安全拦截/);
  assert.throws(() => evaluateSafeScript('Math.PI++;'), /安全拦截/);
  assert.throws(() => evaluateSafeScript('Object.assign(Math, { random: () => 0 });'), /安全拦截/);
  assert.throws(
    () => evaluateSafeScript('return Object.fromEntries([["__proto__", { pwn: true }]]);'),
    /安全拦截/,
  );

  assert.equal(Date.now, originalDateNow);
  assert.equal(Math.random, originalMathRandom);
  assert.equal(Math.round, originalMathRound);

  // 沙箱内通过 JSON.parse、filter/map 等派生的对象与数组依然可正常就地修改
  const r = evaluateSafeScript(`
    const parsed = JSON.parse('{"a": 1, "__proto__": {"bad": 1}}');
    parsed.b = 2;
    const nums = [1, 2, 3].filter(x => x > 1);
    nums[0] = 20;
    nums.push(4);
    const merged = Object.assign({ init: true }, parsed);
    return { merged, nums, hasProto: Object.hasOwn(parsed, '__proto__') };
  `);
  assert.deepEqual(r.value.merged, { init: true, a: 1, b: 2 });
  assert.deepEqual(r.value.nums, [20, 3, 4]);
  assert.equal(r.value.hasProto, false);
});

test('R-17: 单步超大数组与超大字符串 OOM 安全防线', () => {
  assert.throws(() => evaluateSafeScript('return Array(1e8);'), /安全拦截|上限/);
  assert.throws(() => evaluateSafeScript('return new Array(1e8);'), /安全拦截|上限/);
  assert.throws(() => evaluateSafeScript('return Array.from({ length: 1e8 });'), /安全拦截|上限/);
  assert.throws(() => evaluateSafeScript('return "x".repeat(1e8);'), /安全拦截|上限/);
  assert.throws(() => evaluateSafeScript('return "x".padStart(2000000, "a");'), /安全拦截|上限/);
});
