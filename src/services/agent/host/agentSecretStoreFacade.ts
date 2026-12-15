/**
 * Agent 密钥安全存储外观（Host Secret Store Facade）
 *
 * 铁律：
 * 1. Normal 与 Personal 双空间密钥物理前缀隔离：pixory.agent.secret.<space>.<pluginId>.<field>
 * 2. Personal 空间严格 Fail-Closed，绝不回退读取 Normal 空间密钥；
 * 3. 所有键段经过严格正则校验，防止分隔符/索引键碰撞注入；
 * 4. 仅供宿主与 Bootstrap 装配层注入插件上下文，插件严禁直连 expo-secure-store。
 */
import type { AgentSecretStoreFacade, AgentSpace } from '../../../agent-core/kernel/types';

export interface SecureStoreBackend {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const KEY_SEGMENT_PATTERN = /^[a-zA-Z0-9._-]{1,64}$/;
const SECRET_PREFIX = 'pixory.agent.secret.';

function assertValidSpace(space: AgentSpace): void {
  if (space !== 'normal' && space !== 'personal') {
    throw new Error(`非法 Agent 空间标识: ${String(space)}`);
  }
}

function assertValidKeySegment(label: string, value: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!KEY_SEGMENT_PATTERN.test(trimmed) || trimmed === '__idx__' || trimmed.includes('..')) {
    throw new Error(`非法密钥键段 (${label}): "${String(value)}"`);
  }
  return trimmed;
}

function buildSecretKey(space: AgentSpace, pluginId: string, field: string): string {
  assertValidSpace(space);
  const safePlugin = assertValidKeySegment('pluginId', pluginId);
  const safeField = assertValidKeySegment('field', field);
  return `${SECRET_PREFIX}${space}.${safePlugin}.${safeField}`;
}

function buildIndexKey(space: AgentSpace, pluginId: string): string {
  assertValidSpace(space);
  const safePlugin = assertValidKeySegment('pluginId', pluginId);
  return `${SECRET_PREFIX}__idx__.${space}.${safePlugin}`;
}

function getDefaultExpoSecureStoreBackend(): SecureStoreBackend {
  // 延迟加载宿主模块，避免在纯 Node 单元测试加载阶段因无原生环境而崩溃
  const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
  return {
    getItemAsync: (key) => SecureStore.getItemAsync(key),
    setItemAsync: (key, value) => SecureStore.setItemAsync(key, value),
    deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
  };
}

function parseFieldIndex(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && KEY_SEGMENT_PATTERN.test(item) && item !== '__idx__') {
        if (!valid.includes(item)) valid.push(item);
      }
    }
    return valid;
  } catch (err) {
    void err;
    return [];
  }
}

export function createAgentSecretStoreFacade(backend?: SecureStoreBackend): AgentSecretStoreFacade {
  let resolvedBackend: SecureStoreBackend | undefined = backend;
  // 仅缓存非敏感布尔存在性，严禁在 JS 堆中缓存任何密钥明文；按空间前缀严格隔离
  const presenceByKey = new Map<string, boolean>();
  const resolveBackend = (): SecureStoreBackend => {
    if (!resolvedBackend) {
      resolvedBackend = getDefaultExpoSecureStoreBackend();
    }
    return resolvedBackend;
  };

  return {
    async get(space: AgentSpace, pluginId: string, field: string): Promise<string | null> {
      const key = buildSecretKey(space, pluginId, field);
      // 严禁 Personal 空间回退读取 Normal 空间密钥：直接按目标空间精确查询
      const val = await resolveBackend().getItemAsync(key);
      const normalized = typeof val === 'string' && val.length > 0 ? val : null;
      presenceByKey.set(key, normalized !== null);
      return normalized;
    },

    async has(space: AgentSpace, pluginId: string, field: string): Promise<boolean> {
      const key = buildSecretKey(space, pluginId, field);
      const cached = presenceByKey.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const val = await resolveBackend().getItemAsync(key);
      const present = typeof val === 'string' && val.length > 0;
      presenceByKey.set(key, present);
      return present;
    },

    async set(space: AgentSpace, pluginId: string, field: string, value: string): Promise<void> {
      const store = resolveBackend();
      const safeField = assertValidKeySegment('field', field);
      const key = buildSecretKey(space, pluginId, safeField);
      const indexKey = buildIndexKey(space, pluginId);

      const serialized = String(value);
      await store.setItemAsync(key, serialized);
      presenceByKey.set(key, serialized.length > 0);
      const existing = parseFieldIndex(await store.getItemAsync(indexKey));
      if (!existing.includes(safeField)) {
        existing.push(safeField);
        await store.setItemAsync(indexKey, JSON.stringify(existing));
      }
    },

    async delete(space: AgentSpace, pluginId: string, field: string): Promise<void> {
      const store = resolveBackend();
      const safeField = assertValidKeySegment('field', field);
      const key = buildSecretKey(space, pluginId, safeField);
      const indexKey = buildIndexKey(space, pluginId);

      await store.deleteItemAsync(key);
      presenceByKey.set(key, false);
      const existing = parseFieldIndex(await store.getItemAsync(indexKey));
      const remaining = existing.filter((item) => item !== safeField);
      if (remaining.length === 0) {
        await store.deleteItemAsync(indexKey);
      } else if (remaining.length !== existing.length) {
        await store.setItemAsync(indexKey, JSON.stringify(remaining));
      }
    },

    async deleteAllForPlugin(space: AgentSpace, pluginId: string): Promise<void> {
      const store = resolveBackend();
      const safePlugin = assertValidKeySegment('pluginId', pluginId);
      const indexKey = buildIndexKey(space, safePlugin);
      const fields = parseFieldIndex(await store.getItemAsync(indexKey));

      for (const field of fields) {
        const key = buildSecretKey(space, safePlugin, field);
        await store.deleteItemAsync(key);
        presenceByKey.delete(key);
      }
      const pluginPrefix = `${SECRET_PREFIX}${space}.${safePlugin}.`;
      for (const cachedKey of Array.from(presenceByKey.keys())) {
        if (cachedKey.startsWith(pluginPrefix)) {
          presenceByKey.delete(cachedKey);
        }
      }
      await store.deleteItemAsync(indexKey);
    },

    clearPresenceCache(space?: AgentSpace): void {
      if (!space) {
        presenceByKey.clear();
        return;
      }
      assertValidSpace(space);
      const spacePrefix = `${SECRET_PREFIX}${space}.`;
      for (const cachedKey of Array.from(presenceByKey.keys())) {
        if (cachedKey.startsWith(spacePrefix)) {
          presenceByKey.delete(cachedKey);
        }
      }
    },
  };
}
