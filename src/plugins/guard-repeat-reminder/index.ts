/**
 * 防连续重复工具调用渐进提醒插件（对标 @deepseek-ai/dsh-repeat-tool-reminder）
 *
 * 挂载扩展点：
 * - tools/post-execute: 观察每次工具调用（含被拒调用），相同规范化参数连续触发阈值时，
 *   通过 additionalContexts 注入渐进提醒而不篡改/阻断原工具流程；
 * - agent/pre-step: 当本轮出现新的用户消息（如运行中 Steer 插话）时重置连续计数链；
 * - run:snapshot: 任务进入终态时回收内存记录，零内存泄漏。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  canonicalJsonStringify,
  type AgentMessage,
  type PixoryPluginModule,
  type PostToolDecision,
} from '../../agent-core';

const GENTLE_REMINDER =
  '<system-reminder>\n' +
  '检测到你正在使用完全相同的参数连续重复调用同一个工具。请先仔细分析上一次的返回结果；' +
  '若任务仍未完成，请尝试换用其他参数、其他工具或不同思路，避免机械重复。\n' +
  '</system-reminder>';

function buildDetailedReminder(toolName: string, count: number, argsPreview: string): string {
  return (
    '<system-reminder>\n' +
    '检测到重复工具调用循环风险：\n' +
    `- tool: ${toolName}\n` +
    `- consecutive_calls: ${count}\n` +
    `- arguments: ${argsPreview}\n` +
    '连续相同调用并未带来新进展。请勿再以完全相同的参数调用该工具；请结合已有结果切换策略，' +
    '若证据已充分请直接向用户总结回答。\n' +
    '</system-reminder>'
  );
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\*/g, '.*')}$`);
}

function validateThresholds(raw: number[]): number[] {
  if (raw.length === 0) {
    throw new Error('guard-repeat-reminder: thresholds 不能为空数组');
  }
  for (const val of raw) {
    if (!Number.isInteger(val) || val < 2) {
      throw new Error(`guard-repeat-reminder: 无效阈值 ${val}，每个阈值必须是 >= 2 的整数`);
    }
  }
  if (new Set(raw).size !== raw.length) {
    throw new Error('guard-repeat-reminder: thresholds 不能包含重复值');
  }
  return [...raw].sort((a, b) => a - b);
}

function previewArgs(canonical: string, maxChars: number): string {
  if (canonical.length <= maxChars) return canonical;
  return `${canonical.slice(0, maxChars)}… (+${canonical.length - maxChars} chars)`;
}

export const GuardRepeatReminderSettingsSchema = z.object({
  thresholds: z.array(z.number().int().min(2)).default([3, 5, 8]),
  include: z.array(z.string()).default([]),
  exclude: z.array(z.string()).default([]),
  argumentsPreviewChars: z.number().int().min(1).default(500),
});

export const guardRepeatReminderPlugin: PixoryPluginModule = {
  id: 'pixory.guard-repeat-reminder',
  apiVersion: PLUGIN_API_VERSION,
  name: '重复调用渐进提醒',
  version: '1.0.0',
  category: 'system',
  spacePolicy: 'all',
  settingsSchema: GuardRepeatReminderSettingsSchema,
  apply(ctx, rawConfig) {
    const cfg = GuardRepeatReminderSettingsSchema.parse(rawConfig ?? {});
    const thresholds = validateThresholds(cfg.thresholds);
    const thresholdSet = new Set(thresholds);
    const includePatterns = cfg.include.map(wildcardToRegExp);
    const excludePatterns = cfg.exclude.map(wildcardToRegExp);
    const previewCap = cfg.argumentsPreviewChars;

    const chains = new Map<string, { key: string; count: number }>();
    const lastUserIdByRun = new Map<string, string>();
    let seq = 0;

    const MAX_TRACKED_RUNS = 200;
    function setBounded<V>(map: Map<string, V>, key: string, val: V): void {
      if (map.has(key)) {
        map.delete(key);
      } else if (map.size >= MAX_TRACKED_RUNS) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) {
          map.delete(oldestKey);
        }
      }
      map.set(key, val);
    }

    const isTracked = (toolName: string): boolean => {
      if (includePatterns.length > 0 && !includePatterns.some((re) => re.test(toolName))) {
        return false;
      }
      return !excludePatterns.some((re) => re.test(toolName));
    };

    ctx.on('tools/post-execute', async (exec, _result, next): Promise<PostToolDecision> => {
      let reminderMsg: AgentMessage | undefined;
      if (isTracked(exec.toolName)) {
        const canonical = canonicalJsonStringify(exec.args);
        const key = `${exec.toolName}::${canonical}`;
        const prev = chains.get(exec.runId);
        const nextCount = prev && prev.key === key ? prev.count + 1 : 1;
        setBounded(chains, exec.runId, { key, count: nextCount });

        if (thresholdSet.has(nextCount)) {
          const text =
            nextCount === thresholds[0]
              ? GENTLE_REMINDER
              : buildDetailedReminder(exec.toolName, nextCount, previewArgs(canonical, previewCap));
          seq += 1;
          reminderMsg = {
            id: `repeat_reminder_${exec.runId}_${seq}`,
            role: 'user',
            isInternalReminder: true,
            content: text,
          };
        }
      }

      const downstream = await next();
      if (!reminderMsg) return downstream;
      return {
        ...downstream,
        additionalContexts: [reminderMsg, ...(downstream.additionalContexts ?? [])],
      };
    });

    ctx.on('agent/pre-step', async (stepCtx, next) => {
      let latestUserId: string | undefined;
      for (let i = stepCtx.messages.length - 1; i >= 0; i -= 1) {
        const msg = stepCtx.messages[i];
        if (msg.role === 'user' && !msg.isInternalReminder) {
          latestUserId = msg.id;
          break;
        }
      }
      if (latestUserId) {
        const prevUserId = lastUserIdByRun.get(stepCtx.runId);
        if (prevUserId && prevUserId !== latestUserId) {
          chains.delete(stepCtx.runId);
        }
        setBounded(lastUserIdByRun, stepCtx.runId, latestUserId);
      }
      return next();
    });

    ctx.on('run:snapshot', ({ snapshot }) => {
      if (snapshot.status === 'completed' || snapshot.status === 'aborted' || snapshot.status === 'failed') {
        chains.delete(snapshot.id);
        lastUserIdByRun.delete(snapshot.id);
      }
    });

    ctx.effect(() => {
      chains.clear();
      lastUserIdByRun.clear();
    });
  },
};

export default guardRepeatReminderPlugin;
