/**
 * 表情本地文件缓存与缩略图生成服务
 *
 * 职责：
 * 1. 按空间隔离（normal / personal）管理内置表情按需落盘缓存 (sticker_packs/builtin_cache/)；
 * 2. 为下载的高清 APNG 表情生成 96x96 静态 WebP 缩略图，避免选择器多路解码卡顿；
 * 3. 兼容旧版已下载但缺少独立缩略图的扩展包，后台低优先级安全补全；
 * 4. 在隐私空间锁定时自动清空内存索引。
 */

import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import type { PixorySpace } from '../../database';
import {
  ensureAppDirectories,
  ensureLocalDirectory,
  getStickerPacksDir,
  joinStoragePath,
} from '../../services/fileStorageService';
import { registerPersonalSessionCleanup } from '../../services/personalSessionCleanup';
import { clearCustomStickers } from './StickerSemanticResolver';
import { clearRecentEmojiMemoryCache } from './recentEmojiService';
import {
  clearStickerUriCache,
  computeStickerCacheStem,
  computeUrlCacheKey,
  isTrustedStickerCdnUri,
  registerBuiltinStickerLocalUri,
  registerRemoteStickerLocalUri,
} from './stickerUriCache';

const BUILTIN_CACHE_DIR_NAME = 'builtin_cache';
const THUMB_SIZE = 96;
const THUMB_COMPRESS = 0.82;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 25000;

const hydratedBuiltinCacheSpaces = new Set<PixorySpace>();
const inFlightCacheDownloads = new Set<string>();
const inFlightThumbBackfills = new Set<string>();
const failedThumbIdsBySpace: Record<PixorySpace, Set<string>> = {
  normal: new Set(),
  personal: new Set(),
};
const spaceCacheEpochs: Record<PixorySpace, number> = {
  normal: 0,
  personal: 0,
};
const packEpochs = new Map<string, number>();

let thumbQueueChain: Promise<void> = Promise.resolve();

export function getSpaceCacheEpoch(space: PixorySpace = 'normal'): number {
  return space === 'personal' ? spaceCacheEpochs.personal : spaceCacheEpochs.normal;
}

export function bumpSpaceCacheEpoch(space: PixorySpace = 'normal'): number {
  const key: PixorySpace = space === 'personal' ? 'personal' : 'normal';
  spaceCacheEpochs[key] += 1;
  return spaceCacheEpochs[key];
}

export function getPackEpoch(space: PixorySpace, packId: string): number {
  return packEpochs.get(`${space}:${packId}`) ?? 0;
}

export function bumpPackEpoch(space: PixorySpace, packId: string): number {
  const key = `${space}:${packId}`;
  const next = (packEpochs.get(key) ?? 0) + 1;
  packEpochs.set(key, next);
  return next;
}

export function isThumbBackfillFailed(space: PixorySpace, stickerId: string): boolean {
  return (space === 'personal' ? failedThumbIdsBySpace.personal : failedThumbIdsBySpace.normal).has(
    stickerId
  );
}

export function markThumbBackfillFailed(space: PixorySpace, stickerId: string): void {
  (space === 'personal' ? failedThumbIdsBySpace.personal : failedThumbIdsBySpace.normal).add(
    stickerId
  );
}

export function clearThumbBackfillFailuresForIds(space: PixorySpace, stickerIds: string[]): void {
  const set = space === 'personal' ? failedThumbIdsBySpace.personal : failedThumbIdsBySpace.normal;
  for (const id of stickerIds) {
    set.delete(id);
  }
}

/**
 * 串行缩略图解码队列：并发下载时限制同时至多 1 路 APNG->WebP 转换，防低端机 OOM
 */
