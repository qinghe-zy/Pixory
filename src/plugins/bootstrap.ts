/**
 * Agent 插件与微内核唯一装配总入口（src/plugins/bootstrap.ts）
 *
 * 核心职责：
 * 1. 构建并治理 Normal / Personal 双空间物理隔离容器（CordisSpaceKernel + AgentDriver）；
 * 2. 统一注入宿主安全网关（AgentNetClient、AgentSecretStoreFacade、AgentHostAdapters）；
 * 3. 挂载全部系统插件（transport / loop / guards / memory / context / compactor / spill）
 *    与能力插件（system-assistant / local-memory-tool / local-rag-tool / document-ops /
 *    js-sandbox / artifact-studio / web-search / web-fetch / normal-only mcp-bridge）；
 * 4. 支持热启停、配置热更新（reconfigurePlugin）及锁屏秒级零残留销毁（suspendPersonalSpace）。
 */
import type {
  AgentLoopService,
  AgentNetClient,
  AgentSecretStoreFacade,
  AgentSpace,
  AgentTransportService,
  PixoryPluginModule,
  SessionContextMode,
} from '../agent-core/kernel/types';
import {
  CordisSpaceKernel,
  SpaceKernelRegistry,
  type RegisteredPluginInfo,
} from '../agent-core/kernel/cordisKernel';
import { ApprovalCoordinator } from '../agent-core/runtime/approvalCoordinator';
import { QuestionCoordinator } from '../agent-core/runtime/questionCoordinator';
import { AgentDriver } from '../agent-core/runtime/agentDriver';
import { createUniversalLoopPlugin } from '../agent-core/runtime/universalAgentLoop';
import { createPixoryTransportService, pixoryTransportPlugin } from '../services/agent/transport/pixoryTransportPlugin';
import { createAgentNetClient } from '../services/agent/host/agentNetClient';
import { createAgentSecretStoreFacade } from '../services/agent/host/agentSecretStoreFacade';
import type {
  ArtifactStoreAdapter,
  DocumentOpsHost,
  JsSandboxRunner,
  LocalMemoryToolHost,
  LocalRagToolHost,
  SystemAssistantToolHost,
} from '../services/agent/host/agentHostPorts';
import {
  createInMemoryArtifactStoreAdapter,
  createPersistentArtifactStoreAdapter,
  createPixoryDocumentWorkspaceHost,
  createPixoryMemoryCoreDeps,
  createPixoryMemoryToolHost,
  createPixoryRagToolHost,
  createPixorySystemAssistantHost,
} from '../services/agent/host/agentHostAdapters';
import { VfsWorkspaceManager } from '../services/agent/vfs/vfsWorkspace';
import { getVfsStorageDriver } from '../services/agent/vfs/vfsStorageDriver';
import { invalidateRagEngineCache } from '../ai/rag/pixoryRagBridge';
import { getProviderApiKeyForSpace } from '../ai/secureAiSettingsService';
import { runWithDatabaseSpace } from '../database';
import { agentPluginConfigRepository } from '../database/repositories/agentPluginConfigRepository';
import { aiProviderRepository } from '../database/repositories/aiProviderRepository';
import { guardRepeatReminderPlugin } from './guard-repeat-reminder/index';
import { guardTimeoutPlugin } from './guard-timeout/index';
import { createMemoryCorePlugin, memoryCorePlugin } from './memory-core/index';
import { contextAssemblerPlugin } from './context-assembler/index';
import { createContextCompactorPlugin, contextCompactorPlugin } from './context-compactor/index';
import {
  FileBackedSpillStore,
  InMemorySpillStore,
  createSpillPolicyPlugin,
  type SpillStore,
} from './spill-policy/index';
import { createSystemAssistantPlugin } from './system-assistant/index';
import { createLocalMemoryToolPlugin } from './local-memory-tool/index';
import { createLocalRagToolPlugin } from './local-rag-tool/index';
import { createDocumentOpsPlugin } from './document-ops/index';
import { createJsSandboxPlugin } from './js-sandbox/index';
import { createArtifactStudioPlugin } from './artifact-studio/index';
import { createWebSearchPlugin } from './web-search/index';
import { createWebFetchPlugin } from './web-fetch/index';
import { createTodoPlugin } from './tool-todo/index';
import { createToolAskUserPlugin } from './tool-ask-user/index';
import { createSubagentPlugin } from './subagent/index';
import {
  createMcpBridgePlugin,
  type McpBridgePluginOptions,
  type McpServerRuntimeConfig,
} from './mcp-bridge/index';

