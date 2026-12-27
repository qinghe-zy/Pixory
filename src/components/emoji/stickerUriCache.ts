/**
 * 纯内存表情本地 URI 解析缓存（零宿主依赖，可被 pure TS/Node 测试与引擎层安全引入）
 *
 * 按空间严格隔离（normal / personal）：
 * 1. 记录远程表情 URL -> 本地沙盒 file:// 路径映射（来自已下载扩展包或按需发送缓存）；
 * 2. 支持按 packId 精确注销（卸载扩展包时避免悬空路径）；
 * 3. 记录内置表情 ID -> 本地缓存路径（供旧消息或发送前零网络升级）。
 */

export type StickerSpace = 'normal' | 'personal';

interface LocalStickerCacheEntry {
  localUri: string;
  sourceKey: string;
}

interface SpaceCacheState {
  remoteToLocal: Map<string, LocalStickerCacheEntry>;
  idToLocal: Map<string, string>;
}

const cacheBySpace: Record<StickerSpace, SpaceCacheState> = {
  normal: { remoteToLocal: new Map(), idToLocal: new Map() },
  personal: { remoteToLocal: new Map(), idToLocal: new Map() },
};

function getSpaceState(space: StickerSpace = 'normal'): SpaceCacheState {
  return space === 'personal' ? cacheBySpace.personal : cacheBySpace.normal;
}

export const TRUSTED_STICKER_CDN_PREFIX =
  'https://cdn.jsdelivr.net/gh/Tarikul-Islam-Anik/Animated-Fluent-Emojis@';

export function normalizeStickerUri(uri: string): string {
  return uri.trim();
}

export function isRemoteStickerUri(uri: string | null | undefined): boolean {
  if (!uri) return false;
  return /^https?:\/\//i.test(uri.trim());
}

/**
 * 仅允许官方内置动图 CDN 通过静默落盘自动缓存，阻断任意外部/明文 HTTP 链接写入沙盒
 */
export function isTrustedStickerCdnUri(uri: string | null | undefined): boolean {
  if (!uri) return false;
  const trimmed = uri.trim();
  return trimmed.startsWith(TRUSTED_STICKER_CDN_PREFIX);
}

/**
 * 确定性 32-bit FNV-1a 哈希（零依赖，用于消除非 ASCII 中文名碰撞与冷启动 URL 反查）
 */
export function hashStickerKey(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function computeUrlCacheKey(remoteUri: string): string {
  return `url_${hashStickerKey(normalizeStickerUri(remoteUri))}`;
}

export function computeStickerCacheStem(
  stickerId: string | null | undefined,
  remoteUri?: string
): string {
  const cleanId = (stickerId ?? '').trim();
  if (!cleanId) {
    return remoteUri ? computeUrlCacheKey(remoteUri) : 'sticker_unknown';
  }
  const asciiPrefix = cleanId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const hashSource = remoteUri ? `${cleanId}|${normalizeStickerUri(remoteUri)}` : cleanId;
  const suffix = hashStickerKey(hashSource);
  return asciiPrefix ? `${asciiPrefix}_${suffix}` : `stk_${suffix}`;
}

export function registerRemoteStickerLocalUri(
  space: StickerSpace,
  remoteUri: string,
  localUri: string,
  sourceKey = 'builtin_cache'
): void {
  if (!remoteUri || !localUri || isRemoteStickerUri(localUri)) return;
  const state = getSpaceState(space);
  state.remoteToLocal.set(normalizeStickerUri(remoteUri), {
    localUri,
    sourceKey,
  });
}

export function registerBuiltinStickerLocalUri(
  space: StickerSpace,
  stickerId: string,
  localUri: string
): void {
  if (!stickerId || !localUri || isRemoteStickerUri(localUri)) return;
  getSpaceState(space).idToLocal.set(stickerId, localUri);
}

export function unregisterRemoteStickerLocalUrisBySource(
  space: StickerSpace,
  sourceKey: string
): void {
  const state = getSpaceState(space);
  for (const [remoteUri, entry] of state.remoteToLocal.entries()) {
    if (entry.sourceKey === sourceKey) {
      state.remoteToLocal.delete(remoteUri);
    }
  }
}

export function unregisterRemoteStickerLocalUriByLocalUri(
  space: StickerSpace,
  localUri: string
): void {
  if (!localUri) return;
  const state = getSpaceState(space);
  for (const [remoteUri, entry] of state.remoteToLocal.entries()) {
    if (entry.localUri === localUri) {
      state.remoteToLocal.delete(remoteUri);
    }
  }
  for (const [id, cachedUri] of state.idToLocal.entries()) {
    if (cachedUri === localUri) {
      state.idToLocal.delete(id);
    }
  }
}

export function getCachedBuiltinLocalUri(
  stickerId: string | null | undefined,
  space: StickerSpace = 'normal'
): string | null {
  if (!stickerId) return null;
  return getSpaceState(space).idToLocal.get(stickerId) ?? null;
}

export function resolveLocalStickerUri(
  uri: string,
  space: StickerSpace = 'normal',
  stickerId?: string | null
): string {
  if (!uri) return uri;
  const normalized = normalizeStickerUri(uri);
  if (!isRemoteStickerUri(normalized)) {
    return uri;
  }

  const state = getSpaceState(space);
  const byRemote = state.remoteToLocal.get(normalized);
  if (byRemote?.localUri) {
    return byRemote.localUri;
  }

  if (stickerId) {
    const byRawId = state.idToLocal.get(stickerId);
    if (byRawId) {
      return byRawId;
    }
    const byStem = state.idToLocal.get(computeStickerCacheStem(stickerId, normalized));
    if (byStem) {
      return byStem;
    }
  }

  const byUrlKey = state.idToLocal.get(computeUrlCacheKey(normalized));
  if (byUrlKey) {
    return byUrlKey;
  }

  return uri;
}

export function clearStickerUriCache(space?: StickerSpace): void {
  if (space) {
    const state = getSpaceState(space);
    state.remoteToLocal.clear();
    state.idToLocal.clear();
    return;
  }
  cacheBySpace.normal.remoteToLocal.clear();
  cacheBySpace.normal.idToLocal.clear();
  cacheBySpace.personal.remoteToLocal.clear();
  cacheBySpace.personal.idToLocal.clear();
}
