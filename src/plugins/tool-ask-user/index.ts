/**
 * 向用户追问交互插件（tool-ask-user）
 *
 * 对标 DeepSeek Harness (packages/interaction/tool-ask-user)：
 * 1. 注册 ask_user_question 工具，允许模型在遇到歧义、技术选型或关键偏好时向用户发起 1~3 个多选/单选问题；
 * 2. 联动 QuestionCoordinator 挂起执行并暂停 LoopGuard 计时器；
 * 3. 支持用户一键选择推荐项、多选或点击 [由 AI 自行决定] 跳过，零死锁无缝恢复推演。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentQuestionRequest,
  type AgentToolExecContext,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';
import type { QuestionCoordinator } from '../../agent-core/runtime/questionCoordinator';

const questionItemSchema = z.object({
  question: z.string().min(1, '问题不能为空'),
  options: z.array(z.string().min(1)).min(1, '选项列表不能为空'),
  is_multi_select: z.boolean().optional(),
  header: z.string().optional(),
});

const askUserParamsSchema = z.object({
  questions: z.array(questionItemSchema).min(1, '至少需提供 1 个问题').max(3, '单次最多提问 3 个问题'),
});

export interface ToolAskUserOptions {
  coordinator: QuestionCoordinator;
  pauseGuardTimer?: () => () => void;
}

export function createToolAskUserPlugin(options: ToolAskUserOptions): PixoryPluginModule {
  return {
    id: 'tool-ask-user',
    apiVersion: PLUGIN_API_VERSION,
    name: '用户追问交互',
    version: '1.0.0',
    category: 'system',
    spacePolicy: 'all',

    apply(ctx: PluginContext) {
      ctx.tools.register({
        id: 'tool-ask-user:ask_user_question',
        name: 'ask_user_question',
        description:
          '向用户提出 1 到 3 个明确的单选或多选问题，以在存在严重分歧、未明确的技术架构或关键偏好时澄清需求。选项无需包含“其它”；若有推荐选项，请以 "(Recommended)" 开头作为首项。',
        inputSchema: askUserParamsSchema,
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        timeoutMs: 5 * 60_000,
        summarizeCall: (args) => `向用户澄清问题 (${args.questions.length} 个)`,
        summarizeResult: (out) => (out.ok ? '用户已选择方案' : '追问已取消或跳过'),

        async execute(args, toolCtx): Promise<AgentToolOutput> {
          const questionId = `ques_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const request: AgentQuestionRequest = {
            id: questionId,
            space: ctx.space,
            threadId: toolCtx.threadId,
            runId: toolCtx.runId,
            stepIndex: toolCtx.stepIndex,
            questions: args.questions,
            createdAt: Date.now(),
            status: 'pending',
          };

          // 触发系统事件通知 UI 渲染追问卡片
          ctx.hooks.emit('run:question_requested', {
            question: request,
            space: ctx.space,
          });

          try {
            const response = await options.coordinator.requestQuestion({
              request,
              signal: toolCtx.signal,
              pauseGuardTimer: toolCtx.pauseGuardTimer ?? options.pauseGuardTimer,
            });

            ctx.hooks.emit('run:question_resolved', {
              questionId,
              runId: toolCtx.runId,
              response,
              space: ctx.space,
            });

            if (response.status === 'skipped' || response.skipped) {
              return {
                ok: true,
                llmContent: JSON.stringify({
                  status: 'skipped',
                  userAction: 'skipped',
                  guidance: '用户选择跳过由 AI 自行决定。请依据上下文与专业最佳实践做出最稳妥的选择继续完成任务。',
                }),
                uiPayload: { skipped: true },
              };
            }

            return {
              ok: true,
              llmContent: JSON.stringify({
                status: 'answered',
                userAction: 'answered',
                answers: response.answers ?? [],
              }),
              uiPayload: { answers: response.answers },
            };
          } catch (err) {
            ctx.hooks.emit('run:question_resolved', {
              questionId,
              runId: toolCtx.runId,
              response: { status: 'cancelled' },
              space: ctx.space,
            });
            throw err;
          }
        },
      });
    },
  };
}
