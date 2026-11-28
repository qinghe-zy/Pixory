/**
 * Agent 状态机展示纯函数集（src/components/agent/agentStepPresentation.ts）
 *
 * 零宿主/UI 框架依赖，供 AgentStepTimeline、AgentPluginDrawer、AgentCitationBar
 * 与 Node 单元测试共用，确保图标语义、动作文案、聚合标题、载荷预览格式保持唯一真实来源。
 */
import type {
  AgentCitationSourceType,
  AgentRunSnapshot,
  AgentStep,
} from '../../agent-core/kernel/types';

export type AgentIconName =
  | 'globe'
  | 'search'
  | 'browse'
  | 'edit'
  | 'code'
  | 'terminal'
  | 'plugin'
  | 'memory'
  | 'context'
  | 'sparkle'
  | 'shield'
  | 'check'
  | 'check-circle'
  | 'warning'
  | 'refresh'
  | 'stop'
  | 'chevron-down'
  | 'chevron-up'
  | 'chevron-right'
  | 'tree-corner'
  | 'external-link'
  | 'layers';

export const PROCESS_TITLE_MINIMUM_MS = 150;

type ActivityCategory =
  | 'webSearch'
  | 'webFetch'
  | 'rag'
  | 'memory'
  | 'docRead'
  | 'docEdit'
  | 'code'
  | 'artifact'
  | 'system'
  | 'mcp'
  | 'general';

function classifyStepActivity(
  step: Pick<AgentStep, 'kind' | 'toolName' | 'toolId'>,
): ActivityCategory {
  if (step.kind === 'native_search') return 'webSearch';
  const name = (step.toolName || step.toolId || '').toLowerCase();
  if (!name) return 'general';
  if (name.includes('web_search') || name === 'search_web' || name.includes('internet')) {
    return 'webSearch';
  }
  if (name.includes('web_fetch') || name.includes('url_fetch') || name.includes('fetch_url')) {
    return 'webFetch';
  }
  if (name.includes('rag') || name.includes('knowledge')) {
    return 'rag';
  }
  if (name.includes('memory')) {
    return 'memory';
  }
  if (name.includes('doc_patch') || name.includes('doc_write') || name.includes('doc_update')) {
    return 'docEdit';
  }
  if (name.includes('doc_') || name.includes('document')) {
    return 'docRead';
  }
  if (name.includes('js_') || name.includes('sandbox') || name.includes('eval')) {
    return 'code';
  }
  if (name.includes('artifact') || name.includes('viewfinder')) {
    return 'artifact';
  }
  if (name.includes('system_')) {
    return 'system';
  }
  if (name.startsWith('mcp') || name.includes(':')) {
    return 'mcp';
  }
  return 'general';
}

export function resolveStepIconName(
  step: Pick<AgentStep, 'kind' | 'toolName' | 'toolId'>,
): AgentIconName {
  if (step.kind === 'approval') return 'shield';
  if (step.kind === 'error') return 'warning';
  if (step.kind === 'thinking') return 'sparkle';
  if (step.kind === 'note' || step.kind === 'steering') return 'context';

  switch (classifyStepActivity(step)) {
    case 'webSearch':
      return 'search';
    case 'webFetch':
      return 'browse';
    case 'rag':
    case 'docRead':
      return 'search';
    case 'memory':
      return 'memory';
    case 'docEdit':
    case 'system':
      return 'edit';
    case 'code':
      return 'code';
    case 'artifact':
      return 'sparkle';
    case 'mcp':
      return 'plugin';
    case 'general':
    default:
      return 'terminal';
  }
}

export function resolvePluginIconName(pluginId: string): AgentIconName {
  switch (pluginId) {
    case 'web-search':
      return 'globe';
    case 'web-fetch':
      return 'browse';
    case 'local-rag-tool':
      return 'search';
    case 'local-memory-tool':
    case 'memory-core':
      return 'memory';
    case 'document-ops':
      return 'edit';
    case 'js-sandbox':
      return 'code';
    case 'artifact-studio':
      return 'sparkle';
    case 'system-assistant':
      return 'shield';
    case 'context-assembler':
    case 'context-compactor':
      return 'layers';
    case 'mcp-bridge':
    default:
      return 'plugin';
  }
}

export function resolveCitationIconName(sourceType: AgentCitationSourceType): AgentIconName {
  switch (sourceType) {
    case 'web':
      return 'globe';
    case 'document':
      return 'browse';
    case 'knowledge':
      return 'search';
    case 'memory':
      return 'memory';
    case 'mcp':
      return 'plugin';
    case 'chat':
    default:
      return 'context';
  }
}

