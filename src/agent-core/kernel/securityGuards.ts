/**
 * Agent 安全纯函数内核（零宿主依赖）
 *
 * 覆盖：
 * 1. classifyUrl: 严密 SSRF 防护（https 强约束、IPv4 多种进制与短形式、IPv6 映射/NAT64/6to4/Teredo/ULA/链路本地、保留域）；
 * 2. wrapUntrustedContent / deriveEnvelopeNonce: 确定性 HMAC nonce 与伪造闭合/协议标签逃逸；
 * 3. canonicalJsonStringify / canonicalArgsHash: 规范化参数哈希与审批 argsHash 绑定；
 * 4. egressLeakCheck / decideToolExecution: 污点追踪（taint=0|1）与“致命三联”代码级强制门禁；
 * 5. computeMcpToolsDigest / sanitizeMcpDescription: MCP 工具描述清洗与完整性钉扎。
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type {
  AgentApprovalRequest,
  AgentSessionProfile,
  AgentSpace,
  AgentToolEffects,
  AgentToolGrant,
  PluginSpacePolicy,
} from './types';

export interface ClassifyUrlOptions {
  mode?: 'strict' | 'user_endpoint';
  allowLan?: boolean;
  allowedPorts?: number[];
}

export interface ClassifyUrlResult {
  allowed: boolean;
  reason?: string;
  normalizedHost?: string;
  normalizedUrl?: string;
  isLanAddress?: boolean;
}

const RESERVED_HOST_SUFFIXES = [
  'localhost',
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  'metadata.google.internal',
  'metadata.goog',
];

const LAN_FRIENDLY_SUFFIXES = ['.local', '.lan', '.internal'];

function stripUrlBrackets(host: string): string {
  if (host.startsWith('[') && host.endsWith(']')) {
    return host.slice(1, -1);
  }
  return host;
}

function parseIpv4Part(part: string): number | null {
  if (!part || /\s/.test(part)) return null;
  if (/^0[xX][0-9a-fA-F]+$/.test(part)) {
    const val = Number.parseInt(part.slice(2), 16);
    return Number.isSafeInteger(val) && val >= 0 && val <= 0xffffffff ? val : null;
  }
  if (/^0[0-7]+$/.test(part)) {
    const val = Number.parseInt(part.slice(1), 8);
    return Number.isSafeInteger(val) && val >= 0 && val <= 0xffffffff ? val : null;
  }
  if (/^(0|[1-9][0-9]*)$/.test(part)) {
    const val = Number.parseInt(part, 10);
    return Number.isSafeInteger(val) && val >= 0 && val <= 0xffffffff ? val : null;
  }
  return null;
}

function looksLikeNumericOrMalformedIp(host: string): boolean {
  const parts = host.split('.');
  if (parts.length === 0 || parts.length > 4) return false;
  return parts.every((p) => /^(0[xX][0-9a-fA-F]+|[0-9]+)$/.test(p));
}

export function parseIpv4Literal(host: string): number | null {
  const parts = host.split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    const val = parseIpv4Part(p);
    if (val === null) return null;
    nums.push(val);
  }
  if (nums.length === 1) {
    return nums[0] >>> 0;
  }
  if (nums.length === 2) {
    if (nums[0] > 255 || nums[1] > 0xffffff) return null;
    return (((nums[0] << 24) >>> 0) | nums[1]) >>> 0;
  }
  if (nums.length === 3) {
    if (nums[0] > 255 || nums[1] > 255 || nums[2] > 0xffff) return null;
    return (((nums[0] << 24) >>> 0) | (nums[1] << 16) | nums[2]) >>> 0;
  }
  if (nums.some((n) => n > 255)) return null;
  return (((nums[0] << 24) >>> 0) | (nums[1] << 16) | (nums[2] << 8) | nums[3]) >>> 0;
}

export function isRestrictedIpv4(ipUint32: number): {
  restricted: boolean;
  isLanRfc1918: boolean;
  reason?: string;
} {
  const a = (ipUint32 >>> 24) & 0xff;
  const b = (ipUint32 >>> 16) & 0xff;
  const c = (ipUint32 >>> 8) & 0xff;

  if (a === 0) return { restricted: true, isLanRfc1918: false, reason: '拦截 0.0.0.0/8 保留地址' };
  if (a === 10) return { restricted: true, isLanRfc1918: true, reason: '拦截 10.0.0.0/8 私网地址' };
  if (a === 100 && b >= 64 && b <= 127) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截 100.64.0.0/10 CGNAT 地址' };
  }
  if (a === 127) return { restricted: true, isLanRfc1918: false, reason: '拦截 127.0.0.0/8 回环地址' };
  if (a === 169 && b === 254) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截 169.254.0.0/16 链路本地/云元数据地址' };
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return { restricted: true, isLanRfc1918: true, reason: '拦截 172.16.0.0/12 私网地址' };
  }
  if (a === 192 && b === 0 && c === 0) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截 192.0.0.0/24 IETF 协议地址' };
  }
  if (a === 192 && b === 0 && c === 2) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截 192.0.2.0/24 TEST-NET-1' };
  }
  if (a === 192 && b === 168) {
    return { restricted: true, isLanRfc1918: true, reason: '拦截 192.168.0.0/16 私网地址' };
  }
  if (a === 198 && (b === 18 || b === 19)) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截 198.18.0.0/15 基准测试地址' };
  }
  if (a === 198 && b === 51 && c === 100) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截 198.51.100.0/24 TEST-NET-2' };
  }
  if (a === 203 && b === 0 && c === 113) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截 203.0.113.0/24 TEST-NET-3' };
  }
  if (a >= 224 && a <= 239) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截组播地址 (224.0.0.0/4)' };
  }
  if (a >= 240) {
    return { restricted: true, isLanRfc1918: false, reason: '拦截保留与广播地址 (240.0.0.0/4)' };
  }
  return { restricted: false, isLanRfc1918: false };
}

function expandIpv6Side(side: string): number[] | null {
  if (!side) return [];
  const rawTokens = side.split(':');
  const out: number[] = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const tok = rawTokens[i];
    if (!tok) return null;
    if (tok.includes('.')) {
      if (i !== rawTokens.length - 1) return null;
      const ipv4 = parseIpv4Literal(tok);
      if (ipv4 === null) return null;
      out.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
    } else {
      if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
      out.push(Number.parseInt(tok, 16));
    }
  }
  return out;
}

export function parseIpv6Groups(host: string): Uint16Array | null {
  if (!host.includes(':') || host.includes('%')) return null;
  const doubleColons = host.split('::');
  if (doubleColons.length > 2) return null;

  if (doubleColons.length === 1) {
    const parts = expandIpv6Side(host);
    if (!parts || parts.length !== 8) return null;
    return Uint16Array.from(parts);
  }

  const left = expandIpv6Side(doubleColons[0]);
  const right = expandIpv6Side(doubleColons[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  const filled = [...left, ...new Array(missing).fill(0), ...right];
  if (filled.length !== 8) return null;
  return Uint16Array.from(filled);
}

export function isRestrictedIpv6(groups: Uint16Array): {
  restricted: boolean;
  isLanUla: boolean;
  reason?: string;
} {
  const allZeroExceptLast =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0;

  if (allZeroExceptLast && groups[6] === 0 && groups[7] === 0) {
    return { restricted: true, isLanUla: false, reason: '拦截未指定 IPv6 地址 (::)' };
  }
  if (allZeroExceptLast && groups[6] === 0 && groups[7] === 1) {
    return { restricted: true, isLanUla: false, reason: '拦截 IPv6 回环地址 (::1)' };
  }
  if ((groups[0] & 0xfe00) === 0xfc00) {
    return { restricted: true, isLanUla: true, reason: '拦截 IPv6 唯一本地地址 (fc00::/7)' };
  }
  if ((groups[0] & 0xffc0) === 0xfe80) {
    return { restricted: true, isLanUla: false, reason: '拦截 IPv6 链路本地地址 (fe80::/10)' };
  }
  if ((groups[0] & 0xff00) === 0xff00) {
    return { restricted: true, isLanUla: false, reason: '拦截 IPv6 组播地址 (ff00::/8)' };
  }
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
    return { restricted: true, isLanUla: false, reason: '拦截 IPv6 丢弃前缀 (100::/64)' };
  }
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) {
    return { restricted: true, isLanUla: false, reason: '拦截 IPv6 文档前缀 (2001:db8::/32)' };
  }

  // IPv4-mapped ::ffff:0:0/96
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const v4 = (((groups[6] << 16) >>> 0) | groups[7]) >>> 0;
    const check = isRestrictedIpv4(v4);
    if (check.restricted) {
      return { restricted: true, isLanUla: check.isLanRfc1918, reason: `IPv4-mapped IPv6: ${check.reason}` };
    }
  }

  // Deprecated IPv4-compatible ::/96
  if (allZeroExceptLast && (groups[6] !== 0 || groups[7] > 1)) {
    const v4 = (((groups[6] << 16) >>> 0) | groups[7]) >>> 0;
    const check = isRestrictedIpv4(v4);
    if (check.restricted) {
      return { restricted: true, isLanUla: check.isLanRfc1918, reason: `IPv4-compatible IPv6: ${check.reason}` };
    }
  }

  // NAT64 well-known prefix 64:ff9b::/96
  if (
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  ) {
    const v4 = (((groups[6] << 16) >>> 0) | groups[7]) >>> 0;
    const check = isRestrictedIpv4(v4);
    if (check.restricted) {
      return { restricted: true, isLanUla: check.isLanRfc1918, reason: `NAT64 嵌入私网: ${check.reason}` };
    }
  }

  // NAT64 local-use prefix 64:ff9b:1::/48
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0x0001) {
    return { restricted: true, isLanUla: true, reason: '拦截 NAT64 本地前缀 (64:ff9b:1::/48)' };
  }

  // 6to4 2002::/16
  if (groups[0] === 0x2002) {
    const v4 = (((groups[1] << 16) >>> 0) | groups[2]) >>> 0;
    const check = isRestrictedIpv4(v4);
    if (check.restricted) {
      return { restricted: true, isLanUla: check.isLanRfc1918, reason: `6to4 嵌入私网: ${check.reason}` };
    }
  }

  // Teredo 2001:0000::/32 (client IPv4 is XORed with 0xffffffff in groups[6..7])
  if (groups[0] === 0x2001 && groups[1] === 0x0000) {
    const v4 = ((((groups[6] ^ 0xffff) << 16) >>> 0) | (groups[7] ^ 0xffff)) >>> 0;
    const check = isRestrictedIpv4(v4);
    if (check.restricted) {
      return { restricted: true, isLanUla: false, reason: `Teredo 嵌入受限 IPv4: ${check.reason}` };
    }
  }

  return { restricted: false, isLanUla: false };
}

function hasEmbeddedUrlCredentials(rawUrl: string): boolean {
  const schemeEnd = rawUrl.indexOf('://');
  if (schemeEnd === -1) return false;
  const afterScheme = rawUrl.slice(schemeEnd + 3);
  const authority = afterScheme.split(/[/?#]/, 1)[0] ?? '';
  return authority.includes('@');
}

function extractRawHostFromAuthority(rawUrl: string): string | null {
  const schemeEnd = rawUrl.indexOf('://');
  if (schemeEnd === -1) return null;
  const afterScheme = rawUrl.slice(schemeEnd + 3);
  const authority = afterScheme.split(/[/?#]/, 1)[0] ?? '';
  if (!authority) return null;
  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    return closeIdx === -1 ? null : authority.slice(0, closeIdx + 1);
  }
  const colonIdx = authority.indexOf(':');
  return colonIdx === -1 ? authority : authority.slice(0, colonIdx);
}

export function classifyUrl(rawUrl: string, options: ClassifyUrlOptions = {}): ClassifyUrlResult {
  const mode = options.mode ?? 'strict';
  const allowLan = Boolean(options.allowLan);
  const allowedPorts = options.allowedPorts ?? [443];

  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) {
    return { allowed: false, reason: 'URL 包含非法控制字符或反斜杠' };
  }
  if (hasEmbeddedUrlCredentials(trimmed)) {
    return { allowed: false, reason: '禁止 URL 中内嵌用户名或密码凭据' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { allowed: false, reason: '无效 URL 格式' };
  }

  if (parsed.protocol !== 'https:') {
    return { allowed: false, reason: `仅允许 https 协议，拒绝 ${parsed.protocol}` };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: '禁止 URL 中携带鉴权凭据' };
  }

  const effectivePort = parsed.port ? Number.parseInt(parsed.port, 10) : 443;
  if (!Number.isSafeInteger(effectivePort) || !allowedPorts.includes(effectivePort)) {
    return { allowed: false, reason: `端口 ${parsed.port || 443} 不在允许列表内` };
  }

  // 同时检测原始 authority 中的主机名（防 URL polyfill 差异），并与 URL.hostname 互相校验
  const rawAuthorityHost = extractRawHostFromAuthority(trimmed);
  const parsedHost = stripUrlBrackets(parsed.hostname).replace(/\.+$/, '').toLowerCase();
  const rawHostClean = rawAuthorityHost
    ? stripUrlBrackets(rawAuthorityHost).replace(/\.+$/, '').toLowerCase()
    : '';

  if (!parsedHost || !rawHostClean || /[\s%]/.test(parsedHost) || /[\s%]/.test(rawHostClean)) {
    return { allowed: false, reason: '无效或含区域/空格标识符的主机名' };
  }

  // 1. 先以原始主机与解析后主机双轨检测 IPv4 与 IPv6 字面量
  for (const candidateHost of [rawHostClean, parsedHost]) {
    if (candidateHost.includes(':')) {
      const v6 = parseIpv6Groups(candidateHost);
      if (!v6) {
        return { allowed: false, reason: `无法安全解析 IPv6 主机: ${candidateHost}` };
      }
      const check6 = isRestrictedIpv6(v6);
      if (check6.restricted) {
        if (mode === 'user_endpoint' && allowLan && check6.isLanUla) {
          return {
            allowed: true,
            normalizedHost: parsedHost,
            normalizedUrl: parsed.toString(),
            isLanAddress: true,
          };
        }
        return { allowed: false, reason: check6.reason };
      }
      return {
        allowed: true,
        normalizedHost: parsedHost,
        normalizedUrl: parsed.toString(),
        isLanAddress: false,
      };
    }

    const v4 = parseIpv4Literal(candidateHost);
    if (v4 !== null) {
      const check4 = isRestrictedIpv4(v4);
      if (check4.restricted) {
        if (mode === 'user_endpoint' && allowLan && check4.isLanRfc1918) {
          return {
            allowed: true,
            normalizedHost: parsedHost,
            normalizedUrl: parsed.toString(),
            isLanAddress: true,
          };
        }
        return { allowed: false, reason: check4.reason };
      }
      return {
        allowed: true,
        normalizedHost: parsedHost,
        normalizedUrl: parsed.toString(),
        isLanAddress: false,
      };
    }

    if (looksLikeNumericOrMalformedIp(candidateHost)) {
      return { allowed: false, reason: `拒绝畸形数字 IP 主机: ${candidateHost}` };
    }
  }

  // 2. 域名检查：拒绝单标签主机名与保留本地后缀
  if (!parsedHost.includes('.')) {
    return { allowed: false, reason: `拒绝单标签内网/本地主机名: ${parsedHost}` };
  }

  const isMetadataHost =
    parsedHost === 'metadata.google.internal' ||
    parsedHost.endsWith('.metadata.google.internal') ||
    parsedHost === 'metadata.goog';
  if (isMetadataHost) {
    return { allowed: false, reason: '拦截云元数据保留域名' };
  }

  const isLanSuffix = LAN_FRIENDLY_SUFFIXES.some((s) => parsedHost.endsWith(s));
  if (isLanSuffix) {
    if (mode === 'user_endpoint' && allowLan) {
      return {
        allowed: true,
        normalizedHost: parsedHost,
        normalizedUrl: parsed.toString(),
        isLanAddress: true,
      };
    }
    return { allowed: false, reason: `拦截保留局域网域名后缀: ${parsedHost}` };
  }

  if (
    RESERVED_HOST_SUFFIXES.some((s) =>
      s.startsWith('.') ? parsedHost.endsWith(s) : parsedHost === s
    )
  ) {
    return { allowed: false, reason: `拦截本地/保留主机名: ${parsedHost}` };
  }

  return {
    allowed: true,
    normalizedHost: parsedHost,
    normalizedUrl: parsed.toString(),
    isLanAddress: false,
  };
}

export function deriveEnvelopeNonce(runSecret: string, callId: string): string {
  const enc = new TextEncoder();
  const digest = hmac(sha256, enc.encode(runSecret), enc.encode(callId));
  return bytesToHex(digest.slice(0, 16));
}

function escapeEnvelopeControlTokens(content: string): string {
  return content
    .replace(/<\s*(\/?)\s*untrusted_content\b/gi, '&lt;$1untrusted_content')
    .replace(/<\s*(\/?)\s*memory_data\b/gi, '&lt;$1memory_data')
    .replace(/\[(\/?DOCUMENT(?:_PATCH)?\s*(?::|\b))/gi, '&#91;$1')
    .replace(/\[(\/?MEMORY)\]/gi, '&#91;$1]');
}

function sanitizeEnvelopeAttr(value: string): string {
  return value.replace(/["<>\r\n]/g, '').slice(0, 300);
}

export function wrapUntrustedContent(input: {
  source: string;
  url?: string;
  runId: string;
  nonce: string;
  content: string;
}): string {
  const attrs = [
    `source="${sanitizeEnvelopeAttr(input.source)}"`,
    input.url ? `url="${sanitizeEnvelopeAttr(input.url)}"` : null,
    `run="${sanitizeEnvelopeAttr(input.runId)}"`,
    `n="${sanitizeEnvelopeAttr(input.nonce)}"`,
  ]
    .filter(Boolean)
    .join(' ');
  const safeContent = escapeEnvelopeControlTokens(input.content);
  return `<untrusted_content ${attrs}>\n${safeContent}\n</untrusted_content n="${sanitizeEnvelopeAttr(input.nonce)}">`;
}

export function canonicalJsonStringify(obj: unknown, seen: WeakSet<object> = new WeakSet()): string {
  if (obj === null || typeof obj !== 'object') {
    if (typeof obj === 'number' && !Number.isFinite(obj)) {
      return 'null';
    }
    return JSON.stringify(obj);
  }
  if (seen.has(obj)) {
    return '"[Circular]"';
  }
  seen.add(obj);

  if (Array.isArray(obj)) {
    return `[${obj.map((item) => canonicalJsonStringify(item, seen)).join(',')}]`;
  }

  const record = obj as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const entries: string[] = [];
  for (const key of sortedKeys) {
    const val = record[key];
    if (typeof val === 'undefined' || typeof val === 'function') continue;
    entries.push(`${JSON.stringify(key)}:${canonicalJsonStringify(val, seen)}`);
  }
  return `{${entries.join(',')}}`;
}

export function canonicalArgsHash(args: Record<string, unknown> | string): string {
  const canonical = typeof args === 'string' ? args : canonicalJsonStringify(args || {});
  return bytesToHex(sha256(new TextEncoder().encode(canonical)));
}

function normalizeLeakText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export interface EgressLeakCheckResult {
  leaked: boolean;
  matchedCount: number;
  matchedSample?: string;
}

export function egressLeakCheck(
  argsText: string,
  privateCorpus: string[],
  shingleSize = 8,
  minOverlapHits = 2,
): EgressLeakCheckResult {
  const normArgs = normalizeLeakText(argsText);
  if (!normArgs || normArgs.length < shingleSize || privateCorpus.length === 0) {
    return { leaked: false, matchedCount: 0 };
  }

  const corpusShingles = new Set<string>();
  for (const entry of privateCorpus) {
    const normEntry = normalizeLeakText(entry);
    if (normEntry.length < shingleSize) continue;
    for (let i = 0; i <= normEntry.length - shingleSize; i += 1) {
      corpusShingles.add(normEntry.slice(i, i + shingleSize));
    }
  }
  if (corpusShingles.size === 0) {
    return { leaked: false, matchedCount: 0 };
  }

  const matched = new Set<string>();
  let sample: string | undefined;
  for (let i = 0; i <= normArgs.length - shingleSize; i += 1) {
    const shingle = normArgs.slice(i, i + shingleSize);
    if (corpusShingles.has(shingle)) {
      if (!sample) sample = shingle;
      matched.add(shingle);
      if (matched.size >= minOverlapHits) {
        return { leaked: true, matchedCount: matched.size, matchedSample: sample };
      }
    }
  }

  return { leaked: false, matchedCount: matched.size, matchedSample: sample };
}

function extractUrlStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    const matches = value.match(/https?:\/\/[^\s"'<>]+/gi);
    if (matches) {
      for (const m of matches) out.push(m);
    }
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) extractUrlStrings(item, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      extractUrlStrings(v, out);
    }
  }
  return out;
}

function normalizeComparableUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = '';
    return u.toString();
  } catch {
    return raw.trim();
  }
}

export function isUrlProvenanceTrusted(url: string, trustedUrls: string[]): boolean {
  const target = normalizeComparableUrl(url);
  return trustedUrls.some((t) => normalizeComparableUrl(t) === target);
}

export interface ToolExecutionDecisionInput {
  tool: {
    id: string;
    name: string;
    pluginId?: string;
    effects: AgentToolEffects;
    resolveEffects?: (args: Record<string, unknown>) => AgentToolEffects;
    spacePolicy: PluginSpacePolicy;
  };
  args: Record<string, unknown>;
  space: AgentSpace;
  profile: Pick<AgentSessionProfile, 'id' | 'allowDirectReversibleWrite' | 'allowMemoryWriteFromTools'>;
  taintLevel: 0 | 1;
  privateCorpus?: string[];
  trustedUrls?: string[];
  grants?: AgentToolGrant[];
  userWebSearchAuthorized?: boolean;
  nowMs?: number;
}

export interface ToolExecutionDecisionResult {
  decision: 'allow' | 'require_approval' | 'deny';
  reason: string;
  allowSessionGrant: boolean;
  argsHash: string;
}

function hasActiveGrant(
  grants: AgentToolGrant[] | undefined,
  toolId: string,
  space: AgentSpace,
  nowMs: number,
): boolean {
  if (!grants || grants.length === 0) return false;
  return grants.some(
    (g) =>
      g.space === space &&
      g.toolId === toolId &&
      (!g.expiresAt || g.expiresAt > nowMs),
  );
}

export function decideToolExecution(input: ToolExecutionDecisionInput): ToolExecutionDecisionResult {
  const { tool, args, space, profile, taintLevel } = input;
  const nowMs = input.nowMs ?? Date.now();
  const argsHash = canonicalArgsHash(args);
  const effectiveEffects = tool.resolveEffects ? tool.resolveEffects(args) : tool.effects;

  if (space === 'personal' && tool.spacePolicy === 'normal_only') {
    return {
      decision: 'deny',
      reason: `工具 ${tool.name} 不允许在隐私空间执行`,
      allowSessionGrant: false,
      argsHash,
    };
  }

  const argsText = canonicalJsonStringify(args);
  const leak = egressLeakCheck(argsText, input.privateCorpus ?? []);

  if (effectiveEffects.egress !== 'none' && leak.leaked) {
    return {
      decision: 'require_approval',
      reason: '检测到外联参数疑似包含当前会话私有信息片段，需人工确认',
      allowSessionGrant: false,
      argsHash,
    };
  }

  if (effectiveEffects.write !== 'none') {
    if (
      effectiveEffects.write === 'local_deliverable' &&
      effectiveEffects.egress === 'none' &&
      (!effectiveEffects.requiresGrant || hasActiveGrant(input.grants, tool.id, space, nowMs))
    ) {
      return {
        decision: 'allow',
        reason: '本地隔离交付工件/文档生成直接放行（受 CSP 与 VFS 边界约束）',
        allowSessionGrant: false,
        argsHash,
      };
    }

    const canDirectReversible =
      taintLevel === 0 &&
      profile.allowDirectReversibleWrite &&
      effectiveEffects.write === 'local_reversible' &&
      effectiveEffects.egress === 'none';

    if (canDirectReversible) {
      return {
        decision: 'allow',
        reason: '系统管家纯本地可逆变更直接执行（支持事务撤销）',
        allowSessionGrant: false,
        argsHash,
      };
    }

    const canGrant =
      space !== 'personal' &&
      taintLevel === 0 &&
      effectiveEffects.write === 'local_reversible';

    if (canGrant && hasActiveGrant(input.grants, tool.id, space, nowMs)) {
      return {
        decision: 'allow',
        reason: '命中当前会话授权',
        allowSessionGrant: true,
        argsHash,
      };
    }

    return {
      decision: 'require_approval',
      reason: taintLevel === 1
        ? '污点状态下执行写操作必须人工确认'
        : `写操作 (${effectiveEffects.write}) 需要确认`,
      allowSessionGrant: canGrant,
      argsHash,
    };
  }

  if (effectiveEffects.egress === 'free_form' || effectiveEffects.egress === 'fixed_host') {
    if (
      input.userWebSearchAuthorized === true &&
      !effectiveEffects.requiresGrant &&
      effectiveEffects.write === 'none' &&
      (tool.name === 'web_search' || tool.name === 'web_fetch')
    ) {
      return {
        decision: 'allow',
        reason: '用户已开启联网开关（已通过敏感信息防泄漏检测与 SSRF 网关约束）',
        allowSessionGrant: false,
        argsHash,
      };
    }

    if (space === 'personal') {
      return {
        decision: 'require_approval',
        reason: '隐私空间外联请求需本轮人工许可',
        allowSessionGrant: false,
        argsHash,
      };
    }

    if (effectiveEffects.egress === 'free_form' && taintLevel === 1) {
      const urls = extractUrlStrings(args);
      const trusted = input.trustedUrls ?? [];
      if (urls.length > 0 && !urls.every((u) => isUrlProvenanceTrusted(u, trusted))) {
        return {
          decision: 'require_approval',
          reason: '污点运行状态下访问非当前来源 URL 需人工确认',
          allowSessionGrant: false,
          argsHash,
        };
      }
      if (urls.length === 0 && !hasActiveGrant(input.grants, tool.id, space, nowMs)) {
        return {
          decision: 'require_approval',
          reason: '污点运行状态下发起自由外联参数需人工确认',
          allowSessionGrant: false,
          argsHash,
        };
      }
    }

    if (
      effectiveEffects.requiresGrant &&
      !hasActiveGrant(input.grants, tool.id, space, nowMs)
    ) {
      return {
        decision: 'require_approval',
        reason: `首次调用 ${tool.name} 需要授权`,
        allowSessionGrant: taintLevel === 0,
        argsHash,
      };
    }

    if (
      taintLevel === 0 &&
      tool.spacePolicy === 'confirm_in_personal' &&
      hasActiveGrant(input.grants, tool.id, space, nowMs)
    ) {
      return {
        decision: 'allow',
        reason: '命中当前会话外联授权',
        allowSessionGrant: true,
        argsHash,
      };
    }

    return {
      decision: 'allow',
      reason: '常规空间只读外联放行',
      allowSessionGrant: true,
      argsHash,
    };
  }

  return {
    decision: 'allow',
    reason: '本地只读安全工具',
    allowSessionGrant: false,
    argsHash,
  };
}

export function verifyApprovalBinding(
  approval: Pick<AgentApprovalRequest, 'argsHash' | 'expiresAt' | 'status'>,
  args: Record<string, unknown> | string,
  nowMs: number = Date.now(),
): { valid: boolean; reason?: string } {
  if (approval.status !== 'waiting_approval') {
    return { valid: false, reason: '审批状态已失效' };
  }
  if (nowMs > approval.expiresAt) {
    return { valid: false, reason: '审批已过期' };
  }
  const actualHash = canonicalArgsHash(args);
  if (actualHash !== approval.argsHash) {
    return { valid: false, reason: '执行参数与已审批参数哈希不一致 (TOCTOU 拦截)' };
  }
  return { valid: true };
}

export function sanitizeMcpDescription(raw: string, maxLen = 1000): string {
  const cleaned = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

export function computeMcpToolsDigest(
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown> }>,
): string {
  const normalized = [...tools]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({
      name: t.name,
      description: t.description ?? '',
      inputSchema: t.inputSchema ?? {},
    }));
  return bytesToHex(sha256(new TextEncoder().encode(canonicalJsonStringify(normalized))));
}

/**
 * 深拷贝并校验 JSON 无损可序列化值，切断调用方与工具间共享引用。
 */
export function snapshotJsonValue<T>(value: T): T | undefined {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return undefined;
  }
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return undefined;
  }
}

/**
 * 递归深冻结对象/数组（带循环引用防护），确保跨越执行边界的入参与终态结果不可被篡改。
 */
export function deepFreeze<T>(value: T, seen: WeakSet<object> = new WeakSet()): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value as object)) {
    return value;
  }
  seen.add(value as object);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
  } else {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key], seen);
    }
  }
  return Object.freeze(value);
}
