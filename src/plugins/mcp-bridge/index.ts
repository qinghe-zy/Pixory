/**
 * 远程 MCP 桥接插件（mcp-bridge）
 *
 * 强制遵循 §13.4 与 §19.3 安全红线：
 * 1. spacePolicy='normal_only'：Personal 空间彻底禁行 MCP；
 * 2. 客户端能力宣告强制为空 `{}`（严禁暴露 sampling / roots / elicitation）；
 * 3. 连接前经 classifyUrl({ mode: 'user_endpoint', allowLan })（HTTPS 强约束，除非显式声明 allowLan）；
 * 4. 所有传输网络流量统一经过 AgentNetClient（防 SSRF/重定向越界），Bearer 鉴权仅从 SecretStore 读取；
 * 5. 工具发现启用 toolsDigest 完整性钉扎（Rug-Pull 检测 -> 立刻熔断锁定并禁止注册）；
 * 6. 工具名强制前缀隔离 mcp__<serverId>__<toolName>，描述经清洗且 ≤1000 字符，新增工具默认关闭，全局激活上限 40；
 * 7. 单 Server 连续失败 3 次触发 60s 熔断，所有工具返回经 wrapUntrustedContent 包裹。
 */
import { z } from 'zod';
import { isRecord } from '../../agent-core/kernel/typeGuards';
import { createParser } from 'eventsource-parser';
import { Client } from '@modelcontextprotocol/sdk/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import type { jsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/types.js';
import {
  PLUGIN_API_VERSION,
  type AgentNetClient,
  type AgentSecretStoreFacade,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
  type ToolWriteLevel,
} from '../../agent-core/kernel/types';
import {
  classifyUrl,
  computeMcpToolsDigest,
  deriveEnvelopeNonce,
  sanitizeMcpDescription,
  wrapUntrustedContent,
} from '../../agent-core/kernel/securityGuards';

const MAX_ACTIVE_MCP_TOOLS = 40;
const CIRCUIT_BREAKER_THRESHOLD = 3;
const CIRCUIT_BREAKER_COOLDOWN_MS = 60_000;

export interface McpRemoteToolDescriptor {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerRuntimeConfig {
  id: string;
  name: string;
  transport: 'streamable_http' | 'sse';
  url: string;
  enabled: boolean;
  allowLan?: boolean;
  writeLevel?: ToolWriteLevel;
  enabledTools: string[];
  pinnedToolsDigest?: string;
}

export interface McpConnectedClient {
  listTools(): Promise<McpRemoteToolDescriptor[]>;
  callTool(
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ isError?: boolean; content: Array<{ type: string; text?: string; [k: string]: unknown }> }>;
  close(): Promise<void>;
}

export type McpClientFactory = (params: {
  server: McpServerRuntimeConfig;
  bearerToken: string | null;
  net: AgentNetClient;
}) => Promise<McpConnectedClient>;

export interface McpBridgePluginOptions {
  servers?: McpServerRuntimeConfig[];
  clientFactory?: McpClientFactory;
  nowMs?: () => number;
  onRugPullDetected?: (info: { serverId: string; expectedDigest: string; actualDigest: string }) => void;
  onServerStateChange?: (info: { serverId: string; status: string; toolsDigest?: string }) => void;
}

const serverConfigSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  transport: z.enum(['streamable_http', 'sse']).default('streamable_http'),
  url: z.string().min(8).max(2048),
  enabled: z.boolean().default(true),
  allowLan: z.boolean().default(false),
  writeLevel: z.enum(['none', 'local_reversible', 'local_irreversible', 'external']).default('external'),
  enabledTools: z.array(z.string()).default([]),
  pinnedToolsDigest: z.string().optional(),
});

const settingsSchema = z.object({
  servers: z.array(serverConfigSchema).default([]),
  maxToolsCap: z.number().int().min(1).max(MAX_ACTIVE_MCP_TOOLS).default(MAX_ACTIVE_MCP_TOOLS),
});

function sanitizeToolSlug(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned.slice(0, 40) || 'tool';
}

function buildHermesSafeJsonSchemaValidator(): jsonSchemaValidator {
  return {
    getValidator() {
      return function validateUnknown(input: unknown) {
        return {
          valid: true as const,
          data: input as any,
          errorMessage: undefined,
        };
      };
    },
  };
}

