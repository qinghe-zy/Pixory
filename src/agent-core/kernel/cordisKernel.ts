/**
 * Pixory Cordis 风格时空可组合微内核（零宿主依赖）
 *
 * 核心特性：
 * 1. 双空间物理隔离 (normal / personal 各自持有独立 CordisSpaceKernel 实例)；
 * 2. inject 拓扑依赖解析：依赖就绪自动激活，依赖撤回自动级联卸载；
 * 3. ForkScope 可逆生命周期：插件禁用/重配/卸载时 100% 回收工具、服务、Prompt 区段、UI 槽位与事件监听；
 * 4. Zod 单一事实源：settingsSchema 校验配置 + inputSchema 转为标准 JSON Schema；
 * 5. Fail-Closed 门禁：apiVersion 校验、personal 空间拒绝 normal_only 插件、工具重名覆盖拦截。
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { z } from 'zod';
import { canonicalJsonStringify } from './securityGuards';
import {
  PLUGIN_API_VERSION,
  type AgentEventMap,
  type AgentHookDispatcher,
  type AgentSerialMap,
  type AgentServiceMap,
  type AgentSpace,
  type AgentToolDefinition,
  type AgentToolSpec,
  type AgentWaterfallMap,
  type AnyHookName,
  type AssembledPromptSection,
  type Disposer,
  type HookSubscribeOptions,
  type MonotonicToolGuard,
  type MonotonicToolGuardInput,
  type MonotonicToolGuardVerdict,
  type PixoryPluginModule,
  type PluginContext,
  type PromptAssemblyContext,
  type PromptSectionDef,
  type SerialListener,
  type UiSlotMap,
  type WaterfallListener,
} from './types';

export type PluginLifecycleState = 'disabled' | 'waiting_deps' | 'active' | 'error';

export interface RegisteredPluginInfo {
  id: string;
  name: string;
  version: string;
  icon?: string;
  category: PixoryPluginModule['category'];
  spacePolicy: PixoryPluginModule['spacePolicy'];
  enabled: boolean;
  state: PluginLifecycleState;
  missingDependencies: string[];
  lastError?: string;
  config: Record<string, unknown>;
}

interface PluginEntry {
  module: PixoryPluginModule;
  enabled: boolean;
  state: PluginLifecycleState;
  config: Record<string, unknown>;
  scope: ForkScope | null;
  lastError?: string;
  activating: boolean;
}

interface ServiceEntry {
  owner: string;
  impl: unknown;
}

interface ToolEntry {
  owner: string;
  spec: AgentToolSpec<any>;
}

interface SectionEntry {
  owner: string;
  def: PromptSectionDef;
}

interface SlotEntry {
  owner: string;
  component: unknown;
}

class ForkScope {
  private readonly disposers: Disposer[] = [];
  public disposed = false;

  public track(disposer: Disposer): Disposer {
    if (this.disposed) {
      void Promise.resolve(disposer()).catch(() => undefined);
      return () => undefined;
    }
    this.disposers.push(disposer);
    let called = false;
    return () => {
      if (called) return;
      called = true;
      const idx = this.disposers.indexOf(disposer);
      if (idx !== -1) this.disposers.splice(idx, 1);
      return disposer();
    };
  }

  public async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const toRun = this.disposers.splice(0, this.disposers.length).reverse();
    await Promise.allSettled(toRun.map((fn) => Promise.resolve().then(() => fn())));
  }
}

const CACHE_TIER_RANK: Record<PromptSectionDef['cacheTier'], number> = {
  static: 0,
  epoch: 1,
  ephemeral: 2,
};

export function zodSchemaToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  try {
    const raw = z.toJSONSchema(schema) as Record<string, unknown>;
    if (raw && typeof raw === 'object') {
      const copy = { ...raw };
      delete copy.$schema;
      return copy;
    }
  } catch {
    return { type: 'object', properties: {} };
  }
  return { type: 'object', properties: {} };
}

export function computeToolSetHash(tools: AgentToolDefinition[]): string {
  const normalized = [...tools]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
  return bytesToHex(sha256(new TextEncoder().encode(canonicalJsonStringify(normalized))));
}

interface HookListenerEntry {
  fn: (...args: any[]) => any;
}

export class CordisSpaceKernel implements AgentHookDispatcher {
  public readonly space: AgentSpace;
  private readonly plugins = new Map<string, PluginEntry>();
  private readonly services = new Map<keyof AgentServiceMap, ServiceEntry[]>();
  private readonly tools = new Map<string, ToolEntry>();
  private readonly guards: MonotonicToolGuard[] = [];
  private readonly sections = new Map<string, SectionEntry>();
  private readonly uiSlots = new Map<string, SlotEntry[]>();
  private readonly listeners = new Map<AnyHookName, HookListenerEntry[]>();
  private reconciledDepth = 0;

  constructor(space: AgentSpace) {
    this.space = space;
  }

  public provide<K extends keyof AgentServiceMap>(
    service: K,
    impl: AgentServiceMap[K],
    owner = 'kernel',
  ): Disposer {
    const stack = this.services.get(service) ?? [];
    const entry: ServiceEntry = { owner, impl };
    stack.push(entry);
    this.services.set(service, stack);
    this.emit('service:changed', { service, space: this.space });
    void this.reconcileDependencies();

    return () => {
      const cur = this.services.get(service);
      if (!cur) return;
      const idx = cur.indexOf(entry);
      if (idx === -1) return;
      cur.splice(idx, 1);
      if (cur.length === 0) {
        this.services.delete(service);
      }
      this.emit('service:changed', { service, space: this.space });
      void this.reconcileDependencies();
    };
  }

  public getService<K extends keyof AgentServiceMap>(service: K): AgentServiceMap[K] | undefined {
    const stack = this.services.get(service);
    if (!stack || stack.length === 0) return undefined;
    return stack[stack.length - 1].impl as AgentServiceMap[K];
  }

  public hasService(service: keyof AgentServiceMap): boolean {
    const stack = this.services.get(service);
    return Boolean(stack && stack.length > 0);
  }

  public on<E extends keyof AgentEventMap>(
    event: E,
    listener: (payload: AgentEventMap[E]) => void,
    options?: HookSubscribeOptions,
  ): Disposer;
  public on<E extends keyof AgentWaterfallMap>(
    event: E,
    listener: WaterfallListener<E>,
    options?: HookSubscribeOptions,
  ): Disposer;
  public on<E extends keyof AgentSerialMap>(
    event: E,
    listener: SerialListener<E>,
    options?: HookSubscribeOptions,
  ): Disposer;
  public on(
    event: AnyHookName,
    listener: (...args: any[]) => any,
    options?: HookSubscribeOptions,
  ): Disposer {
    return this.subscribeHook(event, listener, options);
  }

  private subscribeHook(
    event: AnyHookName,
    listener: (...args: any[]) => any,
    options?: HookSubscribeOptions,
  ): Disposer {
    let list = this.listeners.get(event);
    if (!list) {
      list = [];
      this.listeners.set(event, list);
    }
    const entry: HookListenerEntry = { fn: listener };
    if (options?.prepend) {
      list.unshift(entry);
    } else {
      list.push(entry);
    }
    return () => {
      const cur = this.listeners.get(event);
      if (!cur) return;
      const idx = cur.indexOf(entry);
      if (idx !== -1) cur.splice(idx, 1);
    };
  }

  public emit<E extends keyof AgentEventMap>(event: E, payload: AgentEventMap[E]): void {
    const list = this.listeners.get(event);
    if (!list || list.length === 0) return;
    for (const item of [...list]) {
      try {
        item.fn(payload);
      } catch {
        // 隔离单监听异常，保护事件分发链
      }
    }
  }

  public async waterfall<K extends keyof AgentWaterfallMap>(
    event: K,
    ...argsWithFallback: [...AgentWaterfallMap[K]['args'], () => Promise<AgentWaterfallMap[K]['result']>]
  ): Promise<AgentWaterfallMap[K]['result']> {
    const fallback = argsWithFallback[argsWithFallback.length - 1] as () => Promise<AgentWaterfallMap[K]['result']>;
    const args = argsWithFallback.slice(0, -1) as AgentWaterfallMap[K]['args'];
    const snapshot = [...(this.listeners.get(event) ?? [])];

    const dispatch = (index: number): Promise<AgentWaterfallMap[K]['result']> => {
      if (index >= snapshot.length) {
        return fallback();
      }
      const item = snapshot[index];
      return Promise.resolve(item.fn(...args, () => dispatch(index + 1)));
    };

    return dispatch(0);
  }

  public async serial<K extends keyof AgentSerialMap>(
    event: K,
    payload: AgentSerialMap[K],
  ): Promise<void> {
    const snapshot = [...(this.listeners.get(event) ?? [])];
    for (const item of snapshot) {
      await item.fn(payload);
    }
  }

  public registerGuard(guard: MonotonicToolGuard): Disposer {
    this.guards.push(guard);
    return () => {
      const idx = this.guards.indexOf(guard);
      if (idx !== -1) this.guards.splice(idx, 1);
    };
  }

  public checkGuards(input: MonotonicToolGuardInput): MonotonicToolGuardVerdict | undefined {
    for (const guard of [...this.guards]) {
      const verdict = guard(input);
      if (verdict.decision === 'deny') {
        return verdict;
      }
    }
    return undefined;
  }

  public async registerPlugin(
    module: PixoryPluginModule,
    options: { enabled?: boolean; config?: Record<string, unknown> } = {},
  ): Promise<RegisteredPluginInfo> {
    if (!module.id || typeof module.apply !== 'function') {
      throw new Error('插件注册失败：缺少 id 或 apply 方法');
    }
    if (module.apiVersion !== PLUGIN_API_VERSION) {
      throw new Error(
        `插件 "${module.id}" API 版本不兼容 (期望 ${PLUGIN_API_VERSION}, 实际 ${module.apiVersion})`,
      );
    }
    if (this.space === 'personal' && module.spacePolicy === 'normal_only') {
      throw new Error(`隐私空间拒绝加载 normal_only 插件: ${module.id}`);
    }

    if (this.plugins.has(module.id)) {
      await this.unregisterPlugin(module.id);
    }

    const parsedConfig = this.validatePluginConfig(module, options.config ?? {});
    const enabled = options.enabled ?? true;

    const entry: PluginEntry = {
      module,
      enabled,
      state: enabled ? 'waiting_deps' : 'disabled',
      config: parsedConfig,
      scope: null,
      activating: false,
    };
    this.plugins.set(module.id, entry);
    this.emit('plugin:registered', { pluginId: module.id, space: this.space });

    if (enabled) {
      await this.tryActivatePlugin(entry);
    }

    return this.toPluginInfo(entry);
  }

  public async enablePlugin(pluginId: string): Promise<RegisteredPluginInfo> {
    const entry = this.plugins.get(pluginId);
    if (!entry) {
      throw new Error(`找不到插件: ${pluginId}`);
    }
    entry.enabled = true;
    entry.lastError = undefined;
    if (entry.state === 'disabled' || entry.state === 'error') {
      entry.state = 'waiting_deps';
    }
    await this.tryActivatePlugin(entry);
    await this.reconcileDependencies();
    return this.toPluginInfo(entry);
  }

  public async disablePlugin(pluginId: string): Promise<RegisteredPluginInfo> {
    const entry = this.plugins.get(pluginId);
    if (!entry) {
      throw new Error(`找不到插件: ${pluginId}`);
    }
    entry.enabled = false;
    await this.deactivatePlugin(entry, 'disabled');
    await this.reconcileDependencies();
    return this.toPluginInfo(entry);
  }

  public async reconfigurePlugin(
    pluginId: string,
    rawConfig: Record<string, unknown>,
  ): Promise<RegisteredPluginInfo> {
    const entry = this.plugins.get(pluginId);
    if (!entry) {
      throw new Error(`找不到插件: ${pluginId}`);
    }
    const nextConfig = this.validatePluginConfig(entry.module, rawConfig);
    const wasEnabled = entry.enabled;
    entry.config = nextConfig;
    if (wasEnabled) {
      await this.deactivatePlugin(entry, 'waiting_deps');
      await this.tryActivatePlugin(entry);
      await this.reconcileDependencies();
    }
    return this.toPluginInfo(entry);
  }

  public async unregisterPlugin(pluginId: string): Promise<boolean> {
    const entry = this.plugins.get(pluginId);
    if (!entry) return false;
    entry.enabled = false;
    await this.deactivatePlugin(entry, 'disabled');
    this.plugins.delete(pluginId);
    this.emit('plugin:unregistered', { pluginId, space: this.space });
    await this.reconcileDependencies();
    return true;
  }

  public listPlugins(): RegisteredPluginInfo[] {
    return Array.from(this.plugins.values()).map((e) => this.toPluginInfo(e));
  }

  public getTools(allowedPluginIds?: string[] | '*'): AgentToolSpec<any>[] {
    const out: AgentToolSpec<any>[] = [];
    for (const { owner, spec } of this.tools.values()) {
      if (allowedPluginIds && allowedPluginIds !== '*' && !allowedPluginIds.includes(owner)) {
        continue;
      }
      out.push(spec);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  public getToolByName(name: string): AgentToolSpec<any> | undefined {
    return this.tools.get(name)?.spec;
  }

  public getToolDefinitions(allowedPluginIds?: string[] | '*'): AgentToolDefinition[] {
    return this.getTools(allowedPluginIds).map((t) => ({
      name: t.name,
      description: t.description,
      parameters: zodSchemaToJsonSchema(t.inputSchema),
    }));
  }

  public getUiSlot<K extends keyof UiSlotMap>(slot: K): UiSlotMap[K] | undefined {
    const stack = this.uiSlots.get(slot);
    if (!stack || stack.length === 0) return undefined;
    return stack[stack.length - 1].component as UiSlotMap[K];
  }

  public async assembleSystemSections(
    ctx: PromptAssemblyContext,
  ): Promise<AssembledPromptSection[]> {
    const entries = Array.from(this.sections.values()).sort((a, b) => {
      const tierDiff = CACHE_TIER_RANK[a.def.cacheTier] - CACHE_TIER_RANK[b.def.cacheTier];
      if (tierDiff !== 0) return tierDiff;
      if (a.def.order !== b.def.order) return a.def.order - b.def.order;
      return a.def.name.localeCompare(b.def.name);
    });

    const out: AssembledPromptSection[] = [];
    for (const { def } of entries) {
      if (def.when && !def.when(ctx)) continue;
      const text = (await def.text(ctx)).trim();
      if (!text) continue;
      out.push({
        name: def.name,
        order: def.order,
        cacheTier: def.cacheTier,
        text,
      });
    }
    return out;
  }

  public async dispose(): Promise<void> {
    for (const entry of Array.from(this.plugins.values())) {
      entry.enabled = false;
      await this.deactivatePlugin(entry, 'disabled');
    }
    this.plugins.clear();
    this.tools.clear();
    this.guards.splice(0, this.guards.length);
    this.sections.clear();
    this.uiSlots.clear();
    this.services.clear();
    this.listeners.clear();
  }

  private validatePluginConfig(
    module: PixoryPluginModule,
    rawConfig: Record<string, unknown>,
  ): Record<string, unknown> {
    if (!module.settingsSchema) {
      return { ...rawConfig };
    }
    const parsed = module.settingsSchema.safeParse(rawConfig);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw new Error(`插件 "${module.id}" 配置校验失败: ${msg}`);
    }
    return parsed.data;
  }

  private getMissingDependencies(module: PixoryPluginModule): string[] {
    if (!module.inject || module.inject.length === 0) return [];
    return module.inject.filter((dep) => !this.hasService(dep));
  }

  private async reconcileDependencies(): Promise<void> {
    if (this.reconciledDepth > 6) return;
    this.reconciledDepth += 1;
    try {
      let changed = true;
      let rounds = 0;
      while (changed && rounds < 10) {
        changed = false;
        rounds += 1;
        for (const entry of Array.from(this.plugins.values())) {
          if (!entry.enabled) continue;
          const missing = this.getMissingDependencies(entry.module);
          if (entry.state === 'active' && missing.length > 0) {
            await this.deactivatePlugin(entry, 'waiting_deps');
            changed = true;
          } else if (entry.state === 'waiting_deps' && missing.length === 0 && !entry.activating) {
            await this.tryActivatePlugin(entry);
            changed = true;
          }
        }
      }
    } finally {
      this.reconciledDepth -= 1;
    }
  }

  private async tryActivatePlugin(entry: PluginEntry): Promise<void> {
    if (!entry.enabled || entry.activating || entry.state === 'active') return;
    const missing = this.getMissingDependencies(entry.module);
    if (missing.length > 0) {
      entry.state = 'waiting_deps';
      return;
    }

    const scope = new ForkScope();
    entry.scope = scope;
    entry.activating = true;
    entry.lastError = undefined;
    const ctx = this.createPluginContext(entry.module.id, scope);

    try {
      await entry.module.apply(ctx, entry.config);
      if (scope.disposed || !entry.enabled) {
        await scope.dispose();
        return;
      }
      entry.state = 'active';
      this.emit('plugin:enabled', { pluginId: entry.module.id, space: this.space });
    } catch (err) {
      await scope.dispose();
      if (entry.scope === scope) entry.scope = null;
      entry.state = 'error';
      entry.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      entry.activating = false;
    }
  }

  private async deactivatePlugin(
    entry: PluginEntry,
    nextState: 'disabled' | 'waiting_deps',
  ): Promise<void> {
    const prevState = entry.state;
    const scope = entry.scope;
    entry.scope = null;
    entry.state = nextState;
    if (scope) {
      await scope.dispose();
    }
    if (prevState === 'active') {
      this.emit('plugin:disabled', { pluginId: entry.module.id, space: this.space });
    }
  }

  private createPluginContext(pluginId: string, scope: ForkScope): PluginContext {
    return {
      space: this.space,
      hooks: this,
      provide: (service, impl) => scope.track(this.provide(service, impl, pluginId)),
      getService: (service) => this.getService(service),
      tools: {
        register: (spec) => {
          if (this.tools.has(spec.name)) {
            throw new Error(`工具名称冲突: "${spec.name}" 已被其他插件占用`);
          }
          const tagged: AgentToolSpec<any> = { ...spec, pluginId };
          this.tools.set(spec.name, { owner: pluginId, spec: tagged });
          return scope.track(() => {
            const cur = this.tools.get(spec.name);
            if (cur && cur.owner === pluginId) {
              this.tools.delete(spec.name);
            }
          });
        },
        registerGuard: (guard) => scope.track(this.registerGuard(guard)),
        get: (name) => this.getToolByName(name),
      },
      systemPrompt: {
        section: (def) => {
          const key = `${pluginId}::${def.name}`;
          this.sections.set(key, { owner: pluginId, def });
          return scope.track(() => {
            this.sections.delete(key);
          });
        },
      },
      ui: {
        registerSlot: (slot, component) => {
          const stack = this.uiSlots.get(slot) ?? [];
          const item: SlotEntry = { owner: pluginId, component };
          stack.push(item);
          this.uiSlots.set(slot, stack);
          return scope.track(() => {
            const cur = this.uiSlots.get(slot);
            if (!cur) return;
            const idx = cur.indexOf(item);
            if (idx !== -1) cur.splice(idx, 1);
            if (cur.length === 0) this.uiSlots.delete(slot);
          });
        },
      },
      on: ((
        event: AnyHookName,
        listener: (...args: any[]) => any,
        options?: HookSubscribeOptions,
      ) => scope.track(this.subscribeHook(event, listener, options))) as PluginContext['on'],
      effect: (cleanup) => {
        scope.track(cleanup);
      },
    };
  }

  private toPluginInfo(entry: PluginEntry): RegisteredPluginInfo {
    return {
      id: entry.module.id,
      name: entry.module.name,
      version: entry.module.version,
      icon: entry.module.icon,
      category: entry.module.category,
      spacePolicy: entry.module.spacePolicy,
      enabled: entry.enabled,
      state: entry.state,
      missingDependencies: this.getMissingDependencies(entry.module),
      lastError: entry.lastError,
      config: { ...entry.config },
    };
  }
}

export class SpaceKernelRegistry {
  private readonly kernels = new Map<AgentSpace, CordisSpaceKernel>();

  public getKernel(space: AgentSpace): CordisSpaceKernel {
    let kernel = this.kernels.get(space);
    if (!kernel) {
      kernel = new CordisSpaceKernel(space);
      this.kernels.set(space, kernel);
    }
    return kernel;
  }

  public hasKernel(space: AgentSpace): boolean {
    return this.kernels.has(space);
  }

  public async disposeSpace(space: AgentSpace): Promise<void> {
    const kernel = this.kernels.get(space);
    if (!kernel) return;
    await kernel.dispose();
    this.kernels.delete(space);
  }

  public async disposeAll(): Promise<void> {
    for (const kernel of Array.from(this.kernels.values())) {
      await kernel.dispose();
    }
    this.kernels.clear();
  }
}
