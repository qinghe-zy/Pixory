/**
 * Agent 插件宿主能力窄端口接口定义（Host Ports）
 *
 * 所有插件仅依赖此处声明的纯 TypeScript 类型端口，不直接依赖 src/database 或 src/ai，
 * 具体实现由 src/services/agent/host/agentHostAdapters.ts 在 Bootstrap 装配阶段注入。
 */
import type { AgentArtifactRef, AgentSpace } from '../../../agent-core/kernel/types';
import type {
  DocumentBlockSkeleton,
  PatchBatchResult,
  PatchHunk,
} from '../../sandbox/drivers/baseDriver';

export interface SystemAssistantRouteInfo {
  route: string;
  title: string;
  requiresIp: boolean;
}

export interface SystemAssistantRenameUndoToken {
  operation: 'rename_assistant';
  previousName: string | null;
  appliedName: string;
  expiresAt: string;
}

export interface SystemAssistantRoleUndoToken {
  operation: 'create_role_card';
  roleCardId: string;
  roleName: string;
  updatedAt: string;
  expiresAt: string;
}

export type SystemAssistantUndoToken =
  | SystemAssistantRenameUndoToken
  | SystemAssistantRoleUndoToken;

export interface SystemAssistantToolHost {
  listIps(space: AgentSpace): Promise<Array<{ id: number; name: string; createdAt?: string }>>;
  listRoutes(): SystemAssistantRouteInfo[];
  prepareNavigation(input: {
    space: AgentSpace;
    route: string;
    ipId?: number;
    ipName?: string;
  }): Promise<{
    route: string;
    title: string;
    ipId?: number;
    ipName?: string;
    command: { route: string; ipId?: number };
  }>;
  renameAssistant(input: {
    space: AgentSpace;
    newTitle: string;
  }): Promise<SystemAssistantRenameUndoToken>;
  undoRenameAssistant(input: {
    space: AgentSpace;
    undoToken: SystemAssistantRenameUndoToken;
  }): Promise<{ restoredName: string | null }>;
  createRoleCard(input: {
    space: AgentSpace;
    name: string;
    description?: string;
    prompt: string;
    firstMessage?: string;
  }): Promise<SystemAssistantRoleUndoToken>;
  undoRoleCard(input: {
    space: AgentSpace;
    undoToken: SystemAssistantRoleUndoToken;
  }): Promise<{ archivedRoleId: string }>;
}

export interface LocalMemorySearchItem {
  id: string;
  content: string;
  scope: string;
  importance?: number;
  updatedAt?: string;
}

export interface LocalChatHistorySearchItem {
  messageId: string;
  threadId: string;
  threadTitle?: string;
  role: string;
  snippet: string;
  createdAt: string;
}

export interface LocalMemoryCompactClaimItem {
  id: string;
  scopeType: 'global' | 'role' | 'ip' | 'knowledge_base' | 'thread' | 'branch';
  scopeId: string | null;
  predicate: string;
  valueDisplay: string;
  status: string;
  importance: number;
  lane: 'confirmed' | 'working' | 'archive';
}

export interface LocalMemoryToolHost {
  listCompactMemoryClaims?(input: {
    space: AgentSpace;
    threadId: string;
    roleCardId?: string | null;
    boundIpId?: number | null;
    boundKnowledgeBaseId?: string | null;
    limit?: number;
  }): Promise<LocalMemoryCompactClaimItem[]>;
  searchMemories(input: {
    space: AgentSpace;
    threadId: string;
    query: string;
    scope?: string;
    limit?: number;
  }): Promise<LocalMemorySearchItem[]>;
  saveMemory(input: {
    space: AgentSpace;
    threadId: string;
    content: string;
    scope?: 'global' | 'thread' | 'role' | 'ip' | 'knowledge_base';
    scopeId?: string | null;
    type?: 'preference' | 'fact' | 'decision' | 'instruction' | 'correction';
  }): Promise<{
    id: string;
    content: string;
    scope: string;
    sourceKind: 'manual';
  }>;
  forgetMemory(input: {
    space: AgentSpace;
    memoryId: string;
    expectedVersion?: number;
  }): Promise<{
    deleted: boolean;
    certificateRecorded: boolean;
  }>;
  searchChatHistory(input: {
    space: AgentSpace;
    threadId?: string;
    query: string;
    currentThreadOnly?: boolean;
    limit?: number;
  }): Promise<LocalChatHistorySearchItem[]>;
}