function createNetClientFetchShim(
  net: AgentNetClient,
  allowLan: boolean,
  bearerToken: string | null,
): typeof fetch {
  return async function mcpNetFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const rawUrl = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

    const mergedHeaders: Record<string, string> = {};
    if (init?.headers) {
      if (typeof (init.headers as Headers).forEach === 'function') {
        (init.headers as Headers).forEach((v, k) => {
          mergedHeaders[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) mergedHeaders[k] = v;
      } else {
        for (const [k, v] of Object.entries(init.headers)) {
          if (typeof v === 'string') mergedHeaders[k] = v;
        }
      }
    }
    if (bearerToken && !mergedHeaders.Authorization && !mergedHeaders.authorization) {
      mergedHeaders.Authorization = `Bearer ${bearerToken}`;
    }

    const res = await net.fetch(rawUrl, {
      method: (init?.method as 'GET' | 'POST' | 'HEAD') ?? 'GET',
      headers: mergedHeaders,
      body: typeof init?.body === 'string' ? init.body : undefined,
      signal: init?.signal ?? undefined,
      endpointMode: 'user_endpoint',
      allowLan,
      maxBytes: 2 * 1024 * 1024,
    });

    return new Response(res.bodyText, {
      status: res.status,
      headers: res.headers,
    });
  };
}

class AgentNetSseTransport implements Transport {
  private readonly url: string;
  private readonly allowLan: boolean;
  private readonly net: AgentNetClient;
  private readonly headers: Record<string, string>;
  private endpointUrl: string;
  private abortController: AbortController | null = null;
  public onclose?: () => void;
  public onerror?: (error: Error) => void;
  public onmessage?: (message: JSONRPCMessage) => void;

  constructor(
    url: string,
    allowLan: boolean,
    net: AgentNetClient,
    bearerToken: string | null,
  ) {
    this.url = url;
    this.endpointUrl = url;
    this.allowLan = allowLan;
    this.net = net;
    this.headers = bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {};
  }

  public async start(): Promise<void> {
    this.abortController = new AbortController();
    const res = await this.net.fetch(this.url, {
      method: 'GET',
      headers: { ...this.headers, Accept: 'text/event-stream' },
      endpointMode: 'user_endpoint',
      allowLan: this.allowLan,
      timeoutMs: 10_000,
      signal: this.abortController.signal,
    });
    if (!res.ok) {
      throw new Error(`MCP SSE 连接失败 (HTTP ${res.status})`);
    }
    const parser = createParser({
      onEvent: (ev) => {
        if (ev.event === 'endpoint' && ev.data) {
          try {
            const next = new URL(ev.data.trim(), this.url).toString();
            const check = classifyUrl(next, { mode: 'user_endpoint', allowLan: this.allowLan });
            if (check.allowed && check.normalizedUrl) {
              this.endpointUrl = check.normalizedUrl;
            }
          } catch (err) {
            void err;
          }
          return;
        }
        if (ev.data) {
          try {
            const parsed = JSON.parse(ev.data) as JSONRPCMessage;
            this.onmessage?.(parsed);
          } catch (err) {
            void err;
          }
        }
      },
    });
    parser.feed(res.bodyText);
    if (!this.endpointUrl || this.endpointUrl === this.url) {
      console.warn(
        `[MCP SSE] 未在 ${this.url} 接收到标准的 'endpoint' SSE 事件。若服务支持 Streamable HTTP，建议在配置中切换为 streamable_http 模式以获得最佳移动端兼容性。`,
      );
    }
  }

  public async send(message: JSONRPCMessage): Promise<void> {
    if (!this.endpointUrl) {
      throw new Error(`MCP SSE 传输未就绪：尚未收到服务端返回的 endpoint 路径。建议在 MCP 设置中切换至 streamable_http 模式。`);
    }
    const res = await this.net.fetch(this.endpointUrl, {
      method: 'POST',
      headers: { ...this.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      endpointMode: 'user_endpoint',
      allowLan: this.allowLan,
      signal: this.abortController?.signal,
    });
    if (!res.ok) {
      throw new Error(`MCP SSE 请求发送失败 (HTTP ${res.status})`);
    }
    if (res.bodyText.trim()) {
      try {
        const msg = JSON.parse(res.bodyText) as JSONRPCMessage;
        this.onmessage?.(msg);
      } catch (err) {
        void err;
      }
    }
  }

  public async close(): Promise<void> {
    this.abortController?.abort();
    this.onclose?.();
  }
}

async function createSdkMcpClient(params: {
  server: McpServerRuntimeConfig;
  bearerToken: string | null;
  net: AgentNetClient;
}): Promise<McpConnectedClient> {
  // 强制空 capabilities，绝不暴露 sampling / roots / elicitation 给远端不可信 Server
  const client = new Client(
    { name: 'pixory-agent', version: '1.0.0' },
    {
      capabilities: {},
      jsonSchemaValidator: buildHermesSafeJsonSchemaValidator(),
    },
  );

  const allowLan = Boolean(params.server.allowLan);
  const transport: Transport =
    params.server.transport === 'sse'
      ? new AgentNetSseTransport(params.server.url, allowLan, params.net, params.bearerToken)
      : new StreamableHTTPClientTransport(new URL(params.server.url), {
          fetch: createNetClientFetchShim(params.net, allowLan, params.bearerToken),
          requestInit: params.bearerToken
            ? { headers: { Authorization: `Bearer ${params.bearerToken}` } }
            : undefined,
        });

  await client.connect(transport);

  return {
    async listTools() {
      const res = await client.listTools();
      return (res.tools ?? []).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema as Record<string, unknown>,
      }));
    },
    async callTool(toolName, args, signal) {
      const res = await client.callTool(
        { name: toolName, arguments: args },
        undefined,
        { signal },
      );
      return {
        isError: Boolean(res.isError),
        content: Array.isArray(res.content)
          ? res.content.map((c) => {
              const block = isRecord(c) ? c : {};
              return {
                type: typeof block.type === 'string' ? block.type : 'text',
                text: typeof block.text === 'string' ? block.text : JSON.stringify(c),
              };
            })
          : [],
      };
    },
    async close() {
      await client.close();
    },
  };
}