export function runWithThumbnailLock<T>(task: () => Promise<T>): Promise<T> {
  const next = thumbQueueChain.then(task, task);
  thumbQueueChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

registerPersonalSessionCleanup('stickerLocalCache', () => {
  bumpSpaceCacheEpoch('personal');
  clearStickerUriCache('personal');
  clearCustomStickers('personal');
  clearRecentEmojiMemoryCache('personal');
  hydratedBuiltinCacheSpaces.delete('personal');
  failedThumbIdsBySpace.personal.clear();
});

export function getBuiltinCacheDir(space: PixorySpace = 'normal'): string {
  return joinStoragePath(getStickerPacksDir(space), BUILTIN_CACHE_DIR_NAME);
}

/**
 * 规范化扩展包目录内文件路径，杜绝双斜杠
 */
export function buildPackDirUri(space: PixorySpace, packId: string): string {
  return joinStoragePath(getStickerPacksDir(space), packId);
}

export function buildPackFileUri(space: PixorySpace, packId: string, filename: string): string {
  return joinStoragePath(buildPackDirUri(space, packId), filename);
}

/**
 * 带超时取消与临时文件原子替换的下载原语，防止中断产生半截损坏文件或套接字泄漏
 */
export async function downloadFileAtomically(
  remoteUri: string,
  targetLocalUri: string,
  timeoutMs: number = DEFAULT_DOWNLOAD_TIMEOUT_MS
): Promise<boolean> {
  const tmpUri = `${targetLocalUri}.tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const resumable = FileSystem.createDownloadResumable(remoteUri, tmpUri);
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  try {
    const downloadPromise = resumable.downloadAsync().catch(() => null);
    const timeoutPromise = new Promise<null>((resolve) => {
      timerId = setTimeout(() => {
        timedOut = true;
        void resumable.cancelAsync().catch(() => {});
        resolve(null);
      }, timeoutMs);
    });

    const result = await Promise.race([downloadPromise, timeoutPromise]);
    if (timedOut || !result || result.status !== 200) {
      return false;
    }

    const stat = await FileSystem.getInfoAsync(tmpUri);
    if (!stat.exists || (stat.size ?? 0) <= 100) {
      return false;
    }

    await FileSystem.deleteAsync(targetLocalUri, { idempotent: true }).catch(() => {});
    await FileSystem.moveAsync({ from: tmpUri, to: targetLocalUri });
    return true;
  } catch {
    return false;
  } finally {
    if (timerId) {
      clearTimeout(timerId);
    }
    await FileSystem.deleteAsync(tmpUri, { idempotent: true }).catch(() => {});
  }
}

/**
 * 为本地表情图片原子生成 96x96 静态 WebP 缩略图（失败时优雅回退原文件 URI）
 */
export async function generateStickerThumbnail(
  sourceLocalUri: string,
  targetThumbUri: string
): Promise<string> {
  const tmpThumbUri = `${targetThumbUri}.tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let manipulatorCacheUri: string | null = null;
  try {
    const sourceInfo = await FileSystem.getInfoAsync(sourceLocalUri);
    if (!sourceInfo.exists || (sourceInfo.size ?? 0) <= 100) {
      return sourceLocalUri;
    }

    const existing = await FileSystem.getInfoAsync(targetThumbUri);
    if (existing.exists && (existing.size ?? 0) > 64) {
      return targetThumbUri;
    }

    const result = await ImageManipulator.manipulateAsync(
      sourceLocalUri,
      [{ resize: { width: THUMB_SIZE, height: THUMB_SIZE } }],
      { compress: THUMB_COMPRESS, format: ImageManipulator.SaveFormat.WEBP }
    );

    if (!result.uri) {
      return sourceLocalUri;
    }

    if (result.uri.includes('/cache/')) {
      manipulatorCacheUri = result.uri;
    }

    if (result.uri !== targetThumbUri) {
      await FileSystem.copyAsync({
        from: result.uri,
        to: tmpThumbUri,
      });
      const tmpStat = await FileSystem.getInfoAsync(tmpThumbUri);
      if (!tmpStat.exists || (tmpStat.size ?? 0) <= 64) {
        return sourceLocalUri;
      }
      await FileSystem.deleteAsync(targetThumbUri, { idempotent: true }).catch(() => {});
      await FileSystem.moveAsync({ from: tmpThumbUri, to: targetThumbUri });
      return targetThumbUri;
    }

    return result.uri;
  } catch {
    return sourceLocalUri;
  } finally {
    await FileSystem.deleteAsync(tmpThumbUri, { idempotent: true }).catch(() => {});
    if (manipulatorCacheUri) {
      void FileSystem.deleteAsync(manipulatorCacheUri, { idempotent: true }).catch(() => {});
    }
  }
}

/**
 * 冷启动扫描已缓存的内置动态表情，填充纯内存映射
 */
export async function hydrateBuiltinStickerCache(space: PixorySpace = 'normal'): Promise<void> {
  if (hydratedBuiltinCacheSpaces.has(space)) return;
  hydratedBuiltinCacheSpaces.add(space);

  try {
    const cacheDir = getBuiltinCacheDir(space);
    const info = await FileSystem.getInfoAsync(cacheDir);
    if (!info.exists || !info.isDirectory) return;

    const entries = await FileSystem.readDirectoryAsync(cacheDir);
    for (const entry of entries) {
      if (!entry.endsWith('.png') || entry.includes('..')) continue;
      const stickerId = entry.slice(0, -4);
      const localUri = joinStoragePath(cacheDir, entry);
      registerBuiltinStickerLocalUri(space, stickerId, localUri);
    }
  } catch {
    hydratedBuiltinCacheSpaces.delete(space);
  }
}

/**
 * 按需将官方 CDN 的远程内置动图静默缓存到本地沙盒（域名白名单 + 哈希防撞 + 原子写盘 + 空间严格隔离）
 * 仅在发送或气泡首次展示远程表情时异步触发，绝不阻塞 UI。
 */
export function cacheRemoteStickerLocally(
  stickerId: string | null | undefined,
  remoteUri: string,
  space: PixorySpace = 'normal'
): void {
  if (!isTrustedStickerCdnUri(remoteUri)) return;
  const stem = stickerId
    ? computeStickerCacheStem(stickerId, remoteUri)
    : computeUrlCacheKey(remoteUri);
  const flightKey = `${space}:${stem}`;
  if (inFlightCacheDownloads.has(flightKey)) return;

  const startEpoch = getSpaceCacheEpoch(space);
  inFlightCacheDownloads.add(flightKey);
  void (async () => {
    try {
      await ensureAppDirectories(space);
      if (getSpaceCacheEpoch(space) !== startEpoch) return;

      const cacheDir = getBuiltinCacheDir(space);
      await ensureLocalDirectory(cacheDir);
      const localUri = joinStoragePath(cacheDir, `${stem}.png`);

      const stat = await FileSystem.getInfoAsync(localUri);
      if (stat.exists && (stat.size ?? 0) > 100) {
        if (getSpaceCacheEpoch(space) !== startEpoch) return;
        registerBuiltinStickerLocalUri(space, stem, localUri);
        if (stickerId) registerBuiltinStickerLocalUri(space, stickerId, localUri);
        registerRemoteStickerLocalUri(space, remoteUri, localUri, 'builtin_cache');
        return;
      }

      const ok = await downloadFileAtomically(remoteUri, localUri);
      if (!ok || getSpaceCacheEpoch(space) !== startEpoch) {
        if (getSpaceCacheEpoch(space) !== startEpoch) {
          await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
        }
        return;
      }

      registerBuiltinStickerLocalUri(space, stem, localUri);
      if (stickerId) registerBuiltinStickerLocalUri(space, stickerId, localUri);
      registerRemoteStickerLocalUri(space, remoteUri, localUri, 'builtin_cache');
    } catch {
      // 网络波动时静默跳过，下次再尝试缓存
    } finally {
      inFlightCacheDownloads.delete(flightKey);
    }
  })();
}

/**
 * 对同一空间的补缩略图任务加单飞锁，避免并发重复转换
 */
export function acquireThumbBackfillLock(key: string): boolean {
  if (inFlightThumbBackfills.has(key)) return false;
  inFlightThumbBackfills.add(key);
  return true;
}

export function releaseThumbBackfillLock(key: string): void {
  inFlightThumbBackfills.delete(key);
}