export interface RunBudgetInfo {
  budgetTokens: number;
  contextMode?: SessionContextMode;
}

const runBudgetRegistry = new Map<string, RunBudgetInfo>();

export function registerRunBudget(runId: string, budget: RunBudgetInfo): void {
  runBudgetRegistry.set(runId, budget);
}

export function unregisterRunBudget(runId: string): void {
  runBudgetRegistry.delete(runId);
}

export interface PersistedPluginConfigItem {
  pluginId: string;
  enabled: boolean;
  settings: Record<string, unknown>;
}

export interface BootstrapAgentOptions {
  agentEnabled?: boolean;
  netClient?: AgentNetClient;
  secretStore?: AgentSecretStoreFacade;
  transportService?: AgentTransportService;
  loopService?: AgentLoopService;
  approvalCoordinator?: ApprovalCoordinator;
  approvalCoordinators?: Partial<Record<AgentSpace, ApprovalCoordinator>>;
  questionCoordinator?: QuestionCoordinator;
  questionCoordinators?: Partial<Record<AgentSpace, QuestionCoordinator>>;
  vfsWorkspace?: VfsWorkspaceManager;
  spillStores?: Record<AgentSpace, SpillStore>;
  systemAssistantHost?: SystemAssistantToolHost;
  memoryToolHost?: LocalMemoryToolHost;
  ragToolHost?: LocalRagToolHost;
  documentOpsHost?: DocumentOpsHost;
  jsSandboxRunner?: JsSandboxRunner;
  artifactStore?: ArtifactStoreAdapter;
  mcpOptions?: McpBridgePluginOptions;
  configLoader?: (space: AgentSpace) => Promise<PersistedPluginConfigItem[]>;
  enableCapabilityPlugins?: boolean;
  enableExperimentalSubagent?: boolean;
  useDefaultPixoryHosts?: boolean;
  invalidateRagCacheFn?: (space: AgentSpace) => void;
}

export function createSqlitePluginConfigLoader(): (space: AgentSpace) => Promise<PersistedPluginConfigItem[]> {
  return async function loadFromSqlite(space: AgentSpace): Promise<PersistedPluginConfigItem[]> {
    try {
      return await runWithDatabaseSpace(space, async (db) => {
        const configs = await agentPluginConfigRepository.listPluginConfigs(db);
        const items: PersistedPluginConfigItem[] = configs.map((row) => ({
          pluginId: row.pluginId,
          enabled: row.enabled,
          settings: row.settings,
        }));

        if (space === 'normal') {
          const servers = await agentPluginConfigRepository.listMcpServers(db);
          if (servers.length > 0) {
            const mappedServers: McpServerRuntimeConfig[] = servers.map((s) => ({
              id: s.id,
              name: s.name,
              transport: 'streamable_http',
              url: s.url,
              enabled: true,
              allowLan: s.lan,
              enabledTools: s.enabledTools,
              pinnedToolsDigest: s.toolsDigest ?? undefined,
            }));
            const existingMcp = items.find((i) => i.pluginId === 'mcp-bridge');
            if (existingMcp) {
              existingMcp.settings = { ...existingMcp.settings, servers: mappedServers };
            } else {
              items.push({
                pluginId: 'mcp-bridge',
                enabled: true,
                settings: { servers: mappedServers },
              });
            }
          }
        }

        return items;
      });
    } catch (err) {
      void err;
      return [];
    }
  };
}

function resolvePersistedEntry(
  persistedMap: Map<string, PersistedPluginConfigItem>,
  pluginId: string,
  defaultEnabled = true,
): { enabled: boolean; config: Record<string, unknown> } {
  // 核心稳定性防线：协作式工具超时守护作为系统底线必须常驻生效，即使历史配置禁用也强制启用
  if (pluginId === 'pixory.guard-timeout') {
    return { enabled: true, config: {} };
  }
  const saved = persistedMap.get(pluginId);
  if (!saved) {
    return { enabled: defaultEnabled, config: {} };
  }
  return {
    enabled: saved.enabled,
    config: saved.settings,
  };
}