const TOOL_HUMAN_TITLES: Readonly<Record<string, string>> = {
  web_search: '联网检索',
  web_fetch: '读取网页正文',
  local_rag_search: '检索知识库',
  local_memory_search: '检索本地记忆',
  memory_hub: '记忆检索与管理',
  doc_read: '读取文档内容',
  doc_outline: '读取文档大纲',
  doc_search: '检索文档片段',
  doc_patch: '更新文档内容',
  js_eval: '执行计算脚本',
  artifact_create: '生成交互视图',
  system_inspect_state: '读取应用配置',
  system_update_setting: '修改应用配置',
  system_undo_action: '撤销系统修改',
};

const LIGHT_READONLY_TOOLS = new Set([
  'web_search',
  'web_fetch',
  'local_rag_search',
  'rag_search',
  'local_memory_search',
]);

const INLINE_THINKING_TOOL_NAMES = new Set([
  'web_search',
  'web_fetch',
  'deepseek_web_search',
  'deepseek_read_url',
  'local_rag_search',
  'rag_search',
  'local_memory_search',
  'doc_inspect',
  'doc_read',
  'doc_outline',
  'doc_read_blocks',
  'doc_search',
  'js_eval',
]);

export function isInlineThinkingStep(step: AgentStep): boolean {
  return (
    step.kind === 'thinking' ||
    step.kind === 'native_search' ||
    step.kind === 'steering' ||
    step.kind === 'note' ||
    step.kind === 'tool_call' ||
    step.kind === 'approval' ||
    step.kind === 'error'
  );
}

export function extractInlineThinkingSteps(
  run: AgentRunSnapshot | null | undefined,
): AgentStep[] {
  if (!run || !Array.isArray(run.steps) || run.steps.length === 0) {
    return [];
  }
  return run.steps.filter(isInlineThinkingStep);
}

/**
 * 判定是否为纯检索型轻运行：无写操作/文档/工件/规划/审批/追问/纠偏，仅包含思考与只读搜索/记忆读取。
 * 此类轻运行可直接折叠进思考区块，主流程保持标准聊天般清爽。
 */
export function isLightSearchOnlyRun(run: AgentRunSnapshot | null | undefined): boolean {
  if (!run || !Array.isArray(run.steps) || run.steps.length === 0) {
    return false;
  }
  if (
    run.pendingApproval ||
    run.pendingQuestion ||
    (run.artifacts && run.artifacts.length > 0) ||
    (run.todos && run.todos.length > 0)
  ) {
    return false;
  }
  if (run.status === 'waiting_approval' || run.status === 'failed') {
    return false;
  }
  for (const step of run.steps) {
    if (step.kind === 'thinking') continue;
    if (step.kind === 'native_search') {
      continue;
    }
    if (step.kind !== 'tool_call') {
      return false;
    }
    const name = (step.toolName || step.toolId || '').toLowerCase();
    if (LIGHT_READONLY_TOOLS.has(name)) {
      continue;
    }
    if (name === 'memory_hub') {
      const argsText = (step.argsRaw || step.argsSummary || '').toLowerCase();
      if (argsText.includes('save') || argsText.includes('forget')) {
        return false;
      }
      continue;
    }
    return false;
  }
  return true;
}

export function formatHumanStepTitle(step: AgentStep): string {
  const toolName = step.toolName || step.toolId;
  if (step.kind === 'native_search') {
    return step.argsSummary ? `联网检索` : '原生联网检索';
  }
  if (toolName && TOOL_HUMAN_TITLES[toolName]) {
    return TOOL_HUMAN_TITLES[toolName];
  }
  if (toolName && toolName.startsWith('mcp_')) {
    const clean = toolName.replace(/^mcp_/, '').replace(/_/g, ' ');
    return `外部工具 ${clean}`;
  }
  if (step.title) {
    return step.title.replace(/^准备调用\s+/, '调用 ');
  }
  return toolName || '执行步骤';
}

/**
 * 对标 DeepSeek 手机端思考流内联节点语义转换（全量工具生命周期过程指引与自然语言短句）
 */
