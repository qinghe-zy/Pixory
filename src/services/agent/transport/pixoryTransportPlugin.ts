import { z } from 'zod';

import {
  ProviderCapabilityCache,
  resolveProviderCapabilities,
} from '../../../agent-core/protocol/providerCapabilities';
import type {
  AgentStreamEventHandler,
  AgentTurnRequest,
} from '../../../agent-core/protocol/types';
import type {
  AgentTransportService,
  PixoryPluginModule,
} from '../../../agent-core/kernel/types';
import { streamClaudeAgentTurn } from './claudeAgentAdapter';
import { streamGeminiAgentTurn } from './geminiAgentAdapter';
import { streamOpenAiAgentTurn } from './openAiAgentAdapter';

export interface PixoryTransportServiceOptions {
  protocolOverride?: 'openai' | 'claude' | 'gemini';
  resolveProtocol?: (request: AgentTurnRequest) => 'openai' | 'claude' | 'gemini' | undefined;
  disableCapabilityCache?: boolean;
  capabilityCache?: ProviderCapabilityCache;
  fetchImpl?: typeof fetch;
}

const pixoryTransportSettingsSchema = z.object({
  protocolOverride: z.enum(['auto', 'openai', 'claude', 'gemini']).optional(),
  disableCapabilityCache: z.boolean().optional(),
});

/**
 * 构建支持按空间隔离能力降级缓存与多协议路由的 AgentTransportService。
 */
export function createPixoryTransportService(
  options?: PixoryTransportServiceOptions,
): AgentTransportService {
  const persistentCache = options?.capabilityCache ?? new ProviderCapabilityCache();

  return {
    contractVersion: 1,
    id: 'pixory.transport-native',
    async streamAgentTurn(request: AgentTurnRequest, onEvent: AgentStreamEventHandler): Promise<void> {
      const explicitStyle =
        request.providerProtocol ??
        options?.resolveProtocol?.(request) ??
        options?.protocolOverride;
      const profile = resolveProviderCapabilities({
        baseUrl: request.baseUrl,
        modelId: request.modelId,
        ...(explicitStyle ? { apiStyle: explicitStyle } : {}),
      });
      const cache = options?.disableCapabilityCache
        ? new ProviderCapabilityCache()
        : persistentCache;
      const transportKind = explicitStyle ?? profile.transportKind;

      if (transportKind === 'claude') {
        await streamClaudeAgentTurn(request, onEvent, options?.fetchImpl, { capabilityCache: cache });
        return;
      }
      if (transportKind === 'gemini') {
        await streamGeminiAgentTurn(request, onEvent, options?.fetchImpl, { capabilityCache: cache });
        return;
      }
      await streamOpenAiAgentTurn(request, onEvent, options?.fetchImpl, { capabilityCache: cache });
    },
  };
}

/**
 * 内置系统插件：Pixory 原生多模型传输层（支持热插拔与每空间独立缓存隔离）
 */
export const pixoryTransportPlugin: PixoryPluginModule = {
  id: 'pixory.transport-native',
  apiVersion: 1,
  name: 'Pixory 原生多模型传输内核',
  version: '1.0.0',
  category: 'system',
  spacePolicy: 'all',
  settingsSchema: pixoryTransportSettingsSchema,
  apply(ctx, config) {
    const parsed = pixoryTransportSettingsSchema.safeParse(config ?? {});
    const override =
      parsed.success && parsed.data.protocolOverride && parsed.data.protocolOverride !== 'auto'
        ? parsed.data.protocolOverride
        : undefined;
    const disableCache = parsed.success ? Boolean(parsed.data.disableCapabilityCache) : false;

    const transport = createPixoryTransportService({
      protocolOverride: override,
      disableCapabilityCache: disableCache,
    });
    ctx.provide('agent.transport', transport);
  },
};
