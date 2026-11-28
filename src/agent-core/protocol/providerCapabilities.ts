import type { AgentNativeToolConfig } from './types';

export type ProviderFamily =
  | 'deepseek'
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'qwen'
  | 'kimi'
  | 'glm'
  | 'doubao'
  | 'xai'
  | 'openrouter'
  | 'generic_openai';

export type NativeSearchStrategy =
  | 'none'
  | 'openai_responses'
  | 'anthropic_web_search'
  | 'gemini_google_search'
  | 'qwen_enable_search'
  | 'glm_web_search'
  | 'kimi_builtin_search'
  | 'openrouter_web_plugin'
  | 'deepseek_web_tool_api';

export type NativeUrlFetchStrategy =
  | 'none'
  | 'openai_responses'
  | 'anthropic_web_fetch'
  | 'gemini_url_context'
  | 'deepseek_web_fetch_api';

export interface DeepSeekWebApiSpec {
  searchPath: '/v1/tools/search';
  fetchPath: '/v1/tools/fetch';
  maxSearchQps: 5;
  minIntervalMs: 200;
}

export interface ProviderCapabilityProfile {
  family: ProviderFamily;
  transportKind: 'openai' | 'claude' | 'gemini';
  prefersResponsesApi?: boolean;
  nativeSearchStrategy: NativeSearchStrategy;
  nativeUrlFetchStrategy: NativeUrlFetchStrategy;
  supportsServerTools?: boolean;
  supportsStreamingToolCalls: boolean;
  supportsPromptCaching: boolean;
  supportsReasoningContent?: boolean;
  supportsThinkingSignature?: boolean;
  supportsMidConversationToolChangesHeader?: string;
  deepseekWebApi?: DeepSeekWebApiSpec;
  webSearchBetaHeader?: string;
}

export type DowngradableCapability = 'responses_api' | 'native_search' | 'url_fetch';

export const DEFAULT_CAPABILITY_DOWNGRADE_TTL_MS = 24 * 60 * 60 * 1000;

interface ParsedEndpointInfo {
  host: string;
  path: string;
  normalizedBaseUrl: string;
}

