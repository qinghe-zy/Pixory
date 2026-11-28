/**
 * 系统管家 Agent 能力插件（system-assistant）
 *
 * 严格遵循 §22 直接可逆执行与透明确认卡规范：
 * 1. 只读检索工具（system_list_ips / system_navigate）并发安全；
 * 2. 可逆本地写工具（system_rename_assistant / system_create_role_card）在 taint=0 且
 *    system_assistant Profile 下经由内核 decideToolExecution 直接原子执行，并输出统一
 *    最小变更卡片数据与事务性撤销令牌（30min 有效 + 乐观并发锁）；
 * 3. system_undo_action 支持卡片一键撤销，若目标已被二次修改或过期则返回结构化冲突提示。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';
import type {
  SystemAssistantRenameUndoToken,
  SystemAssistantRoleUndoToken,
  SystemAssistantToolHost,
} from '../../services/agent/host/agentHostPorts';

const settingsSchema = z.object({
  allowDirectReversibleWrites: z.boolean().default(true),
});

const renameUndoTokenSchema = z.object({
  operation: z.literal('rename_assistant'),
  previousName: z.string().nullable(),
  appliedName: z.string(),
  expiresAt: z.string(),
});

const roleUndoTokenSchema = z.object({
  operation: z.literal('create_role_card'),
  roleCardId: z.string(),
  roleName: z.string(),
  updatedAt: z.string(),
  expiresAt: z.string(),
});

function createMissingHostOutput(toolName: string): AgentToolOutput {
  return {
    ok: false,
    llmContent: `系统管家宿主适配器未挂载，无法执行 ${toolName}。`,
    error: {
      code: 'HOST_UNAVAILABLE',
      message: `系统管家宿主能力未注入 (${toolName})`,
      retryable: false,
    },
  };
}

export function createSystemAssistantPlugin(host?: SystemAssistantToolHost): PixoryPluginModule {
  return {
    id: 'system-assistant',
    apiVersion: PLUGIN_API_VERSION,
    name: '系统管家操作',
    version: '1.0.0',
    icon: 'sliders',
    category: 'capability',
    spacePolicy: 'all',
    settingsSchema,

    apply(ctx: PluginContext): void {
      ctx.tools.register({
        id: 'system-assistant:system_list_ips',
        name: 'system_list_ips',
        description: '列出当前空间下的全部 IP 与系统导航路由入口（只读，严格空间隔离）。',
        inputSchema: z.object({
          includeRoutes: z.boolean().optional(),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        summarizeCall: () => '读取当前空间 IP 与功能入口',
        summarizeResult: (out) => (out.ok ? '已获取系统入口列表' : '读取系统入口失败'),
        execute: async (args, execCtx) => {
          if (!host) return createMissingHostOutput('system_list_ips');
          const ips = await host.listIps(execCtx.space);
          const routes = args.includeRoutes !== false ? host.listRoutes() : [];
          return {
            ok: true,
            llmContent: JSON.stringify({ space: execCtx.space, ips, routes }, null, 2),
            uiPayload: {
              cardType: 'system_directory',
              ipsCount: ips.length,
              routesCount: routes.length,
            },
            provenance: 'local_trusted',
          };
        },
      });

      ctx.tools.register({
        id: 'system-assistant:system_navigate',
        name: 'system_navigate',
        description: '准备跳转到指定系统功能页面（支持解析与校验目标 IP）。',
        inputSchema: z.object({
          route: z.string().min(1).max(80),
          ipId: z.number().int().positive().optional(),
          ipName: z.string().max(120).optional(),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        isConcurrencySafe: () => true,
        summarizeCall: (args) => `定位功能入口：${args.route}`,
        summarizeResult: (out) => (out.ok ? '已生成跳转入口' : '路由解析失败'),
        execute: async (args, execCtx) => {
          if (!host) return createMissingHostOutput('system_navigate');
          try {
            const nav = await host.prepareNavigation({
              space: execCtx.space,
              route: args.route,
              ipId: args.ipId,
              ipName: args.ipName,
            });
            return {
              ok: true,
              llmContent: `已定位目标页面「${nav.title}」(${nav.route})${nav.ipName ? `，关联 IP：${nav.ipName}` : ''}。`,
              uiPayload: {
                cardType: 'system_navigation',
                title: nav.title,
                route: nav.route,
                ipId: nav.ipId,
                ipName: nav.ipName,
                command: nav.command,
              },
              provenance: 'local_trusted',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `无法定位目标功能入口：${msg}`,
              error: {
                code: 'NAVIGATION_INVALID',
                message: msg,
                retryable: false,
                hintForModel: '请先调用 system_list_ips 查看可用路由与有效 ipId。',
              },
            };
          }
        },
      });

      ctx.tools.register({
        id: 'system-assistant:system_rename_assistant',
        name: 'system_rename_assistant',
        description: '修改当前空间系统管家的显示昵称（支持事务性一键撤销）。',
        inputSchema: z.object({
          newTitle: z.string().min(1).max(80),
        }),
        effects: { egress: 'none', write: 'local_reversible' },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `修改管家昵称为「${args.newTitle}」`,
        summarizeResult: (out) => (out.ok ? '管家昵称已更新' : '修改昵称失败'),
        execute: async (args, execCtx) => {
          if (!host) return createMissingHostOutput('system_rename_assistant');
          try {
            const undoToken = await host.renameAssistant({
              space: execCtx.space,
              newTitle: args.newTitle,
            });
            return {
              ok: true,
              llmContent: `已将伙伴昵称修改为「${undoToken.appliedName}」（原昵称：${undoToken.previousName ?? '默认'}）。`,
              undoToken: undoToken as unknown as Record<string, unknown>,
              uiPayload: {
                cardType: 'system_change',
                operation: 'rename_assistant',
                title: '已更新管家昵称',
                before: { name: undoToken.previousName },
                after: { name: undoToken.appliedName },
                undoToken,
              },
              provenance: 'local_trusted',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `修改昵称失败：${msg}`,
              error: {
                code: 'RENAME_FAILED',
                message: msg,
                retryable: false,
              },
            };
          }
        },
      });

      ctx.tools.register({
        id: 'system-assistant:system_create_role_card',
        name: 'system_create_role_card',
        description: '在当前空间创建一张新的角色卡（支持事务性撤销）。',
        inputSchema: z.object({
          name: z.string().min(1).max(80),
          description: z.string().max(1000).optional(),
          prompt: z.string().min(1).max(6000),
          firstMessage: z.string().max(2000).optional(),
        }),
        effects: { egress: 'none', write: 'local_reversible' },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `创建角色卡「${args.name}」`,
        summarizeResult: (out) => (out.ok ? '角色卡已创建' : '创建角色卡失败'),
        execute: async (args, execCtx) => {
          if (!host) return createMissingHostOutput('system_create_role_card');
          try {
            const undoToken = await host.createRoleCard({
              space: execCtx.space,
              name: args.name,
              description: args.description,
              prompt: args.prompt,
              firstMessage: args.firstMessage,
            });
            return {
              ok: true,
              llmContent: `已创建角色卡「${undoToken.roleName}」(ID: ${undoToken.roleCardId})。`,
              undoToken: undoToken as unknown as Record<string, unknown>,
              uiPayload: {
                cardType: 'system_change',
                operation: 'create_role_card',
                title: `已创建角色卡「${undoToken.roleName}」`,
                before: null,
                after: {
                  roleCardId: undoToken.roleCardId,
                  name: undoToken.roleName,
                },
                undoToken,
              },
              provenance: 'local_trusted',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `创建角色卡失败：${msg}`,
              error: {
                code: 'CREATE_ROLE_FAILED',
                message: msg,
                retryable: false,
              },
            };
          }
        },
      });

      ctx.tools.register({
        id: 'system-assistant:system_undo_action',
        name: 'system_undo_action',
        description: '基于乐观并发锁与撤销令牌回滚系统管家前一步的本地写操作。',
        inputSchema: z.object({
          undoToken: z.discriminatedUnion('operation', [renameUndoTokenSchema, roleUndoTokenSchema]),
        }),
        effects: { egress: 'none', write: 'local_reversible' },
        spacePolicy: 'all',
        isConcurrencySafe: () => false,
        summarizeCall: (args) => `撤销操作 (${args.undoToken.operation})`,
        summarizeResult: (out) => (out.ok ? '已回滚变更' : '撤销失败'),
        execute: async (args, execCtx) => {
          if (!host) return createMissingHostOutput('system_undo_action');
          try {
            if (args.undoToken.operation === 'rename_assistant') {
              const res = await host.undoRenameAssistant({
                space: execCtx.space,
                undoToken: args.undoToken as SystemAssistantRenameUndoToken,
              });
              return {
                ok: true,
                llmContent: `已撤销昵称修改，恢复为「${res.restoredName ?? '默认'}」。`,
                uiPayload: {
                  cardType: 'system_change_reverted',
                  operation: 'rename_assistant',
                  restoredName: res.restoredName,
                },
                provenance: 'local_trusted',
              };
            }
            const res = await host.undoRoleCard({
              space: execCtx.space,
              undoToken: args.undoToken as SystemAssistantRoleUndoToken,
            });
            return {
              ok: true,
              llmContent: `已撤销角色卡创建并归档 (${res.archivedRoleId})。`,
              uiPayload: {
                cardType: 'system_change_reverted',
                operation: 'create_role_card',
                archivedRoleId: res.archivedRoleId,
              },
              provenance: 'local_trusted',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const code = msg.startsWith('UNDO_EXPIRED:')
              ? 'UNDO_EXPIRED'
              : msg.startsWith('UNDO_CONFLICT:')
                ? 'UNDO_CONFLICT'
                : 'UNDO_FAILED';
            return {
              ok: false,
              llmContent: `撤销失败：${msg}`,
              error: {
                code,
                message: msg,
                retryable: false,
              },
            };
          }
        },
      });
    },
  };
}

export const systemAssistantPlugin: PixoryPluginModule = createSystemAssistantPlugin();