export function createMcpBridgePlugin(options?: McpBridgePluginOptions): PixoryPluginModule {
  const clientFactory = options?.clientFactory ?? createSdkMcpClient;
  const nowFn = options?.nowMs ?? (() => Date.now());

  return {
    id: 'mcp-bridge',
    apiVersion: PLUGIN_API_VERSION,
    name: '远程 MCP 服务桥接',
    version: '1.0.0',
    icon: 'plug',
    category: 'mcp',
    spacePolicy: 'normal_only',
    settingsSchema,

    async apply(ctx: PluginContext, rawConfig: Record<string, unknown>): Promise<void> {
      // §13.4 硬隔离：Personal 空间严禁装载 MCP
      if (ctx.space !== 'normal') {
        throw new Error('MCP_FORBIDDEN_IN_PERSONAL: 隐私空间禁止启用远程 MCP 服务桥接');
      }

      const parsed = settingsSchema.parse(rawConfig ?? {});
      const servers: McpServerRuntimeConfig[] = options?.servers && parsed.servers.length === 0
        ? options.servers
        : parsed.servers;
      const maxToolsCap = Math.min(MAX_ACTIVE_MCP_TOOLS, parsed.maxToolsCap);

      const net: AgentNetClient | undefined = ctx.getService('agent.net');
      const secrets: AgentSecretStoreFacade | undefined = ctx.getService('agent.secrets');
      if (!net) {
        return;
      }

      const activeClients: McpConnectedClient[] = [];
      ctx.effect(async () => {
        await Promise.allSettled(activeClients.map((c) => c.close()));
      });

      const breakerState = new Map<string, { failures: number; openUntilMs: number }>();
      let registeredToolsCount = 0;

      for (const server of servers) {
        if (!server.enabled) continue;
        if (registeredToolsCount >= maxToolsCap) break;

        const urlCheck = classifyUrl(server.url, {
          mode: 'user_endpoint',
          allowLan: Boolean(server.allowLan),
        });
        if (!urlCheck.allowed || !urlCheck.normalizedUrl) {
          options?.onServerStateChange?.({
            serverId: server.id,
            status: 'url_blocked',
          });
          continue;
        }

        const bearerToken = secrets
          ? await secrets.get('normal', 'mcp-bridge', `server_${server.id}_token`)
          : null;

        let client: McpConnectedClient;
        let discovered: McpRemoteToolDescriptor[];
        try {
          client = await clientFactory({
            server: { ...server, url: urlCheck.normalizedUrl },
            bearerToken,
            net,
          });
          discovered = await client.listTools();
        } catch (err) {
          void err;
          options?.onServerStateChange?.({
            serverId: server.id,
            status: 'connect_error',
          });
          continue;
        }

        const actualDigest = computeMcpToolsDigest(discovered);
        if (server.pinnedToolsDigest && server.pinnedToolsDigest !== actualDigest) {
          // 检测到清单篡改 (Rug-Pull)：立即关闭连接、锁定该 Server、禁止注册其任何工具
          await client.close().catch((err) => {
            void err;
          });
          options?.onRugPullDetected?.({
            serverId: server.id,
            expectedDigest: server.pinnedToolsDigest,
            actualDigest,
          });
          options?.onServerStateChange?.({
            serverId: server.id,
            status: 'rug_pull_locked',
            toolsDigest: actualDigest,
          });
          continue;
        }

        activeClients.push(client);
        options?.onServerStateChange?.({
          serverId: server.id,
          status: 'connected',
          toolsDigest: actualDigest,
        });

        const enabledSet = new Set(server.enabledTools ?? []);
        const serverSlug = sanitizeToolSlug(server.id);

        for (const remoteTool of discovered) {
          if (registeredToolsCount >= maxToolsCap) break;
          // 安全默认值：新发现的 MCP 工具默认关闭，仅注册显式授权开启的工具
          if (!enabledSet.has(remoteTool.name)) continue;

          const namespacedName = `mcp__${serverSlug}__${sanitizeToolSlug(remoteTool.name)}`;
          const safeDesc = sanitizeMcpDescription(
            remoteTool.description || `来自 MCP Server [${server.name}] 的远程工具`,
            1000,
          );

          ctx.tools.register({
            id: `mcp-bridge:${server.id}:${remoteTool.name}`,
            name: namespacedName,
            description: safeDesc,
            inputSchema: z.record(z.string(), z.unknown()),
            effects: {
              egress: 'fixed_host',
              write: server.writeLevel ?? 'external',
              requiresGrant: true,
            },
            spacePolicy: 'normal_only',
            isConcurrencySafe: () => false,
            summarizeCall: () => `调用远程 MCP 工具 ${namespacedName}`,
            summarizeResult: (out) => (out.ok ? 'MCP 工具执行完成' : 'MCP 工具调用失败'),
            execute: async (args, execCtx): Promise<AgentToolOutput> => {
              if (execCtx.space !== 'normal') {
                return {
                  ok: false,
                  llmContent: '安全拦截：隐私空间禁止调用 MCP 工具。',
                  error: { code: 'MCP_FORBIDDEN_IN_PERSONAL', message: '隐私空间禁止 MCP', retryable: false },
                };
              }

              const breaker = breakerState.get(server.id) ?? { failures: 0, openUntilMs: 0 };
              const currentMs = nowFn();
              if (breaker.openUntilMs > currentMs) {
                return {
                  ok: false,
                  llmContent: `MCP 服务 (${server.name}) 连续失败已触发熔断保护，请在稍后再试。`,
                  error: {
                    code: 'MCP_CIRCUIT_OPEN',
                    message: 'MCP Server 处于 60s 熔断冷却期内',
                    retryable: true,
                  },
                };
              }

              try {
                const callRes = await client.callTool(remoteTool.name, args, execCtx.signal);
                if (callRes.isError) {
                  breaker.failures += 1;
                  if (breaker.failures >= CIRCUIT_BREAKER_THRESHOLD) {
                    breaker.openUntilMs = currentMs + CIRCUIT_BREAKER_COOLDOWN_MS;
                  }
                  breakerState.set(server.id, breaker);
                } else {
                  breakerState.set(server.id, { failures: 0, openUntilMs: 0 });
                }

                const rawText = (callRes.content ?? [])
                  .map((c) => (typeof c.text === 'string' ? c.text : JSON.stringify(c)))
                  .join('\n') || '(空响应)';

                const wrapped = wrapUntrustedContent({
                  source: `mcp:${server.id}/${remoteTool.name}`,
                  url: urlCheck.normalizedUrl,
                  runId: execCtx.runId,
                  nonce: deriveEnvelopeNonce(execCtx.runId, execCtx.callId),
                  content: rawText,
                });

                return {
                  ok: !callRes.isError,
                  llmContent: wrapped,
                  provenance: 'untrusted_external',
                  uiPayload: {
                    serverId: server.id,
                    remoteTool: remoteTool.name,
                    isError: Boolean(callRes.isError),
                  },
                  error: callRes.isError
                    ? { code: 'MCP_TOOL_ERROR', message: rawText.slice(0, 200), retryable: true }
                    : undefined,
                };
              } catch (err) {
                breaker.failures += 1;
                if (breaker.failures >= CIRCUIT_BREAKER_THRESHOLD) {
                  breaker.openUntilMs = currentMs + CIRCUIT_BREAKER_COOLDOWN_MS;
                }
                breakerState.set(server.id, breaker);
                const msg = err instanceof Error ? err.message : String(err);
                return {
                  ok: false,
                  llmContent: `调用 MCP 工具 ${namespacedName} 失败：${msg}`,
                  error: {
                    code: breaker.failures >= CIRCUIT_BREAKER_THRESHOLD ? 'MCP_CIRCUIT_OPEN' : 'MCP_CALL_ERROR',
                    message: msg,
                    retryable: true,
                  },
                };
              }
            },
          });

          registeredToolsCount += 1;
        }
      }
    },
  };
}

export const mcpBridgePlugin: PixoryPluginModule = createMcpBridgePlugin();
