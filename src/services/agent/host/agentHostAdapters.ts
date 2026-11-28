/**
 * Pixory Agent 宿主能力适配器工厂集（Host Adapters）
 *
 * 将数据库仓储、AI 记忆、RAG 检索、系统管家写操作、沙箱文档引擎统一包装为
 * agentHostPorts 窄接口，仅在 src/plugins/bootstrap.ts 装配阶段注入各热插拔插件。
 */
import type { AgentArtifactRef, AgentSpace, PromptAssemblyContext } from '../../../agent-core/kernel/types';
import { runWithDatabaseSpace } from '../../../database';
import { ipRepository } from '../../../database/repositories/ipRepository';
import { aiRoleCardRepository } from '../../../database/repositories/aiRoleCardRepository';
import { aiThreadRepository } from '../../../database/repositories/aiThreadRepository';
import { createManualMemory, deleteMemory } from '../../../ai/aiMemoryService';
import { retrieveForThread } from '../../../ai/aiRetrievalService';
import { SYSTEM_ASSISTANT_THREAD_ID } from '../../../ai/systemAssistant/capabilityProfile';
import {
  IP_SCOPED_SYSTEM_ROUTES,
  SYSTEM_ASSISTANT_ROUTES,
  normalizeSystemAssistantAction,
} from '../../../ai/systemAssistant/systemAssistantRegistry';
import { DocumentDriverRegistry } from '../../sandbox/drivers/driverRegistry';
import { MarkdownDriver } from '../../sandbox/drivers/markdownDriver';
import { DocxDriver, buildMinimalDocxBytes } from '../../sandbox/drivers/docxDriver';
import { PdfDriver } from '../../sandbox/drivers/pdfDriver';
import { normalizeBlockId } from '../../sandbox/drivers/baseDriver';
import { AgentOrchestrator } from '../orchestrator/agentOrchestrator';
import { VfsWorkspaceManager } from '../vfs/vfsWorkspace';
import {
  getVfsStorageDriver,
  type IVfsStorageDriver,
} from '../vfs/vfsStorageDriver';
import { encodeForIndex, buildFtsMatchQuery } from '../tools/cjkFts5Engine';
import type { MemoryClaimIndexItem } from '../../../plugins/memory-core/index';
import type {
  ArtifactStoreAdapter,
  DocumentOpsHost,
  LocalChatHistorySearchItem,
  LocalMemoryCompactClaimItem,
  LocalMemorySearchItem,
  LocalMemoryToolHost,
  LocalRagToolHost,
  StoredArtifactEntry,
  SystemAssistantRenameUndoToken,
  SystemAssistantRoleUndoToken,
  SystemAssistantToolHost,
} from './agentHostPorts';

const THIRTY_MINUTES_MS = 30 * 60 * 1000;

function isForbiddenOriginalAssetPath(targetPath: string): boolean {
  const norm = targetPath.replace(/\\/g, '/').toLowerCase();
  return norm.includes('assets/originals') || norm.includes('../') || norm.startsWith('..');
}