export async function bootstrapAgentSpace(
  registry: SpaceKernelRegistry,
  space: AgentSpace,
  options: BootstrapAgentOptions = {},
): Promise<CordisSpaceKernel> {
  const kernel = registry.getKernel(space);
  const spillStore =
    options.spillStores?.[space] ??
    new FileBackedSpillStore({ driver: getVfsStorageDriver() });
  const usePixoryHosts = options.useDefaultPixoryHosts !== false;

  const baseSecretStore = options.secretStore ?? createAgentSecretStoreFacade();
  const effectiveSecretStore: AgentSecretStoreFacade =
    !options.secretStore && usePixoryHosts
      ? {
          ...baseSecretStore,
          async get(targetSpace, pluginId, field) {
            const direct = await baseSecretStore.get(targetSpace, pluginId, field);
            if (direct) return direct;
            if (
              (pluginId === 'web-search' || pluginId === 'web-fetch') &&
              field === 'deepseek_api_key'
            ) {
              try {
                // 同空间同源复用：严格限定从 targetSpace 查询 DeepSeek Provider，绝不跨空间回退读取
                const providers = await runWithDatabaseSpace(targetSpace, (db) =>
                  aiProviderRepository.listProviders(db),
                );
                const deepseekProvider = providers.find(
                  (p) =>
                    p.providerType === 'deepseek' ||
                    p.id === 'deepseek' ||
                    Boolean(p.baseUrl && p.baseUrl.includes('api.deepseek.com')),
                );
                if (deepseekProvider) {
                  return await getProviderApiKeyForSpace(targetSpace, deepseekProvider.id);
                }
              } catch (err) {
                void err;
              }
            }
            return null;
          },
        }
      : baseSecretStore;

  // 1. 注入核心安全网关与全局开关
  kernel.provide('agent.enabled', options.agentEnabled ?? true);
  kernel.provide('agent.net', options.netClient ?? createAgentNetClient());
  kernel.provide('agent.secrets', effectiveSecretStore);

  const persistedMap = new Map<string, PersistedPluginConfigItem>();
  if (options.configLoader) {
    const rows = await options.configLoader(space).catch((err) => {
      void err;
      return [] as PersistedPluginConfigItem[];
    });
    for (const row of rows) {
      persistedMap.set(row.pluginId, row);
    }
  }

  const registerWithSavedConfig = async (mod: PixoryPluginModule, defaultEnabled = true): Promise<void> => {
    const resolved = resolvePersistedEntry(persistedMap, mod.id, defaultEnabled);
    await kernel.registerPlugin(mod, resolved);
  };

  // 2. 装配系统级基础插件
  if (options.transportService) {
    kernel.provide('agent.transport', options.transportService);
  } else {
    const resolved = resolvePersistedEntry(persistedMap, pixoryTransportPlugin.id, true);
    await kernel.registerPlugin(pixoryTransportPlugin, resolved);
    if (!kernel.hasService('agent.transport')) {
      kernel.provide('agent.transport', createPixoryTransportService());
    }
  }

  const spaceCoordinator = options.approvalCoordinators?.[space] ?? options.approvalCoordinator;
  const spaceQuestionCoordinator =
    options.questionCoordinators?.[space] ?? options.questionCoordinator ?? new QuestionCoordinator();

  if (options.loopService) {
    kernel.provide('agent.loop', options.loopService);
  } else {
    await registerWithSavedConfig(
      createUniversalLoopPlugin({
        approvalCoordinator: spaceCoordinator,
        questionCoordinator: spaceQuestionCoordinator,
      }),
      true,
    );
  }

  const memHost = options.memoryToolHost ?? (usePixoryHosts ? createPixoryMemoryToolHost() : undefined);

  await registerWithSavedConfig(guardRepeatReminderPlugin, true);
  await registerWithSavedConfig(guardTimeoutPlugin, true);
  await registerWithSavedConfig(
    memHost ? createMemoryCorePlugin(createPixoryMemoryCoreDeps(memHost)) : memoryCorePlugin,
    true,
  );
  await registerWithSavedConfig(contextAssemblerPlugin, true);
  await registerWithSavedConfig(
    createContextCompactorPlugin({
      getBudgetTokens: (runId) => runBudgetRegistry.get(runId)?.budgetTokens,
      getContextMode: (runId) => runBudgetRegistry.get(runId)?.contextMode,
    }),
    true,
  );
  kernel.provide('agent.spillStore', spillStore);
  await registerWithSavedConfig(createSpillPolicyPlugin({ store: spillStore }), true);

  // 3. 装配热插拔能力插件
  if (options.enableCapabilityPlugins !== false) {
    const vfsWorkspace = options.vfsWorkspace ?? new VfsWorkspaceManager();

    const sysHost = options.systemAssistantHost ?? (usePixoryHosts ? createPixorySystemAssistantHost() : undefined);
    const ragHost = options.ragToolHost ?? (usePixoryHosts ? createPixoryRagToolHost() : undefined);
    const docHost = options.documentOpsHost ?? (usePixoryHosts ? createPixoryDocumentWorkspaceHost({ vfsWorkspace }) : undefined);
    const artifactStore =
      options.artifactStore ??
      (usePixoryHosts
        ? createPersistentArtifactStoreAdapter({ driver: getVfsStorageDriver() })
        : createInMemoryArtifactStoreAdapter());

    kernel.provide('agent.artifactStore', artifactStore);

    await registerWithSavedConfig(createSystemAssistantPlugin(sysHost), true);
    await registerWithSavedConfig(createLocalMemoryToolPlugin(memHost, { mode: 'hub' }), true);
    await registerWithSavedConfig(createLocalRagToolPlugin(ragHost), true);
    await registerWithSavedConfig(createDocumentOpsPlugin(docHost), true);
    await registerWithSavedConfig(createJsSandboxPlugin(options.jsSandboxRunner), true);
    await registerWithSavedConfig(createArtifactStudioPlugin(artifactStore), true);
    await registerWithSavedConfig(createWebSearchPlugin(), true);
    await registerWithSavedConfig(createWebFetchPlugin(), true);
    await registerWithSavedConfig(createTodoPlugin(), true);
    await registerWithSavedConfig(createToolAskUserPlugin({ coordinator: spaceQuestionCoordinator }), true);
    if (options.enableExperimentalSubagent === true) {
      await registerWithSavedConfig(createSubagentPlugin(), true);
    }

    // §13.4 硬隔离：MCP 仅允许在 Normal 空间装载，Personal 空间物理跳过
    if (space === 'normal') {
      await registerWithSavedConfig(createMcpBridgePlugin(options.mcpOptions), true);
    }
  }

  return kernel;
}