export function formatDeepSeekInlineStepTitle(step: AgentStep): string {
  const toolName = (step.toolName || step.toolId || '').toLowerCase();
  const isRunning = step.status === 'running';
  const isWaiting = step.status === 'waiting_approval';
  const isFailed = step.status === 'failed';
  const isDenied = step.status === 'denied';
  const isAborted = step.status === 'aborted';

  if (isWaiting) {
    return `等待确认 · ${formatHumanStepTitle(step)}`;
  }
  if (isDenied) {
    return `已拒绝 · ${formatHumanStepTitle(step)}`;
  }
  if (isRunning && step.detail && step.detail.trim().startsWith('正在')) {
    return step.detail.trim();
  }

  if (toolName === 'web_search' || step.kind === 'native_search') {
    if (isRunning) return '正在搜索网页…';
    if (isFailed || isAborted) return '联网搜索未成功';
    let count = step.citationsCount ?? 0;
    if (count <= 0 && (step.resultSummary || step.detail)) {
      const match = (step.resultSummary || step.detail || '').match(/(\d+)\s*(?:条|个)?(?:结果|网页|条相关)?/);
      if (match) {
        count = parseInt(match[1], 10);
      }
    }
    if (count > 0) return `搜索到 ${count} 个网页`;
    return step.resultSummary || '已完成联网搜索';
  }

  if (toolName === 'web_fetch' || toolName === 'deepseek_read_url') {
    if (isRunning) return '正在精读页面…';
    if (isFailed || isAborted) return '网页读取未成功';
    let count = 1;
    if (step.resultSummary || step.detail) {
      const match = (step.resultSummary || step.detail || '').match(/(\d+)\s*个?页面/);
      if (match) {
        count = parseInt(match[1], 10);
      }
    }
    return `已浏览 ${count} 个页面`;
  }

  if (toolName === 'js_eval') {
    if (isRunning) return '正在执行计算脚本…';
    if (isFailed || isAborted) return '计算脚本执行失败';
    return '已完成脚本计算';
  }

  if (toolName === 'artifact_create') {
    if (isRunning) return '正在生成交互视图…';
    if (isFailed || isAborted) return '交互视图生成失败';
    const titleSummary = (step.argsSummary || '').replace(/^创建交互式工件：/, '').trim();
    return titleSummary ? `已生成交互视图「${titleSummary}」` : '已生成交互视图';
  }

  if (toolName === 'artifact_patch') {
    if (isRunning) return '正在更新交互视图…';
    if (isFailed || isAborted) return '交互视图更新失败';
    return '已更新交互视图';
  }

  if (toolName === 'artifact_read') {
    if (isRunning) return '正在读取视图代码…';
    if (isFailed || isAborted) return '读取视图代码失败';
    return '已读取视图代码';
  }

  if (toolName === 'doc_create') {
    if (isRunning) return '正在生成结构化文档…';
    if (isFailed || isAborted) return '文档生成未完成';
    return '已生成结构化文档';
  }

  if (toolName === 'doc_batch_patch' || toolName === 'doc_patch') {
    if (isRunning) return '正在修订文档内容…';
    if (isFailed || isAborted) return '文档修订未完成';
    return '已更新文档内容';
  }

  if (toolName === 'doc_undo') {
    if (isRunning) return '正在回滚文档版本…';
    if (isFailed || isAborted) return '文档回滚失败';
    return '已回滚文档版本';
  }

  if (
    toolName === 'doc_inspect' ||
    toolName === 'doc_outline' ||
    toolName === 'doc_read' ||
    toolName === 'doc_read_blocks' ||
    toolName === 'doc_search'
  ) {
    if (isRunning) return '正在查阅文档片段…';
    if (isFailed || isAborted) return '文档查阅失败';
    return '已查阅文档内容';
  }

  if (toolName === 'rag_search' || toolName === 'local_rag_search') {
    if (isRunning) return '正在检索知识库…';
    if (isFailed || isAborted) return '知识库检索失败';
    const count = step.citationsCount ?? 0;
    if (count > 0) return `已检索 ${count} 条资料`;
    return '已检索知识库';
  }

  if (toolName === 'memory_hub' || toolName === 'local_memory_search') {
    const argsText = (step.argsRaw || step.argsSummary || '').toLowerCase();
    const isMutating = argsText.includes('save') || argsText.includes('forget');
    if (isMutating) {
      if (isRunning) return '正在更新本地记忆…';
      if (isFailed || isAborted) return '本地记忆更新未完成';
      return '已更新本地记忆';
    }
    if (isRunning) return '正在查阅记忆…';
    if (isFailed || isAborted) return '本地记忆查阅失败';
    return '已查阅本地记忆';
  }

  if (toolName === 'todo_write') {
    if (isRunning) return '正在规划执行步骤…';
    if (isFailed || isAborted) return '任务规划更新失败';
    return '已更新任务规划';
  }

  if (toolName === 'ask_user_question') {
    if (isRunning) return '等待补充偏好信息…';
    if (isFailed || isAborted) return '偏好确认未完成';
    return '已确认补充信息';
  }

  if (toolName === 'subagent_run') {
    if (isRunning) return '正在执行深度子任务调研…';
    if (isFailed || isAborted) return '子任务调研未完成';
    return '已完成子任务调研';
  }

  if (step.kind === 'steering') {
    return '中途补充指令';
  }

  if (step.kind === 'note') {
    return step.title || '阶段说明';
  }

  const baseTitle = formatHumanStepTitle(step);
  if (isFailed || isAborted) {
    return baseTitle.endsWith('失败') ? baseTitle : `${baseTitle}失败`;
  }
  if (isRunning) {
    return baseTitle.startsWith('正在') ? baseTitle : `正在${baseTitle}…`;
  }
  return baseTitle.startsWith('已') ? baseTitle : `已完成${baseTitle}`;
}

