import type {
  AgentRunSnapshot,
  AgentStep,
  AgentToolIntentRecord,
} from '../kernel/types';

export interface TurnToolLedgerOptions {
  maxRuns?: number;
  maxCharsPerResult?: number;
}

function truncateString(str: string, maxLen: number): string {
  const chars = Array.from(str);
  if (chars.length <= maxLen) {
    return str;
  }
  return `${chars.slice(0, maxLen).join('')}...`;
}

/**
 * 将最近若干轮次已完成或中断的运行态编译为轻量结构化工具台账（Tool Ledger），
 * 确保多轮会话中模型清晰知悉先前执行过的工具、参数、执行状态及产出的工件/文档 URI。
 */
export function buildRecentRunsLedgerContext(
  runs: ReadonlyArray<AgentRunSnapshot>,
  options?: TurnToolLedgerOptions,
): string {
  const maxRuns = Math.max(1, Math.min(5, options?.maxRuns ?? 3));
  const maxChars = Math.max(60, Math.min(1000, options?.maxCharsPerResult ?? 240));

  if (!runs || runs.length === 0) {
    return '';
  }

  // 仅保留确实已完成工具调用或实际产出了工件的轮次；跳过 failed/aborted 搜索步骤，避免失败记忆污染重生成与后续回合
  const relevantRuns = [...runs]
    .filter((r) => {
      const hasCompletedTool = r.steps.some(
        (s) => s.kind === 'tool_call' && Boolean(s.toolName) && s.status === 'completed',
      );
      return hasCompletedTool || Boolean(r.artifacts && r.artifacts.length > 0);
    })
    .sort((a, b) => Date.parse(a.createdAt || '') - Date.parse(b.createdAt || ''))
    .slice(-maxRuns);

  if (relevantRuns.length === 0) {
    return '';
  }

  const sections: string[] = [];

  for (let rIdx = 0; rIdx < relevantRuns.length; rIdx += 1) {
    const run = relevantRuns[rIdx];
    const toolSteps = run.steps.filter(
      (s): s is AgentStep & { toolName: string } =>
        s.kind === 'tool_call' && Boolean(s.toolName) && s.status === 'completed',
    );

    if (toolSteps.length === 0 && (!run.artifacts || run.artifacts.length === 0)) {
      continue;
    }

    const lines: string[] = [`### 历史推演记录 (Run: ${run.id}, 状态: ${run.status})`];

    if (toolSteps.length > 0) {
      lines.push('已完成工具与执行结果:');
      for (const step of toolSteps) {
        const argsStr = step.argsSummary ? `(${truncateString(step.argsSummary, 120)})` : '';
        const resStr = step.resultSummary ? ` - 结果: ${truncateString(step.resultSummary, maxChars)}` : '';
        lines.push(`- ${step.toolName}${argsStr}: [成功]${resStr}`);
      }
    }

    if (run.artifacts && run.artifacts.length > 0) {
      lines.push('产出工件与可寻址文档:');
      for (const art of run.artifacts) {
        const uriText = art.uri ? ` | URI: ${art.uri}` : '';
        lines.push(`- [${art.kind}] "${art.title}" (ID: ${art.id}${uriText})`);
      }
    }

    sections.push(lines.join('\n'));
  }

  if (sections.length === 0) {
    return '';
  }

  return [
    '<recent_turn_tool_ledger>',
    '【历史轮次工具推演台账】',
    '以下为本会话最近几轮执行过的工具操作与生成的文档工件记录，供当前决策与引用参考，避免盲目重复调用：',
    sections.join('\n\n'),
    '</recent_turn_tool_ledger>',
  ].join('\n');
}

/**
 * 针对上一轮被外部物理中断（用户点击停止、切后台、超时）的未决工具意图，
 * 构造精准的恢复提示词（Open-Turn Recovery Note），
 * 严格区分 TOOL_OUTCOME_UNKNOWN（已发起但未能确认完成）与 TOOL_NOT_STARTED（未开始执行）。
 */
export function buildOpenTurnRecoveryNote(
  pendingIntents: ReadonlyArray<AgentToolIntentRecord>,
  lastRun?: AgentRunSnapshot | null,
): string {
  const isInterrupted =
    lastRun?.interrupted ||
    lastRun?.status === 'running' ||
    lastRun?.status === 'waiting_approval' ||
    lastRun?.status === 'aborted';

  const hasIntents = pendingIntents && pendingIntents.length > 0;

  if (!isInterrupted && !hasIntents) {
    return '';
  }

  const lines: string[] = [
    '<system-reminder>',
    '【上一轮执行中断恢复状态】',
    '上一轮推演任务在执行期间由于外部信号被中断。以下为未决工具的具体留存状态：',
  ];

  if (hasIntents) {
    for (const intent of pendingIntents) {
      if (intent.phase === 'unknown') {
        lines.push(
          `- 工具 ${intent.toolId} (callId: ${intent.callId}): 状态为 TOOL_OUTCOME_UNKNOWN。` +
            '（该工具调用已进入执行阶段，但未能在中断前确认宿主完成结果。若涉及写入操作，请先通过检索或检查确认是否已生效，切勿直接重复执行写操作）',
        );
      } else {
        lines.push(
          `- 工具 ${intent.toolId} (callId: ${intent.callId}): 状态为 TOOL_NOT_STARTED。` +
            '（该工具在调度前即被中止，尚未产生执行副作用）',
        );
      }
    }
  } else if (isInterrupted) {
    lines.push(
      `- 上一轮任务 (Run: ${lastRun?.id || 'unknown'}) 在输出过程中被中断，未产生未决工具副作用。`,
    );
  }

  lines.push('</system-reminder>');
  return lines.join('\n');
}