function sanitizeSafeVfsFileName(rawName: string, ext: string): string {
  const base = rawName
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.replace(/[<>:"|?*\u0000-\u001F]/g, '_')
    .trim();
  const clean = base && base !== '.' && base !== '..' ? base : `document_${Date.now()}`;
  const expectedExt = ext.startsWith('.') ? ext : `.${ext}`;
  return clean.toLowerCase().endsWith(expectedExt.toLowerCase()) ? clean : `${clean}${expectedExt}`;
}

export function createPixorySystemAssistantHost(): SystemAssistantToolHost {
  return {
    async listIps(space: AgentSpace) {
      const ips = await runWithDatabaseSpace(space, (db) => ipRepository.findAll(db));
      return ips.map((ip) => ({
        id: ip.id,
        name: ip.name,
        createdAt: ip.createdAt,
      }));
    },

    listRoutes() {
      return Object.entries(SYSTEM_ASSISTANT_ROUTES).map(([route, title]) => ({
        route,
        title,
        requiresIp: IP_SCOPED_SYSTEM_ROUTES.has(route),
      }));
    },

    async prepareNavigation(input) {
      const normalized = normalizeSystemAssistantAction({
        type: 'navigate',
        route: input.route,
        ...(input.ipId !== undefined ? { ipId: String(input.ipId) } : {}),
        ...(input.ipName ? { ipName: input.ipName } : {}),
      });
      if (!normalized || normalized.type !== 'navigate') {
        throw new Error(`不支持的系统路由: ${input.route}`);
      }
      const title = SYSTEM_ASSISTANT_ROUTES[normalized.route] ?? normalized.route;
      let resolvedIpId = normalized.ipId;
      let resolvedIpName = normalized.ipName;

      if (resolvedIpId !== undefined) {
        const ip = await runWithDatabaseSpace(input.space, (db) => ipRepository.findById(db, resolvedIpId!));
        if (!ip || ip.deletedAt) {
          throw new Error('目标 IP 已失效，请重新选择。');
        }
        resolvedIpName = ip.name;
      } else if (resolvedIpName) {
        const allIps = await runWithDatabaseSpace(input.space, (db) => ipRepository.findAll(db));
        const matched = allIps.find((item) => item.name.toLowerCase() === resolvedIpName!.toLowerCase());
        if (matched) {
          resolvedIpId = matched.id;
          resolvedIpName = matched.name;
        }
      }

      if (IP_SCOPED_SYSTEM_ROUTES.has(normalized.route) && resolvedIpId === undefined) {
        throw new Error(`页面「${title}」需要指定有效的 target ipId。`);
      }

      return {
        route: normalized.route,
        title,
        ipId: resolvedIpId,
        ipName: resolvedIpName,
        command: { route: normalized.route, ipId: resolvedIpId },
      };
    },

    async renameAssistant(input) {
      const cleanTitle = input.newTitle.trim();
      if (!cleanTitle || cleanTitle.length > 80) {
        throw new Error('伙伴昵称长度必须在 1~80 字符之间。');
      }
      return runWithDatabaseSpace(input.space, async (db) => {
        const thread = await aiThreadRepository.findThreadById(db, SYSTEM_ASSISTANT_THREAD_ID);
        if (!thread || thread.space !== input.space) {
          throw new Error('系统管家会话尚未初始化，无法修改昵称。');
        }
        const snapshot = JSON.parse(thread.roleSnapshotJson || '{}') as Record<string, unknown>;
        const previousName = typeof snapshot.name === 'string' ? snapshot.name : null;
        snapshot.name = cleanTitle;
        await db.withTransactionAsync(async () => {
          await aiThreadRepository.updateThread(db, thread.id, {
            roleSnapshotJson: JSON.stringify(snapshot),
          });
        });
        return {
          operation: 'rename_assistant',
          previousName,
          appliedName: cleanTitle,
          expiresAt: new Date(Date.now() + THIRTY_MINUTES_MS).toISOString(),
        };
      });
    },

    async undoRenameAssistant(input) {
      const { undoToken, space } = input;
      if (Date.parse(undoToken.expiresAt) <= Date.now()) {
        throw new Error('UNDO_EXPIRED: 撤销令牌已过期。');
      }
      return runWithDatabaseSpace(space, async (db) => {
        const thread = await aiThreadRepository.findThreadById(db, SYSTEM_ASSISTANT_THREAD_ID);
        if (!thread || thread.space !== space) {
          throw new Error('系统管家会话已不存在。');
        }
        const snapshot = JSON.parse(thread.roleSnapshotJson || '{}') as Record<string, unknown>;
        const currentName = typeof snapshot.name === 'string' ? snapshot.name : null;
        if (currentName !== undoToken.appliedName) {
          throw new Error('UNDO_CONFLICT: 伙伴昵称已被再次修改，无法撤销此操作。');
        }
        if (undoToken.previousName === null) {
          delete snapshot.name;
        } else {
          snapshot.name = undoToken.previousName;
        }
        await db.withTransactionAsync(async () => {
          await aiThreadRepository.updateThread(db, thread.id, {
            roleSnapshotJson: JSON.stringify(snapshot),
          });
        });
        return { restoredName: undoToken.previousName };
      });
    },

    async createRoleCard(input) {
      const name = input.name.trim();
      const prompt = input.prompt.trim();
      if (!name || name.length > 80) {
        throw new Error('角色名称长度必须在 1~80 字符之间。');
      }
      if (!prompt || prompt.length > 6000) {
        throw new Error('角色设定提示词不能为空且不超过 6000 字符。');
      }
      const id = `role_sys_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      let role: Awaited<ReturnType<typeof aiRoleCardRepository.create>> | null = null;
      await runWithDatabaseSpace(input.space, (db) =>
        db.withTransactionAsync(async () => {
          role = await aiRoleCardRepository.create(db, {
            id,
            space: input.space,
            name,
            description: input.description?.trim() || null,
            prompt,
            firstMessage: input.firstMessage?.trim() || null,
            boundaryMode: 'free',
            sourceType: 'pixory_manual',
            avatarEnabled: false,
            avatarUri: null,
            tags: [],
          });
        }),
      );
      if (!role) {
        throw new Error('创建角色卡失败: 未返回有效记录。');
      }
      const created: Awaited<ReturnType<typeof aiRoleCardRepository.create>> = role;
      return {
        operation: 'create_role_card',
        roleCardId: created.id,
        roleName: created.name,
        updatedAt: created.updatedAt,
        expiresAt: new Date(Date.now() + THIRTY_MINUTES_MS).toISOString(),
      };
    },

    async undoRoleCard(input) {
      const { space, undoToken } = input;
      if (Date.parse(undoToken.expiresAt) <= Date.now()) {
        throw new Error('UNDO_EXPIRED: 角色卡撤销令牌已过期。');
      }
      await runWithDatabaseSpace(space, (db) =>
        db.withTransactionAsync(async () => {
          const role = await aiRoleCardRepository.findById(db, undoToken.roleCardId);
          if (!role || role.space !== space || role.updatedAt !== undoToken.updatedAt) {
            throw new Error('UNDO_CONFLICT: 角色卡状态已变化，无法撤销创建。');
          }
          const references = await db.getFirstAsync<{ count: number }>(
            'SELECT COUNT(*) AS count FROM ai_threads WHERE roleCardId = ?',
            role.id,
          );
          if ((references?.count ?? 0) > 0) {
            throw new Error('UNDO_CONFLICT: 角色卡已被会话使用，无法撤销。');
          }
          await aiRoleCardRepository.archiveMany(db, [role.id]);
        }),
      );
      return { archivedRoleId: undoToken.roleCardId };
    },
  };
}

export function createPixoryMemoryCoreDeps(memHost?: LocalMemoryToolHost): {
  loadClaims: (ctx: PromptAssemblyContext) => Promise<MemoryClaimIndexItem[]>;
} {
  return {
    loadClaims: async (ctx: PromptAssemblyContext): Promise<MemoryClaimIndexItem[]> => {
      if (!memHost?.listCompactMemoryClaims) {
        return [];
      }
      const boundIpId = typeof ctx.extra?.boundIpId === 'number' ? ctx.extra.boundIpId : undefined;
      const boundKnowledgeBaseId =
        typeof ctx.extra?.boundKnowledgeBaseId === 'string' ? ctx.extra.boundKnowledgeBaseId : undefined;
      const claims = await memHost.listCompactMemoryClaims({
        space: ctx.space,
        threadId: ctx.threadId,
        roleCardId: ctx.roleCardId,
        boundIpId,
        boundKnowledgeBaseId,
        limit: 32,
      });
      return claims as MemoryClaimIndexItem[];
    },
  };
}

export function createPixoryMemoryToolHost(): LocalMemoryToolHost {
  return {
    async listCompactMemoryClaims(input): Promise<LocalMemoryCompactClaimItem[]> {
      const records = await runWithDatabaseSpace(input.space, (db) =>
        aiThreadRepository.listActiveMemories(db, {
          space: input.space,
          threadId: input.threadId,
          roleCardId: input.roleCardId,
          boundIpId: input.boundIpId,
          boundKnowledgeBaseId: input.boundKnowledgeBaseId,
          limit: input.limit ?? 40,
        }),
      );
      return records.map((r) => {
        let scopeType: LocalMemoryCompactClaimItem['scopeType'] = 'thread';
        if (
          r.scope === 'global' ||
          r.scope === 'role' ||
          r.scope === 'ip' ||
          r.scope === 'knowledge_base' ||
          r.scope === 'thread' ||
          r.scope === 'branch'
        ) {
          scopeType = r.scope;
        }
        return {
          id: r.id,
          scopeType,
          scopeId: r.scopeId ?? null,
          predicate: r.type || 'memory',
          valueDisplay: r.content,
          status: r.status,
          importance: r.importance ?? 5,
          lane: 'confirmed',
        };
      });
    },

    async searchMemories(input): Promise<LocalMemorySearchItem[]> {
      const limit = Math.max(1, Math.min(20, input.limit ?? 8));
      const rows = await runWithDatabaseSpace(input.space, (db) =>
        aiThreadRepository.searchActiveMemoryFts(db, {
          space: input.space,
          threadId: input.threadId,
          query: input.query,
          limit,
        }),
      );
      return rows
        .filter((row) => !input.scope || row.scope === input.scope)
        .map((row) => ({
          id: row.id,
          content: row.content,
          scope: row.scope,
          importance: row.importance,
          updatedAt: row.updatedAt,
        }));
    },

    async saveMemory(input) {
      if (/<\/?untrusted_content\b/i.test(input.content)) {
        throw new Error('拒绝将外部不可信信封内容直接写入长期记忆。');
      }
      const scope = input.scope ?? 'thread';
      const scopeId = scope === 'global' ? null : (input.scopeId ?? input.threadId);
      const created = await createManualMemory(input.space, {
        space: input.space,
        scope,
        scopeId,
        type: input.type ?? 'fact',
        content: input.content,
        sourceKind: 'manual',
        sourceMessageId: null,
        importance: 5,
      });
      return {
        id: created.id,
        content: created.content,
        scope: created.scope,
        sourceKind: 'manual',
      };
    },

    async forgetMemory(input) {
      await deleteMemory(input.space, input.memoryId, input.expectedVersion);
      return { deleted: true, certificateRecorded: true };
    },

    async searchChatHistory(input): Promise<LocalChatHistorySearchItem[]> {
      const limit = Math.max(1, Math.min(20, input.limit ?? 8));
      if (input.currentThreadOnly && input.threadId) {
        const messages = await runWithDatabaseSpace(input.space, (db) =>
          aiThreadRepository.searchCompletedMessageFts(db, {
            threadId: input.threadId!,
            query: input.query,
            limit,
          }),
        );
        return messages.map((m) => ({
          messageId: m.id,
          threadId: m.threadId,
          role: m.role,
          snippet: m.content.slice(0, 260),
          createdAt: m.createdAt,
        }));
      }

      const globalRes = await runWithDatabaseSpace(input.space, (db) =>
        aiThreadRepository.searchGlobalCompletedMessageFts(db, input.space, {
          query: input.query,
          limit,
          sortDesc: true,
        }),
      );
      return globalRes.items.map((item) => ({
        messageId: item.id,
        threadId: item.threadId,
        threadTitle: item.threadTitle,
        role: item.role,
        snippet: (item.contentSnippet || item.content).slice(0, 260),
        createdAt: item.createdAt,
      }));
    },
  };
}

export function createPixoryRagToolHost(): LocalRagToolHost {
  return {
    async searchRag(input) {
      const ownerType = input.ownerType ?? 'thread';
      const ownerId = input.ownerId ?? input.threadId;
      const result = await retrieveForThread({
        space: input.space,
        ownerType,
        ownerId,
        query: input.query,
        limit: Math.max(1, Math.min(12, input.limit ?? 6)),
        tier: input.mode === 'keyword' ? 'keyword' : 'full',
      });
      return {
        mode: result.mode,
        timedOut: result.timedOut,
        snippets: result.snippets.map((s) => ({
          chunkId: s.chunkId,
          sourceId: s.sourceId ?? ownerId,
          label: s.label,
          text: s.text,
          score: s.score,
          sourceType: s.sourceType === 'image_note' ? 'image_note' : 'document_chunk',
          locator: s.locator,
        })),
      };
    },
  };
}

export interface PixoryDocumentWorkspaceHostOptions {
  storageDriver?: IVfsStorageDriver;
  vfsWorkspace?: VfsWorkspaceManager;
  orchestrator?: AgentOrchestrator;
  initialDocuments?: Map<string, string | Uint8Array>;
}

export function createPixoryDocumentWorkspaceHost(
  options?: PixoryDocumentWorkspaceHostOptions,
): DocumentOpsHost {
  const storageDriver = options?.storageDriver ?? getVfsStorageDriver();
  const vfsWorkspace = options?.vfsWorkspace ?? new VfsWorkspaceManager(undefined, storageDriver);
  const registry = new DocumentDriverRegistry([
    new MarkdownDriver(),
    new DocxDriver(),
    new PdfDriver(),
  ]);
  const orchestrator = options?.orchestrator ?? new AgentOrchestrator({
    driverRegistry: registry,
    storageDriver,
    vfsWorkspace,
  });

  // 按 space:runId:uri 隔离工作区内存投影（原件永不覆写）
  const activeBuffers = new Map<string, string | Uint8Array>();
  const initializedRuns = new Set<string>();

  const bufferKey = (space: AgentSpace, runId: string, documentUri: string) =>
    `${space}:${runId}:${documentUri}`;

  const resolveContent = async (
    space: AgentSpace,
    runId: string,
    documentUri: string,
    explicitContent?: string | Uint8Array,
  ): Promise<string | Uint8Array> => {
    const key = bufferKey(space, runId, documentUri);
    if (explicitContent !== undefined) {
      activeBuffers.set(key, explicitContent);
      return explicitContent;
    }
    const existing = activeBuffers.get(key);
    if (existing !== undefined) return existing;
    const preset = options?.initialDocuments?.get(documentUri);
    if (preset !== undefined) {
      activeBuffers.set(key, preset);
      return preset;
    }
    if (await storageDriver.exists(documentUri)) {
      const isBinary = documentUri.toLowerCase().endsWith('.docx') || documentUri.toLowerCase().endsWith('.pdf');
      const loaded = isBinary
        ? await storageDriver.readBytes(documentUri)
        : await storageDriver.readText(documentUri);
      activeBuffers.set(key, loaded);
      return loaded;
    }
    throw new Error(`未找到目标文档: ${documentUri}`);
  };

  const ensureWorkspaceReady = async (
    space: AgentSpace,
    runId: string,
    documentUri: string,
  ): Promise<void> => {
    const initKey = `${space}:${runId}`;
    if (initializedRuns.has(initKey)) return;
    if (await storageDriver.exists(documentUri)) {
      try {
        await vfsWorkspace.initWorkspace({
          runId,
          sourceDocUri: documentUri,
          space,
        });
        initializedRuns.add(initKey);
      } catch (err) {
        void err;
      }
    }
  };

  return {
    async inspect(input) {
      const content = await resolveContent(input.space, input.runId, input.documentUri, input.content);
      const driver = registry.getDriver(input.documentUri);
      const skeletons = await driver.inspectSkeleton(content);
      const execOut = await orchestrator.executeTool(
        {
          runId: input.runId,
          stepIndex: 0,
          documentUri: input.documentUri,
          currentContent: content,
          skeletons,
          space: input.space,
        },
        'doc_inspect',
        { documentUri: input.documentUri },
      );
      return {
        skeletons: execOut.newSkeletons ?? skeletons,
        content,
      };
    },

    async readBlocks(input) {
      const content = await resolveContent(input.space, input.runId, input.documentUri, input.content);
      const driver = registry.getDriver(input.documentUri);
      const skeletons = await driver.inspectSkeleton(content);
      const execOut = await orchestrator.executeTool(
        {
          runId: input.runId,
          stepIndex: 0,
          documentUri: input.documentUri,
          currentContent: content,
          skeletons,
          space: input.space,
        },
        'doc_read_blocks',
        { blockIds: input.blockIds },
      );
      return { blocks: (execOut.result?.blocks as Record<string, string>) ?? {} };
    },

    async searchBlocks(input) {
      const content = await resolveContent(input.space, input.runId, input.documentUri, input.content);
      const driver = registry.getDriver(input.documentUri);
      const skeletons = await driver.inspectSkeleton(content);
      const allIds = skeletons.map((s) => s.blockId);
      const blockTexts = await driver.readBlocks(content, allIds, { skeleton: skeletons });

      const ftsInfo = buildFtsMatchQuery(input.query);
      const queryTokens = ftsInfo.tokens.length > 0 ? ftsInfo.tokens : [input.query.trim().toLowerCase()];
      const limit = Math.max(1, Math.min(20, input.limit ?? 8));

      const scored: Array<{ blockId: string; kind: string; score: number; excerpt: string }> = [];
      for (const sk of skeletons) {
        const rawText = blockTexts[normalizeBlockId(sk.blockId)] ?? blockTexts[sk.blockId] ?? sk.previewText;
        const indexed = encodeForIndex(rawText);
        const lowerRaw = rawText.toLowerCase();
        const lowerQuery = input.query.trim().toLowerCase();
        let score = 0;
        if (lowerQuery && lowerRaw.includes(lowerQuery)) {
          score += 5;
        }
        for (const tok of queryTokens) {
          if (tok && (indexed.includes(tok) || lowerRaw.includes(tok))) {
            score += 1;
          }
        }
        if (score > 0) {
          scored.push({
            blockId: sk.blockId,
            kind: sk.kind,
            score,
            excerpt: rawText.slice(0, 280),
          });
        }
      }

      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, limit);
    },

    async patch(input) {
      const content = await resolveContent(input.space, input.runId, input.documentUri, input.content);
      await ensureWorkspaceReady(input.space, input.runId, input.documentUri);
      const driver = registry.getDriver(input.documentUri);
      const skeletons = await driver.inspectSkeleton(content);

      const execOut = await orchestrator.executeTool(
        {
          runId: input.runId,
          stepIndex: input.stepIndex,
          documentUri: input.documentUri,
          currentContent: content,
          skeletons,
          space: input.space,
        },
        'doc_batch_patch',
        {
          hunks: input.hunks,
          atomic: input.atomic,
          trackChanges: input.trackChanges,
        },
      );

      if (execOut.result?.success && execOut.newContent !== undefined) {
        activeBuffers.set(bufferKey(input.space, input.runId, input.documentUri), execOut.newContent);
      }

      const patchResult = {
        newContent: typeof execOut.newContent === 'string' ? execOut.newContent : undefined,
        newBytes: execOut.newContent instanceof Uint8Array ? execOut.newContent : undefined,
        appliedCount: Number(execOut.result?.appliedCount ?? 0),
        totalHunks: Number(execOut.result?.totalHunks ?? input.hunks.length),
        diagnostics: Array.isArray(execOut.result?.diagnostics) ? execOut.result.diagnostics : [],
        updatedBlockIdMap: (execOut.result?.updatedBlockIdMap as Record<string, string>) ?? {},
        validationPassed: execOut.result?.validationPassed !== false,
        validationErrors: execOut.result?.validationErrors as string[] | undefined,
      };

      return {
        patchResult,
        updatedBlockIdMap: patchResult.updatedBlockIdMap,
        checkpointId: execOut.checkpointId ?? (execOut.result?.checkpointId as string | undefined),
        vfsTreeHash: execOut.result?.vfsTreeHash as string | undefined,
        newSkeletons: execOut.newSkeletons ?? skeletons,
      };
    },

    async undo(input) {
      const execOut = await orchestrator.executeTool(
        {
          runId: input.runId,
          stepIndex: 0,
          documentUri: input.documentUri,
          currentContent: activeBuffers.get(bufferKey(input.space, input.runId, input.documentUri)) ?? '',
          skeletons: [],
          space: input.space,
        },
        'doc_undo',
        { checkpointId: input.checkpointId, targetStepIndex: input.targetStepIndex },
      );

      if (execOut.newContent !== undefined) {
        activeBuffers.set(bufferKey(input.space, input.runId, input.documentUri), execOut.newContent);
      }

      return {
        success: Boolean(execOut.result?.success),
        restoredCheckpointId: String(execOut.result?.restoredCheckpointId ?? input.checkpointId),
        targetStepIndex: Number(execOut.result?.targetStepIndex ?? 0),
        treeHash: String(execOut.result?.treeHash ?? ''),
        restoredContent: execOut.newContent ?? null,
        newSkeletons: execOut.newSkeletons ?? [],
      };
    },

    async createDocument(input) {
      if (isForbiddenOriginalAssetPath(input.fileName)) {
        throw new Error('FORBIDDEN_ORIGINAL_ASSET_WRITE: 严禁写入 assets/originals 原件目录或越界路径');
      }
      const safeName = sanitizeSafeVfsFileName(input.fileName, input.format);
      const workspaceDir = vfsWorkspace.getWorkspaceDir(input.runId, input.space).replace(/\\/g, '/');
      const outputUri = `${workspaceDir}/derived/${safeName}`;

      let payload: string | Uint8Array;
      let mimeType = 'text/plain; charset=utf-8';

      if (input.format === 'docx') {
        const lines = input.content.split(/\r?\n/);
        payload = await buildMinimalDocxBytes(input.title || safeName, lines);
        mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      } else {
        payload = input.content;
        if (input.format === 'md') mimeType = 'text/markdown; charset=utf-8';
        if (input.format === 'csv') mimeType = 'text/csv; charset=utf-8';
        if (input.format === 'html') mimeType = 'text/html; charset=utf-8';
      }

      const rawBytes = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
      await storageDriver.writeBytes(outputUri, rawBytes);
      activeBuffers.set(bufferKey(input.space, input.runId, outputUri), payload);

      const artifact: AgentArtifactRef = {
        id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        kind: 'document',
        title: input.title || safeName,
        uri: outputUri,
        mimeType,
        charCount: typeof payload === 'string' ? payload.length : payload.byteLength,
      };

      return {
        artifact,
        bytesWritten: rawBytes.byteLength,
      };
    },
  };
}

export function createInMemoryArtifactStoreAdapter(): ArtifactStoreAdapter {
  const entries = new Map<string, StoredArtifactEntry>();
  const keyFor = (space: AgentSpace, id: string) => `${space}:${id}`;

  return {
    async create(input) {
      const id = input.artifactId || `art_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const entry: StoredArtifactEntry = {
        id,
        space: input.space,
        title: input.title,
        kind: input.kind,
        language: input.language,
        code: input.code,
        baseUrl: input.baseUrl,
        tainted: input.tainted,
        cspPolicy: input.cspPolicy,
        version: 1,
        updatedAt: new Date().toISOString(),
      };
      entries.set(keyFor(input.space, id), entry);
      return entry;
    },

    async patch(input) {
      const key = keyFor(input.space, input.artifactId);
      const existing = entries.get(key);
      if (!existing) {
        throw new Error(`未找到目标 Artifact (${input.artifactId})`);
      }
      const next: StoredArtifactEntry = {
        ...existing,
        title: input.title ?? existing.title,
        code: input.code !== undefined ? input.code : existing.code,
        tainted: input.tainted !== undefined ? (existing.tainted || input.tainted) : existing.tainted,
        version: existing.version + 1,
        updatedAt: new Date().toISOString(),
      };
      entries.set(key, next);
      return next;
    },

    async get(space, artifactId) {
      return entries.get(keyFor(space, artifactId)) ?? null;
    },
  };
}

export function createPersistentArtifactStoreAdapter(options?: {
  driver?: IVfsStorageDriver;
}): ArtifactStoreAdapter {
  const memoryAdapter = createInMemoryArtifactStoreAdapter();
  const driver = options?.driver;

  const resolvePath = (space: AgentSpace, id: string): string | null => {
    if (!driver) return null;
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `${driver.getBaseDir(space)}/derived/artifacts_${space}/${safeId}.json`;
  };

  const resolveDir = (space: AgentSpace): string | null => {
    if (!driver) return null;
    return `${driver.getBaseDir(space)}/derived/artifacts_${space}`;
  };

  return {
    async create(input) {
      const entry = await memoryAdapter.create(input);
      if (driver) {
        const filePath = resolvePath(entry.space, entry.id);
        const dirPath = resolveDir(entry.space);
        if (filePath && dirPath) {
          try {
            await driver.ensureDir(dirPath);
            await driver.writeText(filePath, JSON.stringify(entry));
          } catch (err) {
            void err;
          }
        }
      }
      return entry;
    },

    async patch(input) {
      const entry = await memoryAdapter.patch(input);
      if (driver) {
        const filePath = resolvePath(entry.space, entry.id);
        const dirPath = resolveDir(entry.space);
        if (filePath && dirPath) {
          try {
            await driver.ensureDir(dirPath);
            await driver.writeText(filePath, JSON.stringify(entry));
          } catch (err) {
            void err;
          }
        }
      }
      return entry;
    },

    async get(space, artifactId) {
      const cached = await memoryAdapter.get(space, artifactId);
      if (cached) {
        return cached;
      }
      if (driver) {
        const filePath = resolvePath(space, artifactId);
        if (filePath) {
          try {
            const exists = await driver.exists(filePath);
            if (exists) {
              const raw = await driver.readText(filePath);
              const parsed = JSON.parse(raw) as StoredArtifactEntry;
              if (parsed && parsed.space === space && parsed.id === artifactId) {
                await memoryAdapter.create({
                  space: parsed.space,
                  artifactId: parsed.id,
                  title: parsed.title,
                  kind: parsed.kind,
                  language: parsed.language,
                  code: parsed.code,
                  tainted: parsed.tainted,
                  cspPolicy: parsed.cspPolicy,
                  baseUrl: parsed.baseUrl,
                });
                return parsed;
              }
            }
          } catch (err) {
            void err;
          }
        }
      }
      return null;
    },
  };
}