export interface AgentRuntimeContainer {
  readonly registry: SpaceKernelRegistry;
  bootSpace(space: AgentSpace): Promise<CordisSpaceKernel>;
  getKernel(space: AgentSpace): CordisSpaceKernel;
  getDriver(space: AgentSpace, threadId?: string): AgentDriver;
  getQuestionCoordinator(space: AgentSpace): QuestionCoordinator;
  isAgentEnabled(space: AgentSpace): boolean;
  setAgentEnabled(space: AgentSpace, enabled: boolean): void;
  listPlugins(space: AgentSpace): RegisteredPluginInfo[];
  setPluginEnabled(space: AgentSpace, pluginId: string, enabled: boolean): Promise<RegisteredPluginInfo>;
  reloadPluginConfig(
    space: AgentSpace,
    pluginId: string,
    config: Record<string, unknown>,
    enabled?: boolean,
  ): Promise<RegisteredPluginInfo>;
  suspendPersonalSpace(): Promise<void>;
  disposeAll(): Promise<void>;
}

export function createAgentRuntimeContainer(options: BootstrapAgentOptions = {}): AgentRuntimeContainer {
  const registry = new SpaceKernelRegistry();
  const drivers = new Map<string, AgentDriver>();
  const questionCoordinators: Record<AgentSpace, QuestionCoordinator> = {
    normal: options.questionCoordinators?.normal ?? options.questionCoordinator ?? new QuestionCoordinator(),
    personal: options.questionCoordinators?.personal ?? options.questionCoordinator ?? new QuestionCoordinator(),
  };
  const vfsWorkspace = options.vfsWorkspace ?? new VfsWorkspaceManager();
  const vfsStorageDriver = getVfsStorageDriver();
  const spillStores: Record<AgentSpace, SpillStore> = options.spillStores ?? {
    normal: new FileBackedSpillStore({ driver: vfsStorageDriver }),
    personal: new FileBackedSpillStore({ driver: vfsStorageDriver }),
  };
  const agentEnabledBySpace: Record<AgentSpace, boolean> = {
    normal: options.agentEnabled ?? true,
    personal: options.agentEnabled ?? true,
  };
  const invalidateRag = options.invalidateRagCacheFn ?? ((space: AgentSpace) => invalidateRagEngineCache(space));

  const driverKey = (space: AgentSpace, threadId?: string): string => `${space}:${threadId || '__default__'}`;

  const ensureDriver = (space: AgentSpace, threadId?: string): AgentDriver => {
    const key = driverKey(space, threadId);
    let driver = drivers.get(key);
    if (!driver) {
      const kernel = registry.getKernel(space);
      driver = new AgentDriver({
        space,
        loop: () => {
          const svc = kernel.getService('agent.loop');
          if (!svc) {
            throw new Error(`空间 ${space} 的 agent.loop 服务尚未装配`);
          }
          return svc;
        },
        hooks: kernel,
      });
      drivers.set(key, driver);
    }
    return driver;
  };

  return {
    registry,

    async bootSpace(space: AgentSpace): Promise<CordisSpaceKernel> {
      const kernel = await bootstrapAgentSpace(registry, space, {
        ...options,
        vfsWorkspace,
        spillStores,
        questionCoordinators,
        agentEnabled: agentEnabledBySpace[space],
      });
      ensureDriver(space);
      return kernel;
    },

    getKernel(space: AgentSpace): CordisSpaceKernel {
      return registry.getKernel(space);
    },

    getDriver(space: AgentSpace, threadId?: string): AgentDriver {
      return ensureDriver(space, threadId);
    },

    getQuestionCoordinator(space: AgentSpace): QuestionCoordinator {
      return questionCoordinators[space];
    },

    isAgentEnabled(space: AgentSpace): boolean {
      const kernelEnabled = registry.hasKernel(space)
        ? registry.getKernel(space).getService('agent.enabled')
        : undefined;
      return kernelEnabled ?? agentEnabledBySpace[space];
    },

    setAgentEnabled(space: AgentSpace, enabled: boolean): void {
      agentEnabledBySpace[space] = enabled;
      if (registry.hasKernel(space)) {
        registry.getKernel(space).provide('agent.enabled', enabled);
      }
    },

    listPlugins(space: AgentSpace): RegisteredPluginInfo[] {
      return registry.getKernel(space).listPlugins();
    },

    async setPluginEnabled(space: AgentSpace, pluginId: string, enabled: boolean): Promise<RegisteredPluginInfo> {
      const kernel = registry.getKernel(space);
      return enabled ? kernel.enablePlugin(pluginId) : kernel.disablePlugin(pluginId);
    },

    async reloadPluginConfig(
      space: AgentSpace,
      pluginId: string,
      config: Record<string, unknown>,
      enabled?: boolean,
    ): Promise<RegisteredPluginInfo> {
      const kernel = registry.getKernel(space);
      const info = await kernel.reconfigurePlugin(pluginId, config);
      if (enabled !== undefined && enabled !== info.enabled) {
        return enabled ? kernel.enablePlugin(pluginId) : kernel.disablePlugin(pluginId);
      }
      return info;
    },

    async suspendPersonalSpace(): Promise<void> {
      for (const [key, driver] of Array.from(drivers.entries())) {
        if (key.startsWith('personal:')) {
          await driver.dispose();
          drivers.delete(key);
        }
      }
      questionCoordinators.personal.cancelAllForSpace('personal');
      if (registry.hasKernel('personal')) {
        await registry.disposeSpace('personal');
      }
      await Promise.resolve(spillStores.personal.clearSpace('personal'));
      try {
        await vfsWorkspace.cleanAllWorkspacesForSpace('personal');
      } catch (err) {
        void err;
      }
      try {
        invalidateRag('personal');
      } catch (err) {
        void err;
      }
    },

    async disposeAll(): Promise<void> {
      for (const driver of drivers.values()) {
        await driver.dispose();
      }
      drivers.clear();
      questionCoordinators.normal.cancelAllForSpace('normal');
      questionCoordinators.personal.cancelAllForSpace('personal');
      await Promise.resolve(spillStores.normal.clearSpace('normal'));
      await Promise.resolve(spillStores.personal.clearSpace('personal'));
      await registry.disposeAll();
    },
  };
}
