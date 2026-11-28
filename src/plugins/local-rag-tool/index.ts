/**
 * 本地知识库 / IP RAG 检索工具插件（local-rag-tool）
 *
 * 严格隔离 Normal / Personal 空间知识库与文档切片检索，并发安全只读。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentCitation,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';
import type { LocalRagToolHost } from '../../services/agent/host/agentHostPorts';

const settingsSchema = z.object({
  defaultTopK: z.number().int().min(1).max(12).default(6),
});

export function createLocalRagToolPlugin(host?: LocalRagToolHost): PixoryPluginModule {
  return {
    id: 'local-rag-tool',
    apiVersion: PLUGIN_API_VERSION,
    name: '本地知识库与 IP 检索',
    version: '1.0.0',
    icon: 'book-open',
    category: 'capability',
    spacePolicy: 'all',
    settingsSchema,

    apply(ctx: PluginContext, rawConfig: Record<string, unknown>): void {
      const cfg = settingsSchema.parse(rawConfig ?? {});

      ctx.tools.register({
        id: 'local-rag-tool:rag_search',
        name: 'rag_search',
        description: '检索当前空间绑定的 IP 资料、本地知识库或当前会话上传文档的高相关度片段，并附带引用来源。',
        inputSchema: z.object({
          query: z.string().min(1).max(400),
          ownerType: z.enum(['thread', 'ip', 'knowledge_base']).optional(),
          ownerId: z.string().max(160).optional(),
          limit: z.number().int().min(1).max(12).optional(),
          mode: z.enum(['hybrid', 'keyword']).optional(),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `检索资料库：「${args.query.slice(0, 28)}」`,
        summarizeResult: (out) =>
          out.ok ? `命中 ${out.citations?.length ?? 0} 条资料片段` : '资料库检索失败',
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          if (!host) {
            return {
              ok: false,
              llmContent: '本地 RAG 检索宿主服务未挂载。',
              error: {
                code: 'HOST_UNAVAILABLE',
                message: '本地 RAG 检索服务未注入',
                retryable: false,
              },
            };
          }

          const res = await host.searchRag({
            space: execCtx.space,
            threadId: execCtx.threadId,
            query: args.query,
            ownerType: args.ownerType ?? 'thread',
            ownerId: args.ownerId ?? execCtx.threadId,
            limit: args.limit ?? cfg.defaultTopK,
            mode: args.mode,
          });

          const citations: AgentCitation[] = res.snippets.map((s) => ({
            id: `rag_${s.chunkId}`,
            title: s.label || '本地资料',
            snippet: s.text.slice(0, 220),
            sourceType: 'knowledge',
            documentId: s.sourceId,
            chunkId: s.chunkId,
            score: s.score,
          }));

          const llmText = res.snippets.length > 0
            ? res.snippets
                .map(
                  (s, idx) =>
                    `[资料 ${idx + 1}: ${s.label} | score=${s.score.toFixed(2)}]\n${s.text}`,
                )
                .join('\n\n')
            : '当前空间资料库中未找到与该查询匹配的片段。';

          return {
            ok: true,
            llmContent: llmText,
            citations,
            uiPayload: {
              mode: res.mode,
              timedOut: res.timedOut,
              count: res.snippets.length,
            },
            provenance: 'local_trusted',
          };
        },
      });
    },
  };
}

export const localRagToolPlugin: PixoryPluginModule = createLocalRagToolPlugin();
