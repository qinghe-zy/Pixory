import type { IntentContext, IntentProbe, ProbeEvaluationOutput } from '../types';

const REALTIME_WEB_PATTERNS = [
  /(?:天气|气温|下雨吗|降温吗|下雪吗)/,
  /(?:今天|今日|明天|后天|最新|近期|实时|当下).{0,10}?(?:天气|气温|温度|下雨吗|降水|降雪|空气质量)/,
  /(?:今天|最新|近期|突发).{0,10}?(?:新闻|头条|热搜|资讯|大事|动态)/,
  /(?:股价|大盘|股票|行情|汇率|金价|油价|指数|涨跌|市值)/,
  /(?:搜一下|搜索|查一下|帮我查|联网查|网上看|百度|谷歌|Google)(?:最新)?/,
  /(?:官网|官方文档|下载地址|购买链接|发布会|最新版本|更新日志)/,
];

export const realtimeWebPatternRule: IntentProbe = {
  id: 'probe:realtime_web',
  name: '实时网络与外部事实探针',
  priority: 30,
  evaluate(query: string, _context: IntentContext): ProbeEvaluationOutput | null {
    const trimmed = query.trim();

    for (const pattern of REALTIME_WEB_PATTERNS) {
      if (pattern.test(trimmed)) {
        return {
          webSearch: {
            score: 85,
            evidence: `命中实时网络检索特征: ${trimmed.slice(0, 30)}`,
          },
        };
      }
    }

    return null;
  },
};
