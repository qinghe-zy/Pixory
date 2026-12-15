const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const rootDir = path.resolve(__dirname, '..');

function loadSiteFaviconModule() {
  return loadTsModule('src/components/common/SiteFaviconBadge.tsx', {
    'react-native': {
      Image: 'Image',
      Platform: { OS: 'android', select: (obj) => obj.android ?? obj.default },
      StyleSheet: {
        hairlineWidth: 0.5,
        create: (styles) => styles,
      },
      Text: 'Text',
      View: 'View',
    },
    '@expo/vector-icons': {
      Ionicons: 'Ionicons',
    },
  });
}

test('resolveSourceSiteIdentity 识别主流中英站点并自动生成多级真实 Favicon 候选链', () => {
  const mod = loadSiteFaviconModule();

  // 1. 无显式 siteIconUrl 时自动推导公开域名 /favicon.ico
  const zhihu = mod.resolveSourceSiteIdentity({
    url: 'https://zhuanlan.zhihu.com/p/123456',
    sourceType: 'web',
  });
  assert.equal(zhihu.siteName, '知乎专栏');
  assert.equal(zhihu.initial, '知');
  assert.deepEqual(zhihu.iconCandidates, [
    'https://zhuanlan.zhihu.com/favicon.ico',
    'https://www.zhihu.com/favicon.ico',
    'https://zhihu.com/favicon.ico',
  ]);

  // 2. 存在显式 siteIconUrl 时置顶优先，其次回退站点根 /favicon.ico
  const weather = mod.resolveSourceSiteIdentity({
    url: 'https://www.weather.com.cn/weather/101191301.shtml',
    siteIconUrl: 'https://www.weather.com.cn/m2/i/favicon.png',
    sourceType: 'web',
  });
  assert.equal(weather.siteName, '中国天气网');
  assert.equal(weather.iconCandidates[0], 'https://www.weather.com.cn/m2/i/favicon.png');
  assert.equal(weather.iconCandidates[1], 'https://www.weather.com.cn/favicon.ico');

  // 3. 微信公众号子域识别
  const wechat = mod.resolveSourceSiteIdentity({
    url: 'https://mp.weixin.qq.com/s/abcdefg',
    sourceType: 'web',
  });
  assert.equal(wechat.siteName, '微信公众号');
  assert.equal(wechat.initial, '微');
});

test('buildSafeFaviconCandidates 严格阻断内网 IP、localhost 与非网页本地来源的外联探测', () => {
  const mod = loadSiteFaviconModule();

  assert.deepEqual(
    mod.buildSafeFaviconCandidates({ url: 'http://localhost:8080/doc', sourceType: 'web' }),
    [],
  );
  assert.deepEqual(
    mod.buildSafeFaviconCandidates({ url: 'http://192.168.1.10/admin', sourceType: 'web' }),
    [],
  );
  assert.deepEqual(
    mod.buildSafeFaviconCandidates({
      url: 'https://intranet.local/wiki',
      siteIconUrl: 'http://127.0.0.1/icon.png',
      sourceType: 'web',
    }),
    [],
  );

  // 本地知识库 / 文档切片不发起网络 Favicon 请求
  const kb = mod.resolveSourceSiteIdentity({
    sourceType: 'knowledge',
    siteName: '角色设定集',
  });
  assert.equal(kb.isWeb, false);
  assert.deepEqual(kb.iconCandidates, []);
});

test('气泡下方资料胶囊与底部双抽屉全链路接入 SiteFaviconBadge 与横滑防误触保护', () => {
  const citationBarSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/agent/AgentCitationBar.tsx'),
    'utf8',
  );
  const sourcesSheetSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/agent/AgentSourcesSheet.tsx'),
    'utf8',
  );
  const searchSheetSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/agent/AgentSearchResultsSheet.tsx'),
    'utf8',
  );
  const clusterSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/ai/SourceFaviconCluster.tsx'),
    'utf8',
  );
  const aiCitationListSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/ai/AiCitationList.tsx'),
    'utf8',
  );

  assert.match(citationBarSrc, /SiteFaviconBadge/);
  assert.match(citationBarSrc, /citations\.length === 1/);
  assert.match(citationBarSrc, /onHorizontalGestureActiveChange/);

  assert.match(sourcesSheetSrc, /SiteFaviconBadge/);
  assert.match(sourcesSheetSrc, /参考资料 \(\$\{citations\.length\}\)/);

  assert.match(searchSheetSrc, /SiteFaviconBadge/);
  assert.match(clusterSrc, /SiteFaviconBadge/);

  assert.match(aiCitationListSrc, /citationPill/);
  assert.doesNotMatch(sourcesSheetSrc, /#[0-9A-Fa-f]{3,8}\b/);
  assert.doesNotMatch(searchSheetSrc, /#[0-9A-Fa-f]{3,8}\b/);
  assert.doesNotMatch(citationBarSrc, /#[0-9A-Fa-f]{3,8}\b/);
});
