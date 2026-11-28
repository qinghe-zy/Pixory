/**
 * Agent 抽象协议与核心类型定义 (提供商中立 - 零宿主依赖)
 *
 * 向后兼容门面：真实中立定义已下沉至 src/agent-core/protocol/types.ts。
 */
export type {
  AgentCitation,
  AgentContentPart,
  AgentImagePart,
  AgentMessage,
  AgentRedactedThinkingPart,
  AgentRole,
  AgentServerToolResultPart,
  AgentServerToolUsePart,
  AgentSpace,
  AgentTextPart,
  AgentThinkingPart,
  AgentToolCall,
  AgentToolCallPart,
  AgentToolResultPart,
  ContextPackerConfig,
  LoopDetectionState,
  ToolInvocationFingerprintInput,
} from '../../../agent-core/protocol/types';
