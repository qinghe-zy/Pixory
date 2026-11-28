import type { SQLiteDatabase } from 'expo-sqlite';
import type { z } from 'zod';

import { createTimestamp } from '../utils';

export interface AgentPluginConfigRecord {
  pluginId: string;
  enabled: boolean;
  schemaVersion: number;
  settings: Record<string, unknown>;
  updatedAt: string;
}

export interface AgentMcpServerRecord {
  id: string;
  name: string;
  url: string;
  lan: boolean;
  toolsDigest: string | null;
  enabledTools: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AgentToolGrantRecord {
  pluginId: string;
  toolId: string;
  scope: 'run' | 'session' | 'expiring';
  expiresAt: string | null;
  createdAt: string;
}

const EXACT_SENSITIVE_KEY_NAMES = new Set([
  'apikey',
  'api_key',
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'secret',
  'password',
  'passwd',
  'authorization',
  'cookie',
  'privatekey',
  'private_key',
  'clientsecret',
  'client_secret',
  'bearer',
]);

const SENSITIVE_KEY_SUFFIX_RE =
  /(ApiKey|_api_key|AccessToken|RefreshToken|AuthToken|Secret|Password|PrivateKey|Cookie|AuthHeader)$/;

const SENSITIVE_SECRET_VALUE_PREFIX = 'pixory.agent.secret.';
const URL_EMBEDDED_CREDENTIALS_RE = /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]+:[^/@\s]*@/i;

function unwrapZodSchema(schema: unknown): unknown {
  let current = schema as any;
  for (let depth = 0; depth < 8 && current; depth += 1) {
    if (typeof current.meta === 'function' && current.meta()?.secret === true) {
      return current;
    }
    if (current.def?.innerType) {
      current = current.def.innerType;
      continue;
    }
    if (current._def?.innerType) {
      current = current._def.innerType;
      continue;
    }
    break;
  }
  return current;
}

function schemaKeyMarkedSecret(schema: unknown, key: string): boolean {
  const unwrapped = unwrapZodSchema(schema) as any;
  if (!unwrapped) {
    return false;
  }
  const shape = typeof unwrapped.shape === 'function' ? unwrapped.shape() : unwrapped.shape;
  if (!shape || typeof shape !== 'object' || !(key in shape)) {
    return false;
  }
  const child = shape[key];
  if (typeof child?.meta === 'function' && child.meta()?.secret === true) {
    return true;
  }
  const inner = unwrapZodSchema(child) as any;
  return typeof inner?.meta === 'function' && inner.meta()?.secret === true;
}

function resolveChildSchema(schema: unknown, key: string): unknown {
  const unwrapped = unwrapZodSchema(schema) as any;
  const shape = typeof unwrapped?.shape === 'function' ? unwrapped.shape() : unwrapped?.shape;
  return shape && typeof shape === 'object' ? shape[key] : undefined;
}

function isSensitiveKeyName(key: string): boolean {
  if (EXACT_SENSITIVE_KEY_NAMES.has(key.toLowerCase())) {
    return true;
  }
  return SENSITIVE_KEY_SUFFIX_RE.test(key);
}

/**
 * T-06 配置入库防火墙：
 * 递归拒绝任何被 Zod `meta({ secret: true })` 标记的字段、敏感密钥键名、URL 内嵌凭据，
 * 或带有 `pixory.agent.secret.` 前缀的值落入 SQLite 普通配置表。
 */
export function assertNoSecretFieldsInSettings(
  value: unknown,
  settingsSchema?: z.ZodTypeAny,
  pathPrefix = '',
): void {
  if (value == null) {
    return;
  }
  if (typeof value === 'string') {
    if (value.includes(SENSITIVE_SECRET_VALUE_PREFIX)) {
      throw new Error(`配置防火墙拦截：字段 "${pathPrefix || 'root'}" 不允许包含受保护密钥前缀`);
    }
    if (URL_EMBEDDED_CREDENTIALS_RE.test(value.trim())) {
      throw new Error(`配置防火墙拦截：字段 "${pathPrefix || 'root'}" 禁止在 URL 中嵌入账号密码`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoSecretFieldsInSettings(value[i], undefined, `${pathPrefix}[${i}]`);
    }
    return;
  }
  if (typeof value !== 'object') {
    return;
  }

  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = pathPrefix ? `${pathPrefix}.${key}` : key;
    if (item !== undefined && item !== null && item !== '') {
      if (schemaKeyMarkedSecret(settingsSchema, key) || isSensitiveKeyName(key)) {
        throw new Error(`配置防火墙拦截：敏感密钥字段 "${nextPath}" 必须存入 SecureStore，禁止写入 SQLite`);
      }
    }
    assertNoSecretFieldsInSettings(item, resolveChildSchema(settingsSchema, key) as z.ZodTypeAny | undefined, nextPath);
  }
}

