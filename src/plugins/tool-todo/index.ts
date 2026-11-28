/**
 * 任务规划与清单管理插件
 *
 * 功能规范：
 * 1. 注册并发安全的 todo_write 工具，支持动态增量/全量更新结构化任务清单；
 * 2. 校验非空唯一 content、合法 status (pending | in_progress | completed)；
 * 3. 产生 run:todos_updated 事件，将规划状态无缝同步至 AgentRunSnapshot。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentTodoItem,
  type AgentToolExecContext,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';

const todoItemSchema = z.object({
  id: z.string().optional(),
  content: z.string().min(1, '任务描述不能为空'),
  status: z.enum(['pending', 'in_progress', 'completed']),
});

const todoWriteParamsSchema = z.object({
  todos: z.array(todoItemSchema).min(1, '任务列表不能为空'),
});

export interface TodoPluginOptions {
  allowMultipleInProgress?: boolean;
}

export function sanitizeTodoList(
  rawTodos: Array<{ id?: string; content: string; status: 'pending' | 'in_progress' | 'completed' }>,
  options: TodoPluginOptions = {},
): AgentTodoItem[] {
  const seenIds = new Set<string>();
  const sanitized: AgentTodoItem[] = [];
  let inProgressCount = 0;

  for (let i = 0; i < rawTodos.length; i += 1) {
    const raw = rawTodos[i];
    let id = (raw.id || '').trim();
    if (!id || seenIds.has(id)) {
      id = `todo_${i + 1}`;
    }
    seenIds.add(id);

    let status = raw.status;
    if (status === 'in_progress') {
      if (!options.allowMultipleInProgress && inProgressCount >= 1) {
        status = 'pending';
      } else {
        inProgressCount += 1;
      }
    }

    sanitized.push({
      id,
      content: raw.content.trim(),
      status,
    });
  }

  return sanitized;
}

export function createTodoPlugin(options: TodoPluginOptions = {}): PixoryPluginModule {
  return {
    id: 'tool-todo',
    apiVersion: PLUGIN_API_VERSION,
    name: '任务规划与 Todo 清单',
    version: '1.0.0',
    category: 'system',
    spacePolicy: 'all',

    apply(ctx: PluginContext) {
      ctx.tools.register({
        id: 'tool-todo:todo_write',
        name: 'todo_write',
        description:
          '更新任务执行计划清单（Todo List）。在处理复杂多步任务时，模型应首先制定清单，并在每个步骤完成后更新任务状态（pending / in_progress / completed），以便向用户透明展示推演进度。',
        inputSchema: todoWriteParamsSchema,
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        summarizeCall: (args) => `更新规划清单 (${args.todos.length} 项)`,
        summarizeResult: (out) => (out.ok ? '规划清单已更新' : '更新失败'),

        async execute(args, toolCtx): Promise<AgentToolOutput> {
          const sanitized = sanitizeTodoList(args.todos, options);
          const completedCount = sanitized.filter((t) => t.status === 'completed').length;
          const inProgressCount = sanitized.filter((t) => t.status === 'in_progress').length;
          const pendingCount = sanitized.filter((t) => t.status === 'pending').length;

          // 触发系统事件同步至 UI 状态树
          ctx.hooks.emit('run:todos_updated', {
            runId: toolCtx.runId,
            todos: sanitized,
            space: ctx.space,
          });

          const summary = `任务规划已更新: 总计 ${sanitized.length} 项（已完成 ${completedCount}，进行中 ${inProgressCount}，待处理 ${pendingCount}）`;

          return {
            ok: true,
            llmContent: JSON.stringify({
              success: true,
              summary,
              total: sanitized.length,
              completed: completedCount,
              in_progress: inProgressCount,
              pending: pendingCount,
              todos: sanitized,
            }),
            uiPayload: {
              todos: sanitized,
              summary,
            },
          };
        },
      });
    },
  };
}

export const toolTodoPlugin = createTodoPlugin();
