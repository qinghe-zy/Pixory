/**
 * 独立解耦最近使用表情 LRU 算法与存储服务 (Emoji Recent LRU Service)
 *
 * 核心指标：
 * 1. 严格容纳 14 个表情项（对应 2 行 × 7 列栅格）；
 * 2. 动静统一记录，最近使用无论为动态还是静态，一律提升置顶；
 * 3. 超过 14 个时按 LRU 策略淘汰末尾最久未使用的项；
 * 4. 本地持久化保存与快速内存读写。
 */

import * as SecureStore from 'expo-secure-store';
import type { AnyEmojiItem, AnimatedEmojiItem, StaticEmojiItem } from './types';
import { SUPER_STICKERS, STATIC_EMOJIS } from './emojiCatalog';

type RecentEmojiSpace = 'normal' | 'personal';

const RECENT_STORAGE_KEYS: Record<RecentEmojiSpace, string> = {
  normal: 'pixory_recent_emojis_lru_v2',
  personal: 'pixory_recent_emojis_lru_personal_v2',
};
export const MAX_RECENT_COUNT = 14;

const memoryCacheBySpace: Record<RecentEmojiSpace, AnyEmojiItem[] | null> = {
  normal: null,
  personal: null,
};
const hydratedSpaces = new Set<RecentEmojiSpace>();

// O(1) 索引映射表，避免高频数组遍历 (js-index-maps)，覆盖全部 49 款内置超级表情
const ANIMATED_MAP = new Map<string, AnyEmojiItem>(SUPER_STICKERS.map((a) => [a.id, a]));
const STATIC_MAP = new Map<string, AnyEmojiItem>(STATIC_EMOJIS.map((s) => [s.id, s]));

function normalizeSpace(space?: RecentEmojiSpace): RecentEmojiSpace {
  return space === 'personal' ? 'personal' : 'normal';
}

export function clearRecentEmojiMemoryCache(space?: RecentEmojiSpace): void {
  if (space) {
    const key = normalizeSpace(space);
    memoryCacheBySpace[key] = null;
    hydratedSpaces.delete(key);
    return;
  }
  memoryCacheBySpace.normal = null;
  memoryCacheBySpace.personal = null;
  hydratedSpaces.clear();
}

interface SerializedRecentItem {
  id: string;
  type: string;
  name?: string;
  animatedUri?: string;
  char?: string;
  width?: number;
  height?: number;
}

function serializeItem(item: AnyEmojiItem): SerializedRecentItem {
  if (item.type === 'animated') {
    const anim = item as AnimatedEmojiItem;
    return {
      id: anim.id,
      type: anim.type,
      name: anim.name,
      animatedUri: anim.animatedUri,
      width: anim.width,
      height: anim.height,
    };
  }
  if (item.type === 'static') {
    const stat = item as StaticEmojiItem;
    return {
      id: stat.id,
      type: stat.type,
      name: stat.name,
      char: stat.char,
    };
  }
  return { id: item.id, type: item.type, name: item.name };
}

function deserializeItem(raw: SerializedRecentItem): AnyEmojiItem | null {
  if (raw.type === 'animated') {
    const builtin = ANIMATED_MAP.get(raw.id);
    if (builtin) return builtin;
    // 自定义/导入动态表情水合恢复
    if (raw.animatedUri) {
      return {
        id: raw.id,
        type: 'animated',
        name: raw.name || '表情',
        animatedUri: raw.animatedUri,
        width: raw.width || 140,
        height: raw.height || 140,
      } as AnimatedEmojiItem;
    }
    return null;
  }
  if (raw.type === 'static') {
    const builtin = STATIC_MAP.get(raw.id);
    if (builtin) return builtin;
    if (raw.char) {
      return {
        id: raw.id,
        type: 'static',
        name: raw.name || raw.char,
        char: raw.char,
      } as StaticEmojiItem;
    }
    return null;
  }
  return null;
}