function parseEndpoint(baseUrl: string): ParsedEndpointInfo {
  const trimmed = baseUrl.trim();
  const normalizedBaseUrl = trimmed.replace(/\/+$/, '').toLowerCase();
  if (!trimmed) {
    return { host: '', path: '', normalizedBaseUrl: '' };
  }
  try {
    const parsed = new URL(trimmed);
    return {
      host: parsed.hostname.toLowerCase(),
      path: parsed.pathname.toLowerCase(),
      normalizedBaseUrl,
    };
  } catch {
    const withoutScheme = trimmed.replace(/^[a-z]+:\/\//i, '');
    const slashIdx = withoutScheme.indexOf('/');
    const hostPort = (slashIdx >= 0 ? withoutScheme.slice(0, slashIdx) : withoutScheme).toLowerCase();
    const colonIdx = hostPort.indexOf(':');
    const host = colonIdx >= 0 ? hostPort.slice(0, colonIdx) : hostPort;
    const path = slashIdx >= 0 ? withoutScheme.slice(slashIdx).toLowerCase() : '';
    return { host, path, normalizedBaseUrl };
  }
}

function hostMatches(host: string, expectedDomain: string): boolean {
  return host === expectedDomain || host.endsWith(`.${expectedDomain}`);
}

const DEEPSEEK_WEB_API: DeepSeekWebApiSpec = {
  searchPath: '/v1/tools/search',
  fetchPath: '/v1/tools/fetch',
  maxSearchQps: 5,
  minIntervalMs: 200,
};

/**
 * Pure declarative provider capability resolver.
 * Official endpoints map to verified capability profiles; arbitrary third-party
 * relays strictly fall back to conservative defaults (`nativeSearchStrategy: 'none'`).
 */
export function resolveProviderCapabilities(input: {
  baseUrl: string;
  modelId: string;
  apiStyle?: 'openai' | 'claude' | 'gemini';
}): ProviderCapabilityProfile {
  const { host, path } = parseEndpoint(input.baseUrl);
  const model = input.modelId.trim().toLowerCase();
  const requestedStyle = input.apiStyle;

  if (hostMatches(host, 'deepseek.com')) {
    const isAnthropicEndpoint = requestedStyle === 'claude' || path.includes('/anthropic');
    if (isAnthropicEndpoint) {
      return {
        family: 'deepseek',
        transportKind: 'claude',
        nativeSearchStrategy: 'anthropic_web_search',
        nativeUrlFetchStrategy: 'deepseek_web_fetch_api',
        supportsServerTools: true,
        supportsStreamingToolCalls: true,
        supportsPromptCaching: true,
        supportsReasoningContent: true,
        supportsThinkingSignature: true,
        supportsMidConversationToolChangesHeader: 'mid-conversation-tool-changes-2026-07-01',
        deepseekWebApi: DEEPSEEK_WEB_API,
      };
    }
    return {
      family: 'deepseek',
      transportKind: 'openai',
      nativeSearchStrategy: 'deepseek_web_tool_api',
      nativeUrlFetchStrategy: 'deepseek_web_fetch_api',
      supportsServerTools: false,
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
      supportsReasoningContent: true,
      deepseekWebApi: DEEPSEEK_WEB_API,
    };
  }

  if (hostMatches(host, 'openai.com')) {
    const transportKind = requestedStyle ?? 'openai';
    const useResponses = transportKind === 'openai' && !model.includes('search-preview');
    return {
      family: 'openai',
      transportKind,
      prefersResponsesApi: useResponses,
      nativeSearchStrategy: useResponses ? 'openai_responses' : 'none',
      nativeUrlFetchStrategy: useResponses ? 'openai_responses' : 'none',
      supportsServerTools: useResponses,
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
    };
  }

  if (hostMatches(host, 'anthropic.com')) {
    const transportKind = requestedStyle ?? 'claude';
    const isClaudeTransport = transportKind === 'claude';
    return {
      family: 'anthropic',
      transportKind,
      nativeSearchStrategy: isClaudeTransport ? 'anthropic_web_search' : 'none',
      nativeUrlFetchStrategy: isClaudeTransport ? 'anthropic_web_fetch' : 'none',
      supportsServerTools: isClaudeTransport,
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
      supportsThinkingSignature: isClaudeTransport,
      webSearchBetaHeader: isClaudeTransport ? 'web-search-2025-03-05' : undefined,
    };
  }

  if (
    host === 'generativelanguage.googleapis.com' ||
    host === 'aiplatform.googleapis.com' ||
    hostMatches(host, 'googleapis.com')
  ) {
    const transportKind = requestedStyle ?? 'gemini';
    const isGeminiTransport = transportKind === 'gemini';
    return {
      family: 'google',
      transportKind,
      nativeSearchStrategy: isGeminiTransport ? 'gemini_google_search' : 'none',
      nativeUrlFetchStrategy: isGeminiTransport ? 'gemini_url_context' : 'none',
      supportsServerTools: isGeminiTransport,
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
    };
  }

  if (hostMatches(host, 'dashscope.aliyuncs.com') || hostMatches(host, 'dashscope-intl.aliyuncs.com')) {
    const transportKind = requestedStyle ?? 'openai';
    return {
      family: 'qwen',
      transportKind,
      nativeSearchStrategy: transportKind === 'openai' ? 'qwen_enable_search' : 'none',
      nativeUrlFetchStrategy: 'none',
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
      supportsReasoningContent: true,
    };
  }

  if (hostMatches(host, 'moonshot.cn') || hostMatches(host, 'moonshot.ai')) {
    const transportKind = requestedStyle ?? 'openai';
    return {
      family: 'kimi',
      transportKind,
      nativeSearchStrategy: transportKind === 'openai' ? 'kimi_builtin_search' : 'none',
      nativeUrlFetchStrategy: 'none',
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
      supportsReasoningContent: true,
    };
  }

  if (hostMatches(host, 'bigmodel.cn') || host === 'api.z.ai') {
    const transportKind = requestedStyle ?? 'openai';
    return {
      family: 'glm',
      transportKind,
      nativeSearchStrategy: transportKind === 'openai' ? 'glm_web_search' : 'none',
      nativeUrlFetchStrategy: 'none',
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
      supportsReasoningContent: true,
    };
  }

  if (hostMatches(host, 'volces.com')) {
    const transportKind = requestedStyle ?? 'openai';
    return {
      family: 'doubao',
      transportKind,
      nativeSearchStrategy: 'none',
      nativeUrlFetchStrategy: 'none',
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
      supportsReasoningContent: true,
    };
  }

  if (hostMatches(host, 'x.ai')) {
    const transportKind = requestedStyle ?? 'openai';
    return {
      family: 'xai',
      transportKind,
      nativeSearchStrategy: 'none',
      nativeUrlFetchStrategy: 'none',
      supportsStreamingToolCalls: true,
      supportsPromptCaching: false,
      supportsReasoningContent: true,
    };
  }

  if (hostMatches(host, 'openrouter.ai')) {
    const transportKind = requestedStyle ?? 'openai';
    return {
      family: 'openrouter',
      transportKind,
      nativeSearchStrategy: transportKind === 'openai' ? 'openrouter_web_plugin' : 'none',
      nativeUrlFetchStrategy: 'none',
      supportsStreamingToolCalls: true,
      supportsPromptCaching: true,
      supportsReasoningContent: true,
    };
  }

  // Conservative fallback for custom/third-party relays: never emit vendor-specific search fields
  return {
    family: 'generic_openai',
    transportKind: requestedStyle ?? 'openai',
    prefersResponsesApi: false,
    nativeSearchStrategy: 'none',
    nativeUrlFetchStrategy: 'none',
    supportsServerTools: false,
    supportsStreamingToolCalls: true,
    supportsPromptCaching: false,
  };
}

export function buildProviderCapabilityCacheKey(input: {
  baseUrl: string;
  modelId: string;
  apiStyle?: 'openai' | 'claude' | 'gemini';
}): string {
  const { normalizedBaseUrl } = parseEndpoint(input.baseUrl);
  const style = input.apiStyle ?? 'auto';
  return `${style}::${normalizedBaseUrl}::${input.modelId.trim().toLowerCase()}`;
}

export function shouldAttemptNativeSearch(
  profile: ProviderCapabilityProfile,
  nativeTools?: AgentNativeToolConfig,
  downgraded?: boolean,
): boolean {
  if (!nativeTools?.webSearch || downgraded) {
    return false;
  }
  const mode = nativeTools.mode ?? 'auto';
  if (mode === 'off' || mode === 'plugin_only') {
    return false;
  }
  return profile.nativeSearchStrategy !== 'none';
}

interface DowngradeEntry {
  downgradedUntil: number;
}

/**
 * Bounded per-runtime TTL cache recording endpoint/model downgrades
 * (e.g. OpenAI Responses API or native search returning 400/404/422).
 */
export class ProviderCapabilityCache {
  private readonly entries = new Map<string, DowngradeEntry>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;

  public constructor(options?: { maxEntries?: number; defaultTtlMs?: number }) {
    this.maxEntries = Math.max(16, options?.maxEntries ?? 256);
    this.defaultTtlMs = Math.max(1_000, options?.defaultTtlMs ?? DEFAULT_CAPABILITY_DOWNGRADE_TTL_MS);
  }

  private compositeKey(providerKey: string, capability: DowngradableCapability): string {
    return `${providerKey}::${capability}`;
  }

  public isDowngraded(
    providerKey: string,
    capability: DowngradableCapability,
    nowMs = Date.now(),
  ): boolean {
    const key = this.compositeKey(providerKey, capability);
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    if (nowMs >= entry.downgradedUntil) {
      this.entries.delete(key);
      return false;
    }
    return true;
  }

  public markDowngraded(
    providerKey: string,
    capability: DowngradableCapability,
    ttlMs = this.defaultTtlMs,
    nowMs = Date.now(),
  ): void {
    const key = this.compositeKey(providerKey, capability);
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {
      downgradedUntil: nowMs + Math.max(1_000, ttlMs),
    });
  }

  public clear(providerKey?: string, capability?: DowngradableCapability): void {
    if (!providerKey) {
      this.entries.clear();
      return;
    }
    if (capability) {
      this.entries.delete(this.compositeKey(providerKey, capability));
      return;
    }
    const prefix = `${providerKey}::`;
    for (const key of Array.from(this.entries.keys())) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
      }
    }
  }

  public size(): number {
    return this.entries.size;
  }
}

export const defaultProviderCapabilityCache = new ProviderCapabilityCache();
