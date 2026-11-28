import type { SQLiteDatabase } from 'expo-sqlite';

import type {
  AgentApprovalRequest,
  AgentArtifactRef,
  AgentCancelCause,
  AgentCitation,
  AgentRunSnapshot,
  AgentRunStatus,
  AgentSessionProfileId,
  AgentSpace,
  AgentStep,
  AgentTodoItem,
  AgentToolIntentRecord,
  AgentToolIntentStore,
  SessionContextMode,
} from '../../agent-core';
import { createTimestamp } from '../utils';

export interface AiAgentRunRow {
  id: string;
  space: AgentSpace;
  messageId: string;
  versionIndex?: number;
  threadId: string;
  generationId: string | null;
  profileId: AgentSessionProfileId;
  schemaVersion: number;
  status: AgentRunStatus;
  taintLevel: number;
  toolSetHash: string | null;
  stepsJson: string;
  citationsJson: string;
  artifactsJson: string;
  pendingApprovalJson: string | null;
  usageJson: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface AiThreadStateCardRecord {
  id: string;
  threadId: string;
  branchRouteHash: string;
  lineageVersion: number;
  kind: string;
  stateJson: string;
  sourceMessageVersionHash: string;
  tokenEstimate: number;
  version: number;
  updatedAt: string;
}

interface StoredUsageAndMeta {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cachedTokens?: number;
  stepsCount?: number;
  contextMode?: SessionContextMode;
  abortedReason?: string;
  cancelCause?: AgentCancelCause;
  interrupted?: boolean;
  errorMessage?: string;
  todos?: AgentTodoItem[];
  parentRunId?: string;
  maxDepth?: number;
}

function parseJsonWithFallback<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function serializeUsageAndMeta(snapshot: AgentRunSnapshot): string {
  const payload: StoredUsageAndMeta = {
    promptTokens: snapshot.usage?.promptTokens ?? 0,
    completionTokens: snapshot.usage?.completionTokens ?? 0,
    totalTokens: snapshot.usage?.totalTokens ?? 0,
    stepsCount: snapshot.usage?.stepsCount ?? 0,
    ...(typeof snapshot.usage?.cachedTokens === 'number' ? { cachedTokens: snapshot.usage.cachedTokens } : {}),
    contextMode: snapshot.contextMode,
    ...(snapshot.abortedReason ? { abortedReason: snapshot.abortedReason } : {}),
    ...(snapshot.cancelCause ? { cancelCause: snapshot.cancelCause } : {}),
    ...(snapshot.interrupted !== undefined ? { interrupted: snapshot.interrupted } : {}),
    ...(snapshot.errorMessage ? { errorMessage: snapshot.errorMessage } : {}),
    ...(snapshot.todos && snapshot.todos.length > 0 ? { todos: snapshot.todos } : {}),
    ...(snapshot.parentRunId ? { parentRunId: snapshot.parentRunId } : {}),
    ...(typeof snapshot.maxDepth === 'number' ? { maxDepth: snapshot.maxDepth } : {}),
  };
  return JSON.stringify(payload);
}

function mapRunRowToSnapshot(row: AiAgentRunRow): AgentRunSnapshot {
  const meta = parseJsonWithFallback<StoredUsageAndMeta>(row.usageJson, {});
  const defaultContextMode: SessionContextMode = row.profileId === 'system_assistant' ? 'agent_work' : 'general';

  return {
    id: row.id,
    schemaVersion: 1,
    space: row.space,
    threadId: row.threadId,
    messageId: row.messageId,
    versionIndex: row.versionIndex ?? 1,
    ...(row.generationId ? { generationId: row.generationId } : {}),
    profileId: row.profileId,
    contextMode: meta.contextMode ?? defaultContextMode,
    status: row.status,
    taintLevel: row.taintLevel === 1 ? 1 : 0,
    ...(row.toolSetHash ? { toolSetHash: row.toolSetHash } : {}),
    steps: parseJsonWithFallback<AgentStep[]>(row.stepsJson, []),
    citations: parseJsonWithFallback<AgentCitation[]>(row.citationsJson, []),
    artifacts: parseJsonWithFallback<AgentArtifactRef[]>(row.artifactsJson, []),
    pendingApproval: row.pendingApprovalJson
      ? parseJsonWithFallback<AgentApprovalRequest | null>(row.pendingApprovalJson, null)
      : null,
    ...(Array.isArray(meta.todos) && meta.todos.length > 0 ? { todos: meta.todos } : {}),
    usage: {
      promptTokens: Number(meta.promptTokens ?? 0),
      completionTokens: Number(meta.completionTokens ?? 0),
      totalTokens: Number(meta.totalTokens ?? 0),
      ...(typeof meta.cachedTokens === 'number' ? { cachedTokens: meta.cachedTokens } : {}),
      stepsCount: Number(meta.stepsCount ?? 0),
    },
    ...(meta.abortedReason ? { abortedReason: meta.abortedReason } : {}),
    ...(meta.cancelCause ? { cancelCause: meta.cancelCause } : {}),
    ...(meta.interrupted !== undefined ? { interrupted: meta.interrupted } : {}),
    ...(meta.errorMessage ? { errorMessage: meta.errorMessage } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.completedAt ? { completedAt: row.completedAt } : {}),
    ...(meta.parentRunId ? { parentRunId: meta.parentRunId } : {}),
    ...(typeof meta.maxDepth === 'number' ? { maxDepth: meta.maxDepth } : {}),
  };
}

export const agentRunRepository = {
  async createRun(db: SQLiteDatabase, snapshot: AgentRunSnapshot): Promise<AgentRunSnapshot> {
    const now = snapshot.createdAt || createTimestamp();
    await db.runAsync(
      `INSERT INTO ai_agent_runs (
        id, space, messageId, versionIndex, threadId, generationId, profileId, schemaVersion,
        status, taintLevel, toolSetHash, stepsJson, citationsJson, artifactsJson,
        pendingApprovalJson, usageJson, createdAt, updatedAt, completedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        stepsJson = excluded.stepsJson,
        citationsJson = excluded.citationsJson,
        artifactsJson = excluded.artifactsJson,
        pendingApprovalJson = excluded.pendingApprovalJson,
        usageJson = excluded.usageJson,
        updatedAt = excluded.updatedAt,
        completedAt = excluded.completedAt`,
      snapshot.id,
      snapshot.space,
      snapshot.messageId,
      snapshot.versionIndex ?? 1,
      snapshot.threadId,
      snapshot.generationId ?? null,
      snapshot.profileId,
      snapshot.schemaVersion || 1,
      snapshot.status,
      snapshot.taintLevel,
      snapshot.toolSetHash ?? null,
      JSON.stringify(snapshot.steps ?? []),
      JSON.stringify(snapshot.citations ?? []),
      JSON.stringify(snapshot.artifacts ?? []),
      snapshot.pendingApproval ? JSON.stringify(snapshot.pendingApproval) : null,
      serializeUsageAndMeta(snapshot),
      now,
      snapshot.updatedAt || now,
      snapshot.completedAt ?? null,
    );
    return (await this.getRunById(db, snapshot.id)) ?? snapshot;
  },

  async getRunById(db: SQLiteDatabase, runId: string): Promise<AgentRunSnapshot | null> {
    const row = await db.getFirstAsync<AiAgentRunRow>(
      'SELECT * FROM ai_agent_runs WHERE id = ? LIMIT 1',
      runId,
    );
    return row ? mapRunRowToSnapshot(row) : null;
  },

  async getRunByMessageId(db: SQLiteDatabase, messageId: string): Promise<AgentRunSnapshot | null> {
    const row = await db.getFirstAsync<AiAgentRunRow>(
      'SELECT * FROM ai_agent_runs WHERE messageId = ? ORDER BY versionIndex DESC, updatedAt DESC LIMIT 1',
      messageId,
    );
    return row ? mapRunRowToSnapshot(row) : null;
  },

  async getRunByMessageIdAndVersion(
    db: SQLiteDatabase,
    messageId: string,
    versionIndex?: number,
  ): Promise<AgentRunSnapshot | null> {
    if (typeof versionIndex === 'number' && versionIndex > 0) {
      const row = await db.getFirstAsync<AiAgentRunRow>(
        'SELECT * FROM ai_agent_runs WHERE messageId = ? AND versionIndex = ? ORDER BY updatedAt DESC LIMIT 1',
        messageId,
        versionIndex,
      );
      if (row) return mapRunRowToSnapshot(row);
    }
    return this.getRunByMessageId(db, messageId);
  },

  async listRunsByThread(db: SQLiteDatabase, threadId: string, limit = 50): Promise<AgentRunSnapshot[]> {
    const rows = await db.getAllAsync<AiAgentRunRow>(
      'SELECT * FROM ai_agent_runs WHERE threadId = ? ORDER BY createdAt DESC, id DESC LIMIT ?',
      threadId,
      Math.max(1, Math.min(200, Math.floor(limit))),
    );
    return rows.map(mapRunRowToSnapshot);
  },

  async listRunsForTurnLedger(db: SQLiteDatabase, threadId: string, limit = 8): Promise<AgentRunSnapshot[]> {
    const rows = await db.getAllAsync<AiAgentRunRow>(
      `SELECT
         id, space, messageId, versionIndex, threadId, generationId, profileId, schemaVersion,
         status, taintLevel, toolSetHash, stepsJson, '[]' AS citationsJson, artifactsJson,
         NULL AS pendingApprovalJson, usageJson, createdAt, updatedAt, completedAt
       FROM ai_agent_runs
       WHERE threadId = ?
       ORDER BY createdAt DESC, id DESC
       LIMIT ?`,
      threadId,
      Math.max(1, Math.min(200, Math.floor(limit))),
    );
    return rows.map(mapRunRowToSnapshot);
  },

  async listRunsByMessageIds(
    db: SQLiteDatabase,
    space: AgentSpace,
    messageIds: string[],
  ): Promise<AgentRunSnapshot[]> {
    const uniqueIds = Array.from(
      new Set(messageIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean)),
    );
    if (uniqueIds.length === 0) {
      return [];
    }

    const results: AgentRunSnapshot[] = [];
    const chunkSize = 100;
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const batch = uniqueIds.slice(i, i + chunkSize);
      const placeholders = batch.map(() => '?').join(', ');
      const rows = await db.getAllAsync<AiAgentRunRow>(
        `SELECT * FROM ai_agent_runs
         WHERE space = ? AND messageId IN (${placeholders})
         ORDER BY updatedAt DESC, id DESC`,
        space,
        ...batch,
      );
      for (const row of rows) {
        results.push(mapRunRowToSnapshot(row));
      }
    }
    return results;
  },

  async updateRunSnapshot(
    db: SQLiteDatabase,
    snapshot: AgentRunSnapshot,
    expectedStatus?: AgentRunStatus | AgentRunStatus[],
  ): Promise<boolean> {
    const updatedAt = snapshot.updatedAt || createTimestamp();
    const baseArgs = [
      snapshot.status,
      snapshot.taintLevel,
      snapshot.toolSetHash ?? null,
      JSON.stringify(snapshot.steps ?? []),
      JSON.stringify(snapshot.citations ?? []),
      JSON.stringify(snapshot.artifacts ?? []),
      snapshot.pendingApproval ? JSON.stringify(snapshot.pendingApproval) : null,
      serializeUsageAndMeta(snapshot),
      updatedAt,
      snapshot.completedAt ?? null,
      snapshot.id,
    ];

    if (expectedStatus !== undefined) {
      const expectedList = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
      if (expectedList.length === 0) {
        return false;
      }
      const placeholders = expectedList.map(() => '?').join(', ');
      const res = await db.runAsync(
        `UPDATE ai_agent_runs SET
          status = ?, taintLevel = ?, toolSetHash = ?, stepsJson = ?, citationsJson = ?,
          artifactsJson = ?, pendingApprovalJson = ?, usageJson = ?, updatedAt = ?, completedAt = ?
         WHERE id = ? AND status IN (${placeholders})`,
        ...baseArgs,
        ...expectedList,
      );
      return res.changes > 0;
    }

    const res = await db.runAsync(
      `UPDATE ai_agent_runs SET
        status = ?, taintLevel = ?, toolSetHash = ?, stepsJson = ?, citationsJson = ?,
        artifactsJson = ?, pendingApprovalJson = ?, usageJson = ?, updatedAt = ?, completedAt = ?
       WHERE id = ?`,
      ...baseArgs,
    );
    return res.changes > 0;
  },

  async deleteRunById(db: SQLiteDatabase, runId: string): Promise<number> {
    await db.runAsync('DELETE FROM ai_agent_tool_intents WHERE runId = ?', runId);
    const res = await db.runAsync('DELETE FROM ai_agent_runs WHERE id = ?', runId);
    return res.changes;
  },

  async deleteRunsByThread(db: SQLiteDatabase, threadId: string): Promise<number> {
    await db.runAsync(
      'DELETE FROM ai_agent_tool_intents WHERE runId IN (SELECT id FROM ai_agent_runs WHERE threadId = ?)',
      threadId,
    );
    const res = await db.runAsync('DELETE FROM ai_agent_runs WHERE threadId = ?', threadId);
    return res.changes;
  },

  async recordToolIntent(db: SQLiteDatabase, intent: AgentToolIntentRecord): Promise<void> {
    const updatedAt = intent.updatedAt || createTimestamp();
    await db.runAsync(
      `INSERT INTO ai_agent_tool_intents (
        runId, callId, toolId, argsHash, phase, resultDigest, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(runId, callId) DO UPDATE SET
        toolId = excluded.toolId,
        argsHash = excluded.argsHash,
        phase = excluded.phase,
        resultDigest = COALESCE(excluded.resultDigest, ai_agent_tool_intents.resultDigest),
        updatedAt = excluded.updatedAt`,
      intent.runId,
      intent.callId,
      intent.toolId,
      intent.argsHash,
      intent.phase,
      intent.resultDigest ?? null,
      updatedAt,
    );
  },

  async markToolIntentDone(
    db: SQLiteDatabase,
    runId: string,
    callId: string,
    resultDigest?: string,
  ): Promise<void> {
    await db.runAsync(
      `UPDATE ai_agent_tool_intents
       SET phase = 'done', resultDigest = ?, updatedAt = ?
       WHERE runId = ? AND callId = ?`,
      resultDigest ?? null,
      createTimestamp(),
      runId,
      callId,
    );
  },

  async markToolIntentUnknown(db: SQLiteDatabase, runId: string, callId: string): Promise<void> {
    await db.runAsync(
      `UPDATE ai_agent_tool_intents
       SET phase = 'unknown', updatedAt = ?
       WHERE runId = ? AND callId = ?`,
      createTimestamp(),
      runId,
      callId,
    );
  },

  async markPendingIntentsUnknown(db: SQLiteDatabase, runId: string): Promise<void> {
    await db.runAsync(
      `UPDATE ai_agent_tool_intents
       SET phase = 'unknown', updatedAt = ?
       WHERE runId = ? AND phase = 'intent'`,
      createTimestamp(),
      runId,
    );
  },

  async listPendingToolIntents(db: SQLiteDatabase, runId: string): Promise<AgentToolIntentRecord[]> {
    return db.getAllAsync<AgentToolIntentRecord>(
      `SELECT runId, callId, toolId, argsHash, phase, resultDigest, updatedAt
       FROM ai_agent_tool_intents
       WHERE runId = ? AND phase IN ('intent', 'unknown')
       ORDER BY updatedAt ASC, callId ASC`,
      runId,
    );
  },

  async getStateCard(
    db: SQLiteDatabase,
    input: {
      threadId: string;
      branchRouteHash: string;
      lineageVersion: number;
      kind: string;
    },
  ): Promise<AiThreadStateCardRecord | null> {
    return db.getFirstAsync<AiThreadStateCardRecord>(
      `SELECT * FROM ai_thread_state_cards
       WHERE threadId = ? AND branchRouteHash = ? AND lineageVersion = ? AND kind = ?
       LIMIT 1`,
      input.threadId,
      input.branchRouteHash,
      input.lineageVersion,
      input.kind,
    );
  },

  async listStateCardsForThread(db: SQLiteDatabase, threadId: string): Promise<AiThreadStateCardRecord[]> {
    return db.getAllAsync<AiThreadStateCardRecord>(
      `SELECT * FROM ai_thread_state_cards
       WHERE threadId = ?
       ORDER BY updatedAt DESC, id ASC`,
      threadId,
    );
  },

  async upsertStateCard(
    db: SQLiteDatabase,
    input: {
      id?: string;
      threadId: string;
      branchRouteHash: string;
      lineageVersion: number;
      kind: string;
      stateJson: string;
      sourceMessageVersionHash: string;
      tokenEstimate: number;
    },
  ): Promise<AiThreadStateCardRecord> {
    const now = createTimestamp();
    const id = input.id || `scard_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    await db.runAsync(
      `INSERT INTO ai_thread_state_cards (
        id, threadId, branchRouteHash, lineageVersion, kind, stateJson,
        sourceMessageVersionHash, tokenEstimate, version, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(threadId, branchRouteHash, lineageVersion, kind) DO UPDATE SET
        stateJson = excluded.stateJson,
        sourceMessageVersionHash = excluded.sourceMessageVersionHash,
        tokenEstimate = excluded.tokenEstimate,
        version = ai_thread_state_cards.version + 1,
        updatedAt = excluded.updatedAt`,
      id,
      input.threadId,
      input.branchRouteHash,
      input.lineageVersion,
      input.kind,
      input.stateJson,
      input.sourceMessageVersionHash,
      Math.max(0, Math.floor(input.tokenEstimate)),
      now,
    );
    const saved = await this.getStateCard(db, {
      threadId: input.threadId,
      branchRouteHash: input.branchRouteHash,
      lineageVersion: input.lineageVersion,
      kind: input.kind,
    });
    if (!saved) {
      throw new Error('Failed to save ai_thread_state_cards record');
    }
    return saved;
  },

  async deleteStateCardsByThread(db: SQLiteDatabase, threadId: string): Promise<number> {
    const res = await db.runAsync('DELETE FROM ai_thread_state_cards WHERE threadId = ?', threadId);
    return res.changes;
  },
};

export function createSqliteToolIntentStore(db: SQLiteDatabase): AgentToolIntentStore {
  return {
    writeIntent(record) {
      return agentRunRepository.recordToolIntent(db, record);
    },
    markDone(runId, callId, resultDigest) {
      return agentRunRepository.markToolIntentDone(db, runId, callId, resultDigest);
    },
    listPendingIntents(runId) {
      return agentRunRepository.listPendingToolIntents(db, runId);
    },
    markUnknown(runId, callId) {
      return agentRunRepository.markToolIntentUnknown(db, runId, callId);
    },
  };
}
