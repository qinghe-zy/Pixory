/**
 * 高可靠结构化文档协作插件（document-ops）
 *
 * 覆盖 §21 六大核心工具：
 * 1. 只读检索（doc_inspect / doc_read_blocks / doc_search）并发安全；
 * 2. 事务修补（doc_batch_patch / doc_undo / doc_create）强制独占屏障、CAS 检查点、
 *    updatedBlockIdMap 防漂移、失配邻近上下文自愈、写后 OOXML/Markdown 自检，并严守原件零覆写；
 * 3. 支持宿主 VfsWorkspace 注入，亦自带纯内存零配置后备工作区以便独立测试与轻量化运行。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentArtifactRef,
  type AgentSpace,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';
import type { DocumentOpsHost } from '../../services/agent/host/agentHostPorts';
import { encodeForIndex, buildFtsMatchQuery } from '../../services/agent/tools/cjkFts5Engine';
import { DocumentDriverRegistry } from '../../services/sandbox/drivers/driverRegistry';
import { MarkdownDriver } from '../../services/sandbox/drivers/markdownDriver';
import { DocxDriver, buildMinimalDocxBytes } from '../../services/sandbox/drivers/docxDriver';
import { normalizeBlockId, type DocumentBlockSkeleton, type PatchHunk } from '../../services/sandbox/drivers/baseDriver';

const settingsSchema = z.object({
  trackChangesDefault: z.boolean().default(true),
  atomicPatchDefault: z.boolean().default(true),
});

function computeStandaloneBlockIdMap(
  oldSkeletons: DocumentBlockSkeleton[],
  newSkeletons: DocumentBlockSkeleton[],
  hunks: PatchHunk[],
  driverMap?: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = { ...(driverMap || {}) };
  const touched = new Set(hunks.map((h) => normalizeBlockId(h.targetBlockId)));
  oldSkeletons.forEach((oldBlk, idx) => {
    if (!touched.has(normalizeBlockId(oldBlk.blockId)) && !touched.has('*') && !touched.has('all')) {
      return;
    }
    const candidate = newSkeletons[idx];
    if (candidate && candidate.blockId !== oldBlk.blockId && !out[oldBlk.blockId]) {
      out[oldBlk.blockId] = candidate.blockId;
    }
  });
  return out;
}

function createFallbackDocumentHost(): DocumentOpsHost {
  const registry = new DocumentDriverRegistry([new MarkdownDriver(), new DocxDriver()]);
  const buffers = new Map<string, string | Uint8Array>();
  const history = new Map<string, Array<{ checkpointId: string; stepIndex: number; content: string | Uint8Array }>>();

  const docKey = (space: AgentSpace, runId: string, uri: string) => `${space}:${runId}:${uri}`;

  const getContent = (space: AgentSpace, runId: string, uri: string, explicit?: string | Uint8Array) => {
    const k = docKey(space, runId, uri);
    if (explicit !== undefined) {
      buffers.set(k, explicit);
      return explicit;
    }
    const found = buffers.get(k);
    if (found === undefined) {
      throw new Error(`内存工作区未加载文档内容 (${uri})，请在首次调用时传入 content`);
    }
    return found;
  };

  return {
    async inspect(input) {
      const content = getContent(input.space, input.runId, input.documentUri, input.content);
      const driver = registry.getDriver(input.documentUri);
      const skeletons = await driver.inspectSkeleton(content);
      return { skeletons, content };
    },
    async readBlocks(input) {
      const content = getContent(input.space, input.runId, input.documentUri, input.content);
      const driver = registry.getDriver(input.documentUri);
      const skeletons = await driver.inspectSkeleton(content);
      const blocks = await driver.readBlocks(content, input.blockIds, { skeleton: skeletons });
      return { blocks };
    },
    async searchBlocks(input) {
      const content = getContent(input.space, input.runId, input.documentUri, input.content);
      const driver = registry.getDriver(input.documentUri);
      const skeletons = await driver.inspectSkeleton(content);
      const blockTexts = await driver.readBlocks(content, skeletons.map((s) => s.blockId), { skeleton: skeletons });
      const queryInfo = buildFtsMatchQuery(input.query);
      const tokens = queryInfo.tokens.length > 0 ? queryInfo.tokens : [input.query.trim().toLowerCase()];
      const lowerQ = input.query.trim().toLowerCase();
      const scored: Array<{ blockId: string; kind: string; score: number; excerpt: string }> = [];

      for (const sk of skeletons) {
        const text = blockTexts[normalizeBlockId(sk.blockId)] ?? blockTexts[sk.blockId] ?? sk.previewText;
        const indexed = encodeForIndex(text);
        let score = text.toLowerCase().includes(lowerQ) ? 5 : 0;
        for (const tok of tokens) {
          if (tok && (indexed.includes(tok) || text.toLowerCase().includes(tok))) score += 1;
        }
        if (score > 0) {
          scored.push({ blockId: sk.blockId, kind: sk.kind, score, excerpt: text.slice(0, 280) });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, input.limit ?? 8);
    },
    async patch(input) {
      const content = getContent(input.space, input.runId, input.documentUri, input.content);
      const k = docKey(input.space, input.runId, input.documentUri);
      const stack = history.get(k) ?? [];
      if (stack.length === 0) {
        stack.push({ checkpointId: 'initial', stepIndex: 0, content });
      }
      const driver = registry.getDriver(input.documentUri);
      const oldSkeletons = await driver.inspectSkeleton(content);
      const patchResult = await driver.applyPatchBatch(content, input.hunks, {
        atomic: input.atomic,
        trackChanges: input.trackChanges,
        skeleton: oldSkeletons,
      });

      const ok = patchResult.validationPassed !== false && patchResult.appliedCount > 0 && (!input.atomic || patchResult.appliedCount === patchResult.totalHunks);
      let newSkeletons = oldSkeletons;
      let checkpointId: string | undefined;

      if (ok) {
        const nextPayload: string | Uint8Array = patchResult.newBytes ?? patchResult.newContent ?? content;
        buffers.set(k, nextPayload);
        newSkeletons = await driver.inspectSkeleton(nextPayload);
        checkpointId = `chk_${input.runId}_${input.stepIndex}_${Date.now()}`;
        stack.push({ checkpointId, stepIndex: input.stepIndex, content: nextPayload });
        history.set(k, stack);
      }

      const updatedBlockIdMap = computeStandaloneBlockIdMap(
        oldSkeletons,
        newSkeletons,
        input.hunks,
        patchResult.updatedBlockIdMap,
      );

      return {
        patchResult: { ...patchResult, updatedBlockIdMap },
        updatedBlockIdMap,
        checkpointId,
        newSkeletons,
      };
    },
    async undo(input) {
      const k = docKey(input.space, input.runId, input.documentUri);
      const stack = history.get(k) ?? [];
      const target = input.checkpointId === 'initial'
        ? stack[0]
        : stack.find((item) => item.checkpointId === input.checkpointId || item.stepIndex === input.targetStepIndex) ?? stack[0];
      if (!target) {
        throw new Error(`未找到回滚检查点: ${input.checkpointId}`);
      }
      buffers.set(k, target.content);
      const driver = registry.getDriver(input.documentUri);
      const newSkeletons = await driver.inspectSkeleton(target.content);
      return {
        success: true,
        restoredCheckpointId: target.checkpointId,
        targetStepIndex: target.stepIndex,
        treeHash: `mem_${target.checkpointId}`,
        restoredContent: target.content,
        newSkeletons,
      };
    },
    async createDocument(input) {
      const lower = input.fileName.replace(/\\/g, '/').toLowerCase();
      if (lower.includes('assets/originals') || lower.includes('..')) {
        throw new Error('FORBIDDEN_ORIGINAL_ASSET_WRITE: 严禁写入原件目录或越界路径');
      }
      const cleanName = input.fileName.split('/').pop() || `doc_${Date.now()}.${input.format}`;
      const uri = `vfs://derived/${cleanName.endsWith(`.${input.format}`) ? cleanName : `${cleanName}.${input.format}`}`;
      const payload = input.format === 'docx'
        ? await buildMinimalDocxBytes(input.title || cleanName, input.content.split(/\r?\n/))
        : input.content;
      buffers.set(docKey(input.space, input.runId, uri), payload);
      const bytesWritten = typeof payload === 'string' ? new TextEncoder().encode(payload).byteLength : payload.byteLength;
      const artifact: AgentArtifactRef = {
        id: `doc_${Date.now().toString(36)}`,
        kind: 'document',
        title: input.title || cleanName,
        uri,
        charCount: typeof payload === 'string' ? payload.length : payload.byteLength,
      };
      return { artifact, bytesWritten };
    },
  };
}

export function createDocumentOpsPlugin(injectedHost?: DocumentOpsHost): PixoryPluginModule {
  const host = injectedHost ?? createFallbackDocumentHost();

  return {
    id: 'document-ops',
    apiVersion: PLUGIN_API_VERSION,
    name: '结构化文档精修引擎',
    version: '1.0.0',
    icon: 'file-text',
    category: 'capability',
    spacePolicy: 'all',
    settingsSchema,

    apply(ctx: PluginContext, rawConfig: Record<string, unknown>): void {
      const cfg = settingsSchema.parse(rawConfig ?? {});

      ctx.tools.register({
        id: 'document-ops:doc_inspect',
        name: 'doc_inspect',
        description: '扫描文档结构骨架并生成稳定块 ID ([[BLK_xxxx]]) 与摘要，不拉取全文内容。',
        inputSchema: z.object({
          documentUri: z.string().min(1),
          content: z.string().optional(),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `扫描文档骨架：${args.documentUri.split('/').pop()}`,
        summarizeResult: (out) => (out.ok ? '骨架扫描完成' : '骨架扫描失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          try {
            const res = await host.inspect({
              space: execCtx.space,
              runId: execCtx.runId,
              documentUri: args.documentUri,
              content: args.content,
            });
            return {
              ok: true,
              llmContent: JSON.stringify({
                totalBlocks: res.skeletons.length,
                blocks: res.skeletons.map((b) => ({
                  blockId: b.blockId,
                  kind: b.kind,
                  preview: b.previewText,
                })),
              }, null, 2),
              uiPayload: { totalBlocks: res.skeletons.length },
              provenance: 'local_trusted',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `文档骨架扫描失败：${msg}`,
              error: { code: 'DOC_INSPECT_FAILED', message: msg, retryable: false },
            };
          }
        },
      });

      ctx.tools.register({
        id: 'document-ops:doc_read_blocks',
        name: 'doc_read_blocks',
        description: '按稳定块 ID 列表 O(1) 按需读取指定段落或表格内容，严禁全量读取长文档。',
        inputSchema: z.object({
          documentUri: z.string().min(1),
          blockIds: z.array(z.string().min(1)).min(1).max(32),
          content: z.string().optional(),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `读取 ${args.blockIds.length} 个文档块`,
        summarizeResult: (out) => (out.ok ? '已提取指定文档块' : '读取文档块失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          try {
            const res = await host.readBlocks({
              space: execCtx.space,
              runId: execCtx.runId,
              documentUri: args.documentUri,
              blockIds: args.blockIds,
              content: args.content,
            });
            return {
              ok: true,
              llmContent: JSON.stringify(res.blocks, null, 2),
              uiPayload: { foundCount: Object.keys(res.blocks).length },
              provenance: 'local_trusted',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `读取文档块失败：${msg}`,
              error: { code: 'DOC_READ_FAILED', message: msg, retryable: false },
            };
          }
        },
      });

      ctx.tools.register({
        id: 'document-ops:doc_search',
        name: 'doc_search',
        description: '基于 CJK 双字与量词检索策略定位长文档中的相关块 ID 及上下文摘要。',
        inputSchema: z.object({
          documentUri: z.string().min(1),
          query: z.string().min(1).max(200),
          limit: z.number().int().min(1).max(20).optional(),
          content: z.string().optional(),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `文档内搜索：「${args.query}」`,
        summarizeResult: (out) => (out.ok ? '已完成文档检索' : '文档检索失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          try {
            const matches = await host.searchBlocks({
              space: execCtx.space,
              runId: execCtx.runId,
              documentUri: args.documentUri,
              query: args.query,
              limit: args.limit,
              content: args.content,
            });
            return {
              ok: true,
              llmContent: matches.length > 0
                ? matches.map((m, i) => `${i + 1}. ${m.blockId} [${m.kind}] score=${m.score}\n${m.excerpt}`).join('\n\n')
                : '文档中未找到与查询词匹配的段落。',
              uiPayload: { matchesCount: matches.length, matches },
              provenance: 'local_trusted',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `文档检索失败：${msg}`,
              error: { code: 'DOC_SEARCH_FAILED', message: msg, retryable: false },
            };
          }
        },
      });

      ctx.tools.register({
        id: 'document-ops:doc_batch_patch',
        name: 'doc_batch_patch',
        description: '在 VFS 沙箱副本上对指定稳定块实施原子级批量修改（返回 updatedBlockIdMap、检查点 ID 与失配自愈上下文）。',
        inputSchema: z.object({
          documentUri: z.string().min(1),
          hunks: z.array(z.object({
            targetBlockId: z.string().min(1),
            search: z.string().min(1),
            replace: z.string(),
            trackChanges: z.boolean().optional(),
            contextBefore: z.string().optional(),
            contextAfter: z.string().optional(),
          })).min(1).max(32),
          atomic: z.boolean().optional(),
          trackChanges: z.boolean().optional(),
          content: z.string().optional(),
        }),
        effects: { egress: 'none', write: 'local_reversible' },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `批量修补文档 (${args.hunks.length} 处)`,
        summarizeResult: (out) => (out.ok ? '文档修改已提交 CAS 检查点' : '文档修补未通过校验'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          try {
            const res = await host.patch({
              space: execCtx.space,
              runId: execCtx.runId,
              stepIndex: execCtx.stepIndex,
              documentUri: args.documentUri,
              hunks: args.hunks.map((h: PatchHunk) => ({
                ...h,
                trackChanges: h.trackChanges ?? args.trackChanges ?? cfg.trackChangesDefault,
              })),
              atomic: args.atomic ?? cfg.atomicPatchDefault,
              trackChanges: args.trackChanges ?? cfg.trackChangesDefault,
              content: args.content,
            });
            const ok = res.patchResult.validationPassed !== false && res.patchResult.appliedCount > 0;
            return {
              ok,
              llmContent: JSON.stringify({
                success: ok,
                appliedCount: res.patchResult.appliedCount,
                totalHunks: res.patchResult.totalHunks,
                checkpointId: res.checkpointId,
                updatedBlockIdMap: res.updatedBlockIdMap,
                validationPassed: res.patchResult.validationPassed ?? true,
                validationErrors: res.patchResult.validationErrors,
                diagnostics: res.patchResult.diagnostics,
              }, null, 2),
              uiPayload: {
                checkpointId: res.checkpointId,
                vfsTreeHash: res.vfsTreeHash,
                appliedCount: res.patchResult.appliedCount,
                updatedBlockIdMap: res.updatedBlockIdMap,
              },
              artifacts: ok
                ? [
                    {
                      id: `doc_${args.documentUri}`,
                      kind: 'document',
                      title: args.documentUri.split('/').pop() || args.documentUri,
                      uri: args.documentUri,
                      checkpointId: res.checkpointId,
                    },
                  ]
                : undefined,
              undoToken: res.checkpointId
                ? { tool: 'doc_undo', documentUri: args.documentUri, checkpointId: res.checkpointId }
                : undefined,
              provenance: 'local_trusted',
              error: ok
                ? undefined
                : {
                    code: res.patchResult.validationPassed === false ? 'XML_STRUCTURAL_VALIDATION_FAILED' : 'DOC_PATCH_MISMATCH',
                    message: '部分或全部修补未命中或写后结构自检未通过，请参考 diagnostics.neighborContext 修正后重试。',
                    retryable: true,
                    hintForModel: '请读取 diagnostics[i].neighborContext.currentText 并使用准确文本片段重新发起 doc_batch_patch。',
                  },
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `文档修补异常：${msg}`,
              error: { code: 'DOC_PATCH_ERROR', message: msg, retryable: false },
            };
          }
        },
      });

      ctx.tools.register({
        id: 'document-ops:doc_undo',
        name: 'doc_undo',
        description: '回滚文档工作区至指定 CAS 检查点，逐字节恢复历史版本与块索引。',
        inputSchema: z.object({
          documentUri: z.string().min(1),
          checkpointId: z.string().min(1),
          targetStepIndex: z.number().int().nonnegative().optional(),
        }),
        effects: { egress: 'none', write: 'local_reversible' },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `回滚文档至检查点 ${args.checkpointId}`,
        summarizeResult: (out) => (out.ok ? '已恢复至目标检查点' : '文档回滚失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          try {
            const res = await host.undo({
              space: execCtx.space,
              runId: execCtx.runId,
              documentUri: args.documentUri,
              checkpointId: args.checkpointId,
              targetStepIndex: args.targetStepIndex,
            });
            return {
              ok: res.success,
              llmContent: JSON.stringify({
                success: res.success,
                restoredCheckpointId: res.restoredCheckpointId,
                targetStepIndex: res.targetStepIndex,
                treeHash: res.treeHash,
                blocksCount: res.newSkeletons.length,
              }, null, 2),
              uiPayload: {
                restoredCheckpointId: res.restoredCheckpointId,
                treeHash: res.treeHash,
              },
              provenance: 'local_trusted',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `文档回滚失败：${msg}`,
              error: { code: 'DOC_UNDO_FAILED', message: msg, retryable: false },
            };
          }
        },
      });

      ctx.tools.register({
        id: 'document-ops:doc_create',
        name: 'doc_create',
        description: '在当前运行派生工作区创建新文档（支持 md / txt / csv / html / docx），绝不写入原件目录。',
        inputSchema: z.object({
          fileName: z.string().min(1).max(160),
          format: z.enum(['md', 'txt', 'csv', 'html', 'docx']),
          content: z.string().max(400_000),
          title: z.string().max(120).optional(),
        }),
        effects: { egress: 'none', write: 'local_deliverable' },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `创建派生文档：${args.fileName}`,
        summarizeResult: (out) => (out.ok ? '新文档已创建' : '创建文档被拒绝'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          try {
            const res = await host.createDocument({
              space: execCtx.space,
              runId: execCtx.runId,
              stepIndex: execCtx.stepIndex,
              fileName: args.fileName,
              format: args.format,
              content: args.content,
              title: args.title,
            });
            return {
              ok: true,
              llmContent: `已创建派生文档「${res.artifact.title}」(${res.artifact.uri ?? 'vfs'})，写入 ${res.bytesWritten} 字节。`,
              artifacts: [res.artifact],
              uiPayload: { artifact: res.artifact, bytesWritten: res.bytesWritten },
              provenance: 'local_derived',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `创建文档失败：${msg}`,
              error: { code: 'DOC_CREATE_FAILED', message: msg, retryable: false },
            };
          }
        },
      });
    },
  };
}

export const documentOpsPlugin: PixoryPluginModule = createDocumentOpsPlugin();
