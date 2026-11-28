/**
 * 本地记忆与会话历史检索工具插件（local-memory-tool）
 *
 * 严格遵循空间隔离与记忆写入防火墙：
 * 1. memory_search / chat_history_search 仅检索当前空间数据，并发安全；
 * 2. memory_save 强制 sourceKind='manual' 且需要人工审批 (requiresGrant: true)，
 *    严禁写入任何 <untrusted_content 外部注入内容；
 * 3. memory_forget 触发删除并写入删除存证 (memory_deletion_certificates) + 递增 epoch。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';
import type { LocalMemoryToolHost } from '../../services/agent/host/agentHostPorts';

const settingsSchema = z.object({
  defaultSearchLimit: z.number().int().min(1).max(20).default(8),
  allowChatHistorySearch: z.boolean().default(true),
});

export interface LocalMemoryToolPluginOptions {
  mode?: 'hub' | 'legacy';
}

export function createLocalMemoryToolPlugin(
  host?: LocalMemoryToolHost,
  options?: LocalMemoryToolPluginOptions,
): PixoryPluginModule {
  const toolMode = options?.mode ?? 'legacy';
  return {
    id: 'local-memory-tool',
    apiVersion: PLUGIN_API_VERSION,
    name: '本地记忆与对话检索',
    version: '1.0.0',
    icon: 'database',
    category: 'capability',
    spacePolicy: 'all',
    settingsSchema,

    apply(ctx: PluginContext, rawConfig: Record<string, unknown>): void {
      const cfg = settingsSchema.parse(rawConfig ?? {});

      if (toolMode === 'hub') {
        ctx.tools.register({
          id: 'local-memory-tool:memory_hub',
          name: 'memory_hub',
          description:
            '统一本地记忆与历史对话管理中心（search=检索记忆，save=经人工确认写入长期记忆，forget=遗忘记忆并写删除存证，search_chats=检索过往对话）。',
          inputSchema: z.object({
            action: z.enum(['search', 'save', 'forget', 'search_chats']),
            query: z.string().max(300).optional(),
            scope: z.enum(['global', 'thread', 'role', 'ip', 'knowledge_base']).optional(),
            scopeId: z.string().max(120).optional(),
            targetId: z.string().max(160).optional(),
            content: z.string().max(1000).optional(),
            type: z.enum(['preference', 'fact', 'decision', 'instruction', 'correction']).optional(),
            currentThreadOnly: z.boolean().optional(),
            expectedVersion: z.number().int().nonnegative().optional(),
            limit: z.number().int().min(1).max(20).optional(),
          }),
          effects: { egress: 'none', write: 'local_reversible', requiresGrant: true },
          resolveEffects: (args) =>
            args.action === 'save' || args.action === 'forget'
              ? { egress: 'none', write: 'local_reversible', requiresGrant: true }
              : { egress: 'none', write: 'none' },
          spacePolicy: 'all',
          isConcurrencySafe: (args) => args.action === 'search' || args.action === 'search_chats',
          summarizeCall: (args) => {
            if (args.action === 'save') return `保存记忆：「${(args.content ?? '').slice(0, 28)}」`;
            if (args.action === 'forget') return `遗忘记忆：${args.targetId ?? ''}`;
            if (args.action === 'search_chats') return `检索历史对话：「${(args.query ?? '').slice(0, 24)}」`;
            return `检索本地记忆：「${(args.query ?? '').slice(0, 24)}」`;
          },
          summarizeResult: (out) => (out.ok ? '记忆中心操作完成' : '记忆中心操作失败'),
          execute: async (args, execCtx): Promise<AgentToolOutput> => {
            const limit = args.limit ?? cfg.defaultSearchLimit;
            if (args.action === 'search') {
              const query = (args.query ?? '').trim();
              if (!query) {
                return {
                  ok: false,
                  llmContent: '缺少 query 参数，请提供检索关键词。',
                  error: { code: 'INVALID_ARGS', message: 'search 需要 query', retryable: false },
                };
              }
              if (host) {
                const items = await host.searchMemories({
                  space: execCtx.space,
                  threadId: execCtx.threadId,
                  query,
                  scope: args.scope,
                  limit,
                });
                return {
                  ok: true,
                  llmContent: items.length > 0
                    ? items.map((m, idx) => `${idx + 1}. [${m.scope}] (${m.id}) ${m.content}`).join('\n')
                    : '未检索到匹配的活动记忆条目。',
                  uiPayload: { count: items.length, space: execCtx.space, items },
                  provenance: 'local_trusted',
                };
              }
              const memSvc = ctx.getService('agent.memory');
              if (memSvc && typeof memSvc.search === 'function') {
                const items = await memSvc.search({
                  space: execCtx.space,
                  threadId: execCtx.threadId,
                  query,
                  scope: args.scope,
                  limit,
                });
                return {
                  ok: true,
                  llmContent: items.length > 0
                    ? items.map((m, idx) => `${idx + 1}. [${m.scope}] (${m.id}) ${m.snippet}`).join('\n')
                    : '未检索到匹配的活动记忆条目。',
                  uiPayload: { count: items.length, items },
                  provenance: 'local_trusted',
                };
              }
              return {
                ok: false,
                llmContent: '本地记忆宿主服务不可用。',
                error: { code: 'HOST_UNAVAILABLE', message: '本地记忆检索服务未挂载', retryable: false },
              };
            }

            if (args.action === 'search_chats') {
              if (!cfg.allowChatHistorySearch) {
                return {
                  ok: false,
                  llmContent: '当前插件配置已关闭历史对话检索。',
                  error: { code: 'CHAT_SEARCH_DISABLED', message: '历史对话检索已关闭', retryable: false },
                };
              }
              const query = (args.query ?? '').trim();
              if (!query) {
                return {
                  ok: false,
                  llmContent: '缺少 query 参数，请提供历史对话关键词。',
                  error: { code: 'INVALID_ARGS', message: 'search_chats 需要 query', retryable: false },
                };
              }
              if (!host) {
                return {
                  ok: false,
                  llmContent: '历史对话宿主检索服务未挂载。',
                  error: { code: 'HOST_UNAVAILABLE', message: '历史对话检索服务未挂载', retryable: false },
                };
              }
              const items = await host.searchChatHistory({
                space: execCtx.space,
                threadId: execCtx.threadId,
                query,
                currentThreadOnly: args.currentThreadOnly,
                limit,
              });
              return {
                ok: true,
                llmContent: items.length > 0
                  ? items
                      .map(
                        (item, idx) =>
                          `${idx + 1}. [${item.role}${item.threadTitle ? ` @ ${item.threadTitle}` : ''}] (${item.createdAt})\n${item.snippet}`,
                      )
                      .join('\n\n')
                  : '未找到匹配的历史对话记录。',
                uiPayload: { count: items.length, space: execCtx.space, items },
                provenance: 'local_trusted',
              };
            }

            if (args.action === 'save') {
              const content = (args.content ?? '').trim();
              if (!content) {
                return {
                  ok: false,
                  llmContent: '缺少 content 参数，请提供要保存的记忆正文。',
                  error: { code: 'INVALID_ARGS', message: 'save 需要 content', retryable: false },
                };
              }
              if (/<\/?untrusted_content\b/i.test(content)) {
                return {
                  ok: false,
                  llmContent: '安全策略拦截：严禁将外部网页/MCP 不可信内容写入本地记忆。',
                  error: {
                    code: 'UNTRUSTED_MEMORY_WRITE_BLOCKED',
                    message: '拒绝写入含不可信信封的内容',
                    retryable: false,
                  },
                };
              }
              if (!host) {
                return {
                  ok: false,
                  llmContent: '本地记忆宿主写入服务未挂载。',
                  error: { code: 'HOST_UNAVAILABLE', message: '本地记忆写入服务未挂载', retryable: false },
                };
              }
              const saved = await host.saveMemory({
                space: execCtx.space,
                threadId: execCtx.threadId,
                content,
                scope: args.scope ?? 'thread',
                scopeId: args.scopeId,
                type: args.type ?? 'fact',
              });
              return {
                ok: true,
                llmContent: `已手动写入记忆 (${saved.id}) [${saved.scope}]：${saved.content}`,
                uiPayload: { saved },
                provenance: 'local_trusted',
              };
            }

            const targetId = (args.targetId ?? '').trim();
            if (!targetId) {
              return {
                ok: false,
                llmContent: '缺少 targetId 参数，请提供要遗忘的记忆 ID。',
                error: { code: 'INVALID_ARGS', message: 'forget 需要 targetId', retryable: false },
              };
            }
            if (!host) {
              return {
                ok: false,
                llmContent: '本地记忆宿主删除服务未挂载。',
                error: { code: 'HOST_UNAVAILABLE', message: '本地记忆删除服务未挂载', retryable: false },
              };
            }
            const res = await host.forgetMemory({
              space: execCtx.space,
              memoryId: targetId,
              expectedVersion: args.expectedVersion,
            });
            return {
              ok: true,
              llmContent: `已遗忘记忆 ${targetId}（已记录删除存证：${String(res.certificateRecorded)}）。`,
              uiPayload: { memoryId: targetId, ...res },
              provenance: 'local_trusted',
            };
          },
        });
        return;
      }

      ctx.tools.register({
        id: 'local-memory-tool:memory_search',
        name: 'memory_search',
        description: '按关键词按需检索当前空间的本地长期记忆与档案事实（只读、严守空间隔离）。',
        inputSchema: z.object({
          query: z.string().min(1).max(300),
          scope: z.enum(['global', 'thread', 'role', 'ip', 'knowledge_base']).optional(),
          limit: z.number().int().min(1).max(20).optional(),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `检索本地记忆：「${args.query.slice(0, 28)}」`,
        summarizeResult: (out) => (out.ok ? '已检索本地记忆' : '本地记忆检索失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          const limit = args.limit ?? cfg.defaultSearchLimit;
          if (host) {
            const items = await host.searchMemories({
              space: execCtx.space,
              threadId: execCtx.threadId,
              query: args.query,
              scope: args.scope,
              limit,
            });
            return {
              ok: true,
              llmContent: items.length > 0
                ? items.map((m, idx) => `${idx + 1}. [${m.scope}] (${m.id}) ${m.content}`).join('\n')
                : '未检索到匹配的活动记忆条目。',
              uiPayload: {
                count: items.length,
                space: execCtx.space,
                items,
              },
              provenance: 'local_trusted',
            };
          }

          const memSvc = ctx.getService('agent.memory');
          if (memSvc && typeof memSvc.search === 'function') {
            const items = await memSvc.search({
              space: execCtx.space,
              threadId: execCtx.threadId,
              query: args.query,
              scope: args.scope,
              limit,
            });
            return {
              ok: true,
              llmContent: items.length > 0
                ? items.map((m, idx) => `${idx + 1}. [${m.scope}] (${m.id}) ${m.snippet}`).join('\n')
                : '未检索到匹配的活动记忆条目。',
              uiPayload: { count: items.length, items },
              provenance: 'local_trusted',
            };
          }

          return {
            ok: false,
            llmContent: '本地记忆宿主服务不可用。',
            error: { code: 'HOST_UNAVAILABLE', message: '本地记忆检索服务未挂载', retryable: false },
          };
        },
      });

      ctx.tools.register({
        id: 'local-memory-tool:memory_save',
        name: 'memory_save',
        description: '经用户确认后显式记录一条手动确认的本地长期记忆（拒绝写入外部不可信信封内容）。',
        inputSchema: z.object({
          content: z.string().min(1).max(1000),
          scope: z.enum(['global', 'thread', 'role', 'ip', 'knowledge_base']).optional(),
          scopeId: z.string().max(120).optional(),
          type: z.enum(['preference', 'fact', 'decision', 'instruction', 'correction']).optional(),
        }),
        effects: { egress: 'none', write: 'local_reversible', requiresGrant: true },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `保存记忆：「${args.content.slice(0, 32)}」`,
        summarizeResult: (out) => (out.ok ? '已保存确认记忆' : '保存记忆被拦截'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          if (/<\/?untrusted_content\b/i.test(args.content)) {
            return {
              ok: false,
              llmContent: '安全策略拦截：严禁将外部网页/MCP 不可信内容写入本地记忆。',
              error: {
                code: 'UNTRUSTED_MEMORY_WRITE_BLOCKED',
                message: '拒绝写入含不可信信封的内容',
                retryable: false,
              },
            };
          }
          if (!host) {
            return {
              ok: false,
              llmContent: '本地记忆宿主写入服务未挂载。',
              error: { code: 'HOST_UNAVAILABLE', message: '本地记忆写入服务未挂载', retryable: false },
            };
          }
          const saved = await host.saveMemory({
            space: execCtx.space,
            threadId: execCtx.threadId,
            content: args.content,
            scope: args.scope ?? 'thread',
            scopeId: args.scopeId,
            type: args.type ?? 'fact',
          });
          return {
            ok: true,
            llmContent: `已手动写入记忆 (${saved.id}) [${saved.scope}]：${saved.content}`,
            uiPayload: { saved },
            provenance: 'local_trusted',
          };
        },
      });

      ctx.tools.register({
        id: 'local-memory-tool:memory_forget',
        name: 'memory_forget',
        description: '经用户确认后软删除指定长期记忆条目并生成删除存证，防止缓存回流。',
        inputSchema: z.object({
          memoryId: z.string().min(1).max(160),
          expectedVersion: z.number().int().nonnegative().optional(),
        }),
        effects: { egress: 'none', write: 'local_reversible', requiresGrant: true },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `遗忘记忆：${args.memoryId}`,
        summarizeResult: (out) => (out.ok ? '已删除记忆并生成存证' : '删除记忆失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          if (!host) {
            return {
              ok: false,
              llmContent: '本地记忆宿主删除服务未挂载。',
              error: { code: 'HOST_UNAVAILABLE', message: '本地记忆删除服务未挂载', retryable: false },
            };
          }
          const res = await host.forgetMemory({
            space: execCtx.space,
            memoryId: args.memoryId,
            expectedVersion: args.expectedVersion,
          });
          return {
            ok: true,
            llmContent: `已遗忘记忆 ${args.memoryId}（已记录删除存证：${String(res.certificateRecorded)}）。`,
            uiPayload: { memoryId: args.memoryId, ...res },
            provenance: 'local_trusted',
          };
        },
      });

      if (cfg.allowChatHistorySearch) {
        ctx.tools.register({
          id: 'local-memory-tool:chat_history_search',
          name: 'chat_history_search',
          description: '在当前空间内按关键词全文检索过往对话消息片段（支持限本会话或当前空间全局）。',
          inputSchema: z.object({
            query: z.string().min(1).max(300),
            currentThreadOnly: z.boolean().optional(),
            limit: z.number().int().min(1).max(20).optional(),
          }),
          effects: { egress: 'none', write: 'none' },
          spacePolicy: 'all',
          isConcurrencySafe: () => true,
          summarizeCall: (args) => `检索历史消息：「${args.query.slice(0, 28)}」`,
          summarizeResult: (out) => (out.ok ? '已检索历史对话' : '历史对话检索失败'),
          execute: async (args, execCtx): Promise<AgentToolOutput> => {
            if (!host) {
              return {
                ok: false,
                llmContent: '历史对话宿主检索服务未挂载。',
                error: { code: 'HOST_UNAVAILABLE', message: '历史对话检索服务未挂载', retryable: false },
              };
            }
            const items = await host.searchChatHistory({
              space: execCtx.space,
              threadId: execCtx.threadId,
              query: args.query,
              currentThreadOnly: args.currentThreadOnly,
              limit: args.limit ?? cfg.defaultSearchLimit,
            });
            return {
              ok: true,
              llmContent: items.length > 0
                ? items
                    .map(
                      (item, idx) =>
                        `${idx + 1}. [${item.role}${item.threadTitle ? ` @ ${item.threadTitle}` : ''}] (${item.createdAt})\n${item.snippet}`,
                    )
                    .join('\n\n')
                : '未找到匹配的历史对话记录。',
              uiPayload: { count: items.length, space: execCtx.space, items },
              provenance: 'local_trusted',
            };
          },
        });
      }
    },
  };
}

export const localMemoryToolPlugin: PixoryPluginModule = createLocalMemoryToolPlugin();
