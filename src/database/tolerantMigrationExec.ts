import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * 迁移脚本逐条容错执行器。
 *
 * 背景：`execAsync(多条语句)` 一旦其中任意一条抛错就整体中断；而存量设备可能出现
 * “表结构已经是新的，但 user_version 偏旧/迁移被重复触发”的漂移（热更新、重试、历史补丁等），
 * 此时 `ALTER TABLE ADD COLUMN` / 重复建对象会报 `duplicate column name` / `already exists`，
 * 导致整个启动初始化失败。这里把脚本拆成单条语句，仅对“对象已存在”类良性错误放行，
 * 其他任何错误（如 no such column、语法错误）依然原样抛出，不掩盖真实问题。
 */

export function isBenignSchemaError(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message ?? '').toLowerCase();
  return message.includes('duplicate column name') || message.includes('already exists');
}

const TRIGGER_START = /^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i;
const ENDS_WITH_END = /\bEND\s*$/i;

/** 按分号拆分 SQL，忽略引号/注释内的分号，并把 CREATE TRIGGER ... BEGIN ... END; 作为整体。 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote: string | null = null;
  let i = 0;

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) statements.push(trimmed);
    current = '';
  };

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (quote) {
      current += ch;
      if (ch === quote) {
        if (next === quote) {
          current += next; // 转义引号 '' 或 ""
          i += 2;
          continue;
        }
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      current += ch;
      i += 1;
      continue;
    }
    if (ch === ';') {
      if (TRIGGER_START.test(current) && !ENDS_WITH_END.test(current.trim())) {
        current += ch;
        i += 1;
        continue;
      }
      flush();
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  flush();
  return statements;
}

export async function execMigrationScriptTolerant(db: SQLiteDatabase, sql: string): Promise<void> {
  for (const statement of splitSqlStatements(sql)) {
    try {
      await db.execAsync(statement);
    } catch (error) {
      if (!isBenignSchemaError(error)) {
        console.warn('[DB] migration statement failed:', statement.slice(0, 160), error);
        throw error;
      }
    }
  }
}

/**
 * 返回一个 execAsync 走逐条容错的数据库代理，其余方法（含事务）原样透传。
 * 仅应在迁移流程内使用。
 */
export function withTolerantMigrationExec(db: SQLiteDatabase): SQLiteDatabase {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'execAsync') {
        return (sql: string) => execMigrationScriptTolerant(target, sql);
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
