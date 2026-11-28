/**
 * Agent 插件配置强类型模型与校验辅助函数（零宿主/UI 依赖）
 */
import { isRecord } from '../../agent-core/kernel/typeGuards';

export interface McpServerEntry {
  id: string;
  name: string;
  url: string;
  transport: 'streamable_http' | 'sse';
  enabled: boolean;
  allowLan: boolean;
  enabledTools: string[];
  pinnedToolsDigest?: string;
}

export function parseMcpServers(raw: unknown): McpServerEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: McpServerEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!id || !name || !url) continue;
    const enabledTools = Array.isArray(item.enabledTools)
      ? item.enabledTools.filter((t: unknown): t is string => typeof t === 'string')
      : [];
    entries.push({
      id,
      name,
      url,
      transport: item.transport === 'sse' ? 'sse' : 'streamable_http',
      enabled: item.enabled !== false,
      allowLan: Boolean(item.allowLan),
      enabledTools,
      ...(typeof item.pinnedToolsDigest === 'string'
        ? { pinnedToolsDigest: item.pinnedToolsDigest }
        : {}),
    });
  }
  return entries;
}

export function validateEndpointUrl(
  rawUrl: string,
  options: { allowHttp?: boolean } = {},
): { valid: true; normalizedUrl: string } | { valid: false; message: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, message: '请输入有效服务地址' };
  }
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'https:') {
      return { valid: true, normalizedUrl: trimmed };
    }
    if (options.allowHttp && protocol === 'http:') {
      return { valid: true, normalizedUrl: trimmed };
    }
    return {
      valid: false,
      message: options.allowHttp ? '仅支持 http:// 或 https:// 协议' : '请使用 https:// 安全连接',
    };
  } catch {
    return { valid: false, message: 'URL 格式不正确' };
  }
}

export function parsePositiveIntConfig(
  value: unknown,
  fallback: number,
): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;
}