export interface LocalRagSearchResultItem {
  chunkId: string;
  sourceId: string;
  label: string;
  text: string;
  score: number;
  sourceType: 'document_chunk' | 'image_note';
  locator?: Record<string, unknown>;
}

export interface LocalRagToolHost {
  searchRag(input: {
    space: AgentSpace;
    threadId: string;
    query: string;
    ownerType?: 'thread' | 'ip' | 'knowledge_base';
    ownerId?: string;
    limit?: number;
    mode?: 'hybrid' | 'keyword';
  }): Promise<{
    mode: string;
    timedOut: boolean;
    snippets: LocalRagSearchResultItem[];
  }>;
}

export interface DocumentOpsHost {
  inspect(input: {
    space: AgentSpace;
    runId: string;
    documentUri: string;
    content?: string | Uint8Array;
  }): Promise<{
    skeletons: DocumentBlockSkeleton[];
    content: string | Uint8Array;
  }>;
  readBlocks(input: {
    space: AgentSpace;
    runId: string;
    documentUri: string;
    blockIds: string[];
    content?: string | Uint8Array;
  }): Promise<{
    blocks: Record<string, string>;
  }>;
  searchBlocks(input: {
    space: AgentSpace;
    runId: string;
    documentUri: string;
    query: string;
    limit?: number;
    content?: string | Uint8Array;
  }): Promise<Array<{
    blockId: string;
    kind: string;
    score: number;
    excerpt: string;
  }>>;
  patch(input: {
    space: AgentSpace;
    runId: string;
    stepIndex: number;
    documentUri: string;
    hunks: PatchHunk[];
    atomic?: boolean;
    trackChanges?: boolean;
    content?: string | Uint8Array;
  }): Promise<{
    patchResult: PatchBatchResult;
    updatedBlockIdMap: Record<string, string>;
    checkpointId?: string;
    vfsTreeHash?: string;
    newSkeletons: DocumentBlockSkeleton[];
  }>;
  undo(input: {
    space: AgentSpace;
    runId: string;
    documentUri: string;
    checkpointId: string;
    targetStepIndex?: number;
  }): Promise<{
    success: boolean;
    restoredCheckpointId: string;
    targetStepIndex: number;
    treeHash: string;
    restoredContent: string | Uint8Array | null;
    newSkeletons: DocumentBlockSkeleton[];
  }>;
  createDocument(input: {
    space: AgentSpace;
    runId: string;
    stepIndex: number;
    fileName: string;
    format: 'md' | 'txt' | 'csv' | 'html' | 'docx';
    content: string;
    title?: string;
  }): Promise<{
    artifact: AgentArtifactRef;
    checkpointId?: string;
    bytesWritten: number;
  }>;
}

export interface JsSandboxRunner {
  evaluate(input: {
    code: string;
    timeoutMs: number;
    signal: AbortSignal;
  }): Promise<{
    resultJson: string;
    logs: string[];
    durationMs: number;
  }>;
}

export interface StoredArtifactEntry {
  id: string;
  space: AgentSpace;
  title: string;
  kind: 'sandbox_html' | 'sandbox_svg' | 'document';
  language: string;
  code: string;
  baseUrl?: string;
  tainted: boolean;
  cspPolicy: string;
  version: number;
  updatedAt: string;
}

export interface ArtifactStoreAdapter {
  create(input: {
    space: AgentSpace;
    artifactId?: string;
    title: string;
    kind: 'sandbox_html' | 'sandbox_svg' | 'document';
    language: string;
    code: string;
    tainted: boolean;
    cspPolicy: string;
    baseUrl?: string;
  }): Promise<StoredArtifactEntry>;
  patch(input: {
    space: AgentSpace;
    artifactId: string;
    code?: string;
    title?: string;
    tainted?: boolean;
  }): Promise<StoredArtifactEntry>;
  get(space: AgentSpace, artifactId: string): Promise<StoredArtifactEntry | null>;
}
