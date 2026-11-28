import { initDatabase, type PixorySpace } from '../../database';

export interface ImTurnTelemetryRecord {
  threadId: string;
  space: PixorySpace;
  turnId: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalTokens?: number;
  latencyMs: number;
  createdAt?: number;
}

export const imTelemetryRepository = {
  /**
   * 记录单轮对话 Token 使用与时延遥测数据，并以单条事务截断保持最多 500 行环形写入
   */
  async recordTurnTelemetry(
    space: PixorySpace,
    record: Omit<ImTurnTelemetryRecord, 'space'>
  ): Promise<void> {
    const db = await initDatabase(space);
    const now = record.createdAt ?? Date.now();
    const totalTokens = record.totalTokens ?? (record.inputTokens + record.outputTokens);
    const insertSql = `
      INSERT INTO ai_im_turn_telemetry (
        thread_id, space, turn_id, model_id,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
        total_tokens, latency_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `;
    const insertParams = [
      record.threadId,
      space,
      record.turnId,
      record.modelId,
      record.inputTokens,
      record.outputTokens,
      record.cacheReadTokens ?? 0,
      record.cacheWriteTokens ?? 0,
      totalTokens,
      record.latencyMs,
      now,
    ];

    const pruneSql = `
      DELETE FROM ai_im_turn_telemetry
      WHERE thread_id = ? AND space = ?
        AND id NOT IN (
          SELECT id FROM ai_im_turn_telemetry
          WHERE thread_id = ? AND space = ?
          ORDER BY created_at DESC, id DESC
          LIMIT 500
        );
    `;
    const pruneParams = [record.threadId, space, record.threadId, space];

    if (typeof (db as any).withTransactionAsync === 'function') {
      await (db as any).withTransactionAsync(async () => {
        await db.runAsync(insertSql, insertParams);
        await db.runAsync(pruneSql, pruneParams);
      });
    } else {
      await db.runAsync(insertSql, insertParams);
      await db.runAsync(pruneSql, pruneParams);
    }
  },

  /**
   * 获取会话最近的遥测记录（按时间倒序）
   */
  async getRecentTelemetry(
    space: PixorySpace,
    threadId: string,
    limit: number = 50
  ): Promise<ImTurnTelemetryRecord[]> {
    const db = await initDatabase(space);
    const rows = await db.getAllAsync<{
      threadId: string;
      space: PixorySpace;
      turnId: string;
      modelId: string;
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      totalTokens: number;
      latencyMs: number;
      createdAt: number;
    }>(
      `SELECT thread_id as threadId, space, turn_id as turnId, model_id as modelId,
              input_tokens as inputTokens, output_tokens as outputTokens,
              cache_read_tokens as cacheReadTokens, cache_write_tokens as cacheWriteTokens,
              total_tokens as totalTokens, latency_ms as latencyMs, created_at as createdAt
       FROM ai_im_turn_telemetry
       WHERE thread_id = ? AND space = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?;`,
      [threadId, space, limit]
    );
    return rows || [];
  },

  /**
   * 查询会话当前遥测行数
   */
  async getTelemetryCount(space: PixorySpace, threadId: string): Promise<number> {
    const db = await initDatabase(space);
    const row = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM ai_im_turn_telemetry WHERE thread_id = ? AND space = ?;`,
      [threadId, space]
    );
    return row?.count ?? 0;
  },
};
