const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  decodeBase64UrlToUtf8,
  unwrapBingTargetUrl,
  parseBingHtml,
} = loadTsModule('src/plugins/web-search/index.ts');

test('Bing-01: decodeBase64UrlToUtf8 支持 UTF-8 中文与 URL 安全 Base64 还原', () => {
  // 测试 "https://www.zhihu.com/question/441530883" 的 Base64
  const plain = 'https://www.zhihu.com/question/441530883';
  const b64 = Buffer.from(plain, 'utf-8').toString('base64');
  const decoded = decodeBase64UrlToUtf8(b64);
  assert.equal(decoded, plain);

  // 测试包含中文字符的 URL
  const chineseUrl = 'https://baike.baidu.com/item/苏州市/123456';
  const chineseB64 = Buffer.from(chineseUrl, 'utf-8').toString('base64');
  const decodedChinese = decodeBase64UrlToUtf8(chineseB64);
  assert.equal(decodedChinese, chineseUrl);
});

test('Bing-02: unwrapBingTargetUrl 成功还原带有 &amp;、%3D 的 ck/a 跳转链接', () => {
  // 模拟真实 Bing HTML 提取的 rawHref（带 a1 前缀、&amp; 实体以及 %3D 百分号编码）
  const target = 'https://www.zhihu.com/question/441530883';
  const targetB64 = Buffer.from(target, 'utf-8').toString('base64');
  const encodedU = encodeURIComponent(`a1${targetB64}`);
  const rawHref = `https://www.bing.com/ck/a?!&amp;&amp;p=123&amp;u=${encodedU}&amp;ntb=1`;

  const unwrapResult = unwrapBingTargetUrl(rawHref);
  assert.equal(unwrapResult, target);

  // 相对路径测试
  const relativeHref = `/ck/a?u=${encodedU}`;
  assert.equal(unwrapBingTargetUrl(relativeHref), target);

  // 普通正常链接保持原样
  assert.equal(unwrapBingTargetUrl('https://example.com/normal'), 'https://example.com/normal');
  assert.equal(unwrapBingTargetUrl(''), '');
});

test('Bing-03: parseBingHtml 白名单提取 b_algo 并排他识别官方无结果与风控拦截', () => {
  // 1. 包含正常有机结果 + 包含广告节点
  const sampleHtml = `
    <!DOCTYPE html><html><body>
      <ol id="b_results">
        <li class="b_ad"><h3><a href="https://ad.example.com">推广广告</a></h3></li>
        <li class="b_algo">
          <h2><a href="https://www.bing.com/ck/a?u=a1aHR0cHM6Ly9taXN0MDEuY29tL3VwZGF0ZXM=">Mist01 官方动态</a></h2>
          <div class="b_caption"><p>2026年11月23日 · 这是关于 Mist01 伴聊系统的最新动态摘要。</p></div>
        </li>
        <li class="b_algo">
          <h2><a href="https://example.com/article">深度分析</a></h2>
          <p class="b_algoSlug">普通正文分析摘要内容。</p>
        </li>
      </ol>
    </body></html>
  `;
  const parsed = parseBingHtml(sampleHtml, 5);
  assert.equal(parsed.blockedByCaptcha, false);
  assert.equal(parsed.results.length, 2);
  assert.equal(parsed.results[0].title, 'Mist01 官方动态');
  assert.equal(parsed.results[0].url, 'https://mist01.com/updates');
  assert.equal(parsed.results[0].snippet, '这是关于 Mist01 伴聊系统的最新动态摘要。');
  assert.equal(parsed.results[1].url, 'https://example.com/article');

  // 2. 官方明确无结果 (含 b_no)
  const noResultHtml = `<html><body><div class="b_no"><p>没有找到与搜索相关的结果</p></div></body></html>`;
  const parsedNoResult = parseBingHtml(noResultHtml, 5);
  assert.equal(parsedNoResult.blockedByCaptcha, false);
  assert.equal(parsedNoResult.results.length, 0);

  // 3. 既无 b_algo 又无 b_no 的空壳/风控页 -> 必须识别为 blockedByCaptcha: true
  const captchaShellHtml = `<html><head><title>Bing</title></head><body><script>window.location.reload();</script></body></html>`;
  const parsedBlocked = parseBingHtml(captchaShellHtml, 5);
  assert.equal(parsedBlocked.blockedByCaptcha, true);
  assert.equal(parsedBlocked.results.length, 0);
});