interface RawPluginConfigRow {
  pluginId: string;
  enabled: number;
  schemaVersion: number;
  settingsJson: string;
  updatedAt: string;
}

interface RawMcpServerRow {
  id: string;
  name: string;
  url: string;
  lan: number;
  toolsDigest: string | null;
  enabledToolsJson: string;
  createdAt: string;
  updatedAt: string;
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function mapPluginConfigRow(row: RawPluginConfigRow): AgentPluginConfigRecord {
  return {
    pluginId: row.pluginId,
    enabled: row.enabled !== 0,
    schemaVersion: Number(row.schemaVersion || 1),
    settings: parseJsonObject(row.settingsJson),
    updatedAt: row.updatedAt,
  };
}

function mapMcpServerRow(row: RawMcpServerRow): AgentMcpServerRecord {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    lan: row.lan !== 0,
    toolsDigest: row.toolsDigest,
    enabledTools: parseJsonStringArray(row.enabledToolsJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const agentPluginConfigRepository = {
  async getPluginConfig(db: SQLiteDatabase, pluginId: string): Promise<AgentPluginConfigRecord | null> {
    const row = await db.getFirstAsync<RawPluginConfigRow>(
      'SELECT * FROM agent_plugin_configs WHERE pluginId = ? LIMIT 1',
      pluginId,
    );
    return row ? mapPluginConfigRow(row) : null;
  },

  async listPluginConfigs(db: SQLiteDatabase): Promise<AgentPluginConfigRecord[]> {
    const rows = await db.getAllAsync<RawPluginConfigRow>(
      'SELECT * FROM agent_plugin_configs ORDER BY pluginId ASC',
    );
    return rows.map(mapPluginConfigRow);
  },

  async savePluginConfig(
    db: SQLiteDatabase,
    input: {
      pluginId: string;
      enabled?: boolean;
      schemaVersion?: number;
      settings: Record<string, unknown>;
      settingsSchema?: z.ZodTypeAny;
    },
  ): Promise<AgentPluginConfigRecord> {
    assertNoSecretFieldsInSettings(input.settings, input.settingsSchema);
    const now = createTimestamp();
    const enabledInt = input.enabled === false ? 0 : 1;
    const schemaVersion = Math.max(1, Math.floor(input.schemaVersion ?? 1));
    const settingsJson = JSON.stringify(input.settings ?? {});
    if (settingsJson.includes(SENSITIVE_SECRET_VALUE_PREFIX)) {
      throw new Error('配置防火墙拦截：配置序列化结果包含受保护密钥前缀');
    }

    await db.runAsync(
      `INSERT INTO agent_plugin_configs (pluginId, enabled, schemaVersion, settingsJson, updatedAt)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(pluginId) DO UPDATE SET
         enabled = excluded.enabled,
         schemaVersion = excluded.schemaVersion,
         settingsJson = excluded.settingsJson,
         updatedAt = excluded.updatedAt`,
      input.pluginId,
      enabledInt,
      schemaVersion,
      settingsJson,
      now,
    );
    return (await this.getPluginConfig(db, input.pluginId))!;
  },

  async setPluginEnabled(db: SQLiteDatabase, pluginId: string, enabled: boolean): Promise<void> {
    const now = createTimestamp();
    const res = await db.runAsync(
      'UPDATE agent_plugin_configs SET enabled = ?, updatedAt = ? WHERE pluginId = ?',
      enabled ? 1 : 0,
      now,
      pluginId,
    );
    if (res.changes === 0) {
      await db.runAsync(
        `INSERT INTO agent_plugin_configs (pluginId, enabled, schemaVersion, settingsJson, updatedAt)
         VALUES (?, ?, 1, '{}', ?)`,
        pluginId,
        enabled ? 1 : 0,
        now,
      );
    }
  },

  async upsertMcpServer(
    db: SQLiteDatabase,
    input: {
      id: string;
      name: string;
      url: string;
      lan?: boolean;
      toolsDigest?: string | null;
      enabledTools?: string[];
    },
  ): Promise<AgentMcpServerRecord> {
    assertNoSecretFieldsInSettings({ name: input.name, url: input.url, enabledTools: input.enabledTools });
    const now = createTimestamp();
    await db.runAsync(
      `INSERT INTO agent_mcp_servers (
        id, name, url, lan, toolsDigest, enabledToolsJson, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        url = excluded.url,
        lan = excluded.lan,
        toolsDigest = excluded.toolsDigest,
        enabledToolsJson = excluded.enabledToolsJson,
        updatedAt = excluded.updatedAt`,
      input.id,
      input.name,
      input.url,
      input.lan ? 1 : 0,
      input.toolsDigest ?? null,
      JSON.stringify(input.enabledTools ?? []),
      now,
      now,
    );
    return (await this.getMcpServer(db, input.id))!;
  },

  async getMcpServer(db: SQLiteDatabase, id: string): Promise<AgentMcpServerRecord | null> {
    const row = await db.getFirstAsync<RawMcpServerRow>(
      'SELECT * FROM agent_mcp_servers WHERE id = ? LIMIT 1',
      id,
    );
    return row ? mapMcpServerRow(row) : null;
  },

  async listMcpServers(db: SQLiteDatabase): Promise<AgentMcpServerRecord[]> {
    const rows = await db.getAllAsync<RawMcpServerRow>(
      'SELECT * FROM agent_mcp_servers ORDER BY createdAt ASC, id ASC',
    );
    return rows.map(mapMcpServerRow);
  },

  async deleteMcpServer(db: SQLiteDatabase, id: string): Promise<number> {
    const res = await db.runAsync('DELETE FROM agent_mcp_servers WHERE id = ?', id);
    return res.changes;
  },

  async grantTool(
    db: SQLiteDatabase,
    input: {
      pluginId: string;
      toolId: string;
      scope: 'run' | 'session' | 'expiring';
      expiresAt?: string | null;
    },
  ): Promise<void> {
    await db.runAsync(
      `INSERT INTO agent_tool_grants (pluginId, toolId, scope, expiresAt, createdAt)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(pluginId, toolId, scope) DO UPDATE SET
         expiresAt = excluded.expiresAt`,
      input.pluginId,
      input.toolId,
      input.scope,
      input.expiresAt ?? null,
      createTimestamp(),
    );
  },

  async listActiveGrants(db: SQLiteDatabase, nowIso = createTimestamp()): Promise<AgentToolGrantRecord[]> {
    return db.getAllAsync<AgentToolGrantRecord>(
      `SELECT pluginId, toolId, scope, expiresAt, createdAt
       FROM agent_tool_grants
       WHERE expiresAt IS NULL OR expiresAt > ?
       ORDER BY createdAt ASC, pluginId ASC, toolId ASC`,
      nowIso,
    );
  },

  async revokeGrant(
    db: SQLiteDatabase,
    input: { pluginId: string; toolId: string; scope?: 'run' | 'session' | 'expiring' },
  ): Promise<number> {
    if (input.scope) {
      const res = await db.runAsync(
        'DELETE FROM agent_tool_grants WHERE pluginId = ? AND toolId = ? AND scope = ?',
        input.pluginId,
        input.toolId,
        input.scope,
      );
      return res.changes;
    }
    const res = await db.runAsync(
      'DELETE FROM agent_tool_grants WHERE pluginId = ? AND toolId = ?',
      input.pluginId,
      input.toolId,
    );
    return res.changes;
  },

  async purgeExpiredGrants(db: SQLiteDatabase, nowIso = createTimestamp()): Promise<number> {
    const res = await db.runAsync(
      'DELETE FROM agent_tool_grants WHERE expiresAt IS NOT NULL AND expiresAt <= ?',
      nowIso,
    );
    return res.changes;
  },

  async clearAllGrants(db: SQLiteDatabase): Promise<number> {
    const res = await db.runAsync('DELETE FROM agent_tool_grants');
    return res.changes;
  },
};