export const EmojiRecentService = {
  /**
   * 获取指定空间最近使用的 14 个表情（按 normal / personal 严格隔离）
   */
  async getRecentEmojis(space: RecentEmojiSpace = 'normal'): Promise<AnyEmojiItem[]> {
    const targetSpace = normalizeSpace(space);
    if (hydratedSpaces.has(targetSpace) && memoryCacheBySpace[targetSpace]) {
      return memoryCacheBySpace[targetSpace]!;
    }

    try {
      const stored = await SecureStore.getItemAsync(RECENT_STORAGE_KEYS[targetSpace]);
      if (stored) {
        const parsed = JSON.parse(stored) as SerializedRecentItem[];
        const restored: AnyEmojiItem[] = [];
        for (const item of parsed) {
          const match = deserializeItem(item);
          if (match && !restored.some((r) => r.id === match.id)) {
            restored.push(match);
          }
        }
        // 实事求是：真实发送了几个就展示几个，最多 14 个 (2 行)，绝不用假数据强行填满
        const clamped = restored.slice(0, MAX_RECENT_COUNT);
        memoryCacheBySpace[targetSpace] = clamped;
        hydratedSpaces.add(targetSpace);
        return clamped;
      }
    } catch {
      // 容错保护
    }

    // 初始状态下未发过任何表情，返回空列表，完全不渲染最近使用
    memoryCacheBySpace[targetSpace] = [];
    hydratedSpaces.add(targetSpace);
    return memoryCacheBySpace[targetSpace]!;
  },

  /**
   * 记录使用表情（LRU 置顶并淘汰末尾，按空间隔离持久化）
   */
  async recordRecent(
    item: AnyEmojiItem,
    space: RecentEmojiSpace = 'normal'
  ): Promise<AnyEmojiItem[]> {
    const targetSpace = normalizeSpace(space);
    const current = await this.getRecentEmojis(targetSpace);
    const canonicalItem =
      item.type === 'animated' ? (ANIMATED_MAP.get(item.id) ?? item) : item;
    // 过滤掉已有项（若存在则置顶）
    const filtered = current.filter((r) => r.id !== canonicalItem.id);
    const updated = [canonicalItem, ...filtered].slice(0, MAX_RECENT_COUNT);

    memoryCacheBySpace[targetSpace] = updated;

    try {
      const serialized = updated.map(serializeItem);
      await SecureStore.setItemAsync(
        RECENT_STORAGE_KEYS[targetSpace],
        JSON.stringify(serialized)
      );
    } catch {
      // 容错保护
    }

    return updated;
  },

  /**
   * 删除自定义表情时同步从指定空间的最近使用中移除
   */
  async removeRecent(
    itemId: string,
    space: RecentEmojiSpace = 'normal'
  ): Promise<AnyEmojiItem[]> {
    const targetSpace = normalizeSpace(space);
    const current = await this.getRecentEmojis(targetSpace);
    const updated = current.filter((r) => r.id !== itemId);
    if (updated.length === current.length) return current;

    memoryCacheBySpace[targetSpace] = updated;
    try {
      const serialized = updated.map(serializeItem);
      await SecureStore.setItemAsync(
        RECENT_STORAGE_KEYS[targetSpace],
        JSON.stringify(serialized)
      );
    } catch {
      // 容错保护
    }
    return updated;
  },

  /**
   * 清空指定空间的最近使用
   */
  async resetRecent(space: RecentEmojiSpace = 'normal'): Promise<AnyEmojiItem[]> {
    const targetSpace = normalizeSpace(space);
    memoryCacheBySpace[targetSpace] = [];
    hydratedSpaces.add(targetSpace);
    try {
      await SecureStore.deleteItemAsync(RECENT_STORAGE_KEYS[targetSpace]);
    } catch {}
    return memoryCacheBySpace[targetSpace]!;
  },
};