const CATEGORY_COMPLETED_LABEL: Readonly<Record<ActivityCategory, string>> = {
  webSearch: '联网检索',
  webFetch: '网页读取',
  rag: '知识库检索',
  memory: '记忆查询',
  docRead: '文档查阅',
  docEdit: '文档编辑',
  code: '脚本计算',
  artifact: '视图生成',
  system: '系统配置',
  mcp: '外部工具',
  general: '工具调用',
};

export function summarizeRunHeaderTitle(
  snapshot: Pick<AgentRunSnapshot, 'status'>,
  visibleSteps: AgentStep[],
): string {
  if (visibleSteps.length === 0) {
    return snapshot.status === 'running' ? '正在分析需求…' : '已处理';
  }

  const lastStep = visibleSteps[visibleSteps.length - 1];
  const activeStep =
    [...visibleSteps].reverse().find((s) => s.status === 'running' || s.status === 'waiting_approval') ??
    lastStep;

  if (snapshot.status === 'waiting_approval') {
    return `等待确认 · ${formatHumanStepTitle(activeStep)}`;
  }
  if (snapshot.status === 'running') {
    return formatHumanStepTitle(activeStep);
  }
  if (snapshot.status === 'aborted') {
    return `已中止 · ${visibleSteps.length} 步`;
  }

  const failedCount = visibleSteps.filter(
    (s) => s.status === 'failed' || s.status === 'denied',
  ).length;
  if (snapshot.status === 'failed' || failedCount > 0) {
    return `执行未完成 · ${visibleSteps.length} 步（${failedCount || 1} 项异常）`;
  }

  const categories: ActivityCategory[] = [];
  for (const step of visibleSteps) {
    const cat = classifyStepActivity(step);
    if (!categories.includes(cat)) {
      categories.push(cat);
    }
  }
  if (categories.length === 1) {
    return `已完成${CATEGORY_COMPLETED_LABEL[categories[0]]} · ${visibleSteps.length} 步`;
  }
  if (categories.length === 2) {
    return `已完成${CATEGORY_COMPLETED_LABEL[categories[0]]}与${CATEGORY_COMPLETED_LABEL[categories[1]]} · ${visibleSteps.length} 步`;
  }
  return `已完成 ${visibleSteps.length} 步协同处理`;
}

export function formatStepPayloadPreview(raw?: string, maxChars = 1200): string | null {
  if (!raw) return null;
  let cleaned = raw
    .replace(/<(?:pixory_)?untrusted_content\b[^>]*>/gi, '')
    .replace(/<\/(?:pixory_)?untrusted_content\b[^>]*>/gi, '')
    .trim();
  if (!cleaned) return null;

  if (
    (cleaned.startsWith('{') && cleaned.endsWith('}')) ||
    (cleaned.startsWith('[') && cleaned.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(cleaned) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        const primaryCodeKey = ['html', 'code', 'content', 'script', 'text', 'body'].find(
          (k) => typeof obj[k] === 'string' && (obj[k] as string).length > 40
        );
        if (primaryCodeKey) {
          const codeVal = (obj[primaryCodeKey] as string).trim();
          const metaEntries = Object.entries(obj).filter(([k]) => k !== primaryCodeKey);
          let preview = '';
          if (metaEntries.length > 0) {
            const metaHeader = metaEntries
              .map(([k, v]) => `// ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
              .join('\n');
            preview = `${metaHeader}\n\n${codeVal}`;
          } else {
            preview = codeVal;
          }
          if (preview.length <= maxChars) return preview;
          return `${preview.slice(0, maxChars)}\n…(已截断，共 ${preview.length} 字符)`;
        }
      }
      cleaned = JSON.stringify(parsed, null, 2);
    } catch {
      // 保留原始紧凑文本
    }
  }

  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars)}\n…(已截断，共 ${cleaned.length} 字符)`;
}

export function formatElapsedMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const remSec = Math.round(totalSec % 60);
  return `${mins}m ${remSec}s`;
}
