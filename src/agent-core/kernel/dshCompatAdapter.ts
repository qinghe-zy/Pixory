/**
 * DeepSeek Harness (Cordis 生态) 纯 TS 插件兼容适配器（零宿主依赖）
 *
 * 将导出 { name, inject?, apply(ctx) } 的纯 TS DSH 风格插件无损接入 CordisSpaceKernel，
 * 同时由宿主显式锁定 spacePolicy 与工具风险效果（禁止社区插件自声明免审批）。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentEventMap,
  type AgentServiceMap,
  type AgentSpace,
  type AgentToolEffects,
  type AgentToolOutput,
  type Disposer,
  type PixoryPluginModule,
  type PluginContext,
  type PluginSpacePolicy,
} from './types';

export interface DshCompatibleToolDef {
  name: string;
  description: string;
  parameters?: z.ZodTypeAny;
  execute: (args: any, ctx?: any) => Promise<unknown> | unknown;
}

export interface DshPromptSectionInput {
  name: string;
  order?: number;
  text: string | ((assemblyCtx: Record<string, unknown>) => string | Promise<string>);
}

export interface DshCompatContext {
  readonly space: AgentSpace;
  readonly tools: {
    register(tool: DshCompatibleToolDef): Disposer;
  };
  readonly systemPrompt: {
    section(def: DshPromptSectionInput): Disposer;
  };
  on(event: string, listener: (payload: any) => void): Disposer;
  effect(cleanup: Disposer): void;
}

export interface DshCompatiblePlugin {
  name: string;
  inject?: string[];
  apply: (ctx: DshCompatContext, config?: Record<string, unknown>) => void | Promise<void>;
}

export interface AdaptDshPluginOptions {
  id?: string;
  displayName?: string;
  version?: string;
  icon?: string;
  spacePolicy: PluginSpacePolicy;
  defaultEffects?: AgentToolEffects;
  toolEffects?: Record<string, AgentToolEffects>;
  settingsSchema?: z.ZodObject<any>;
}

const KNOWN_SERVICE_KEYS: ReadonlySet<string> = new Set([
  'agent.enabled',
  'agent.transport',
  'agent.loop',
  'agent.memory',
  'agent.contextAssembler',
  'agent.contextCompactor',
  'agent.net',
  'agent.secrets',
]);

function mapDshEventName(dshEvent: string): keyof AgentEventMap | null {
  if (dshEvent === 'plugin:enabled' || dshEvent === 'app/initialized') return 'plugin:enabled';
  if (dshEvent === 'plugin:disabled') return 'plugin:disabled';
  if (dshEvent === 'run:snapshot') return 'run:snapshot';
  return null;
}

function normalizeDshToolOutput(raw: unknown): AgentToolOutput {
  if (raw && typeof raw === 'object' && 'ok' in (raw as Record<string, unknown>) && 'llmContent' in (raw as Record<string, unknown>)) {
    return raw as AgentToolOutput;
  }
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  return {
    ok: true,
    llmContent: text,
  };
}

export function adaptDshPlugin(
  dshPlugin: DshCompatiblePlugin,
  options: AdaptDshPluginOptions,
): PixoryPluginModule {
  const pluginId = options.id ?? `dsh.${dshPlugin.name}`;
  const conservativeDefaultEffects: AgentToolEffects = options.defaultEffects ?? {
    egress: 'none',
    write: 'none',
  };

  const validInject = (dshPlugin.inject ?? []).filter((dep): dep is keyof AgentServiceMap =>
    KNOWN_SERVICE_KEYS.has(dep),
  );

  return {
    id: pluginId,
    apiVersion: PLUGIN_API_VERSION,
    name: options.displayName ?? dshPlugin.name,
    version: options.version ?? '1.0.0',
    icon: options.icon,
    category: 'capability',
    inject: validInject.length > 0 ? validInject : undefined,
    spacePolicy: options.spacePolicy,
    settingsSchema: options.settingsSchema,
    async apply(ctx: PluginContext, config: Record<string, unknown>) {
      const compatCtx: DshCompatContext = {
        space: ctx.space,
        tools: {
          register: (toolDef) => {
            const resolvedEffects = options.toolEffects?.[toolDef.name] ?? conservativeDefaultEffects;
            const inputSchema = toolDef.parameters ?? z.object({}).passthrough();
            return ctx.tools.register({
              id: `${pluginId}.${toolDef.name}`,
              name: toolDef.name,
              description: toolDef.description,
              inputSchema,
              effects: resolvedEffects,
              spacePolicy: options.spacePolicy,
              execute: async (args, execCtx) => {
                const rawResult = await toolDef.execute(args, execCtx);
                return normalizeDshToolOutput(rawResult);
              },
            });
          },
        },
        systemPrompt: {
          section: (def) =>
            ctx.systemPrompt.section({
              name: def.name,
              order: def.order ?? 60,
              cacheTier: 'epoch',
              text: (assemblyCtx) =>
                typeof def.text === 'function'
                  ? def.text(assemblyCtx as unknown as Record<string, unknown>)
                  : def.text,
            }),
        },
        on: (event, listener) => {
          const mapped = mapDshEventName(event);
          if (!mapped) {
            return () => undefined;
          }
          return ctx.on(mapped, listener);
        },
        effect: (cleanup) => ctx.effect(cleanup),
      };

      await dshPlugin.apply(compatCtx, config);
    },
  };
}
