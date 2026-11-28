/**
 * 无网络本地 JS 安全计算沙箱插件（js-sandbox）
 *
 * 安全红线 (§19.2 & check:boundaries):
 * 1. 严禁使用 eval / new Function，内置纯 TypeScript 安全 ES6 子集 AST 解释器；
 * 2. 若宿主注入离线 WebViewRunner，生成带严格离线 CSP（default-src 'none'; connect-src 'none'）
 *    的沙箱壳 HTML，无任何原生桥、无网络、无文件系统访问；
 * 3. 强制 5s 超时 + AbortSignal 联动 + ≤16KB 输入限制 + ≤4000 字符 JSON 输出截断。
 */
import { z } from 'zod';
import {
  PLUGIN_API_VERSION,
  type AgentToolOutput,
  type PixoryPluginModule,
  type PluginContext,
} from '../../agent-core/kernel/types';
import type { JsSandboxRunner } from '../../services/agent/host/agentHostPorts';
import {
  evaluateSafeScript,
  MAX_SAFE_SCRIPT_LENGTH,
  type SafeScriptExecutionResult,
} from './safeJsInterpreter';

const settingsSchema = z.object({
  timeoutMs: z.number().int().min(200).max(5000).default(2000),
  maxOutputChars: z.number().int().min(200).max(4000).default(4000),
});

export const JS_SANDBOX_OFFLINE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; style-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none';";

export function buildJsSandboxWebViewHtml(): string {
  return [
    '<!DOCTYPE html>',
    '<html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${JS_SANDBOX_OFFLINE_CSP}">`,
    '</head><body><script>',
    '"use strict";',
    'window.fetch = undefined; window.XMLHttpRequest = undefined; window.WebSocket = undefined;',
    '</script></body></html>',
  ].join('');
}

const MAX_CODE_LENGTH = MAX_SAFE_SCRIPT_LENGTH;

export { evaluateSafeScript, type SafeScriptExecutionResult };

export function evaluateSafeExpression(code: string, signal?: AbortSignal): unknown {
  return evaluateSafeScript(code, signal).value;
}

export function serializeSandboxResult(value: unknown, maxOutputChars: number): { json: string; truncated: boolean } {
  let encoded: string;
  try {
    const res = JSON.stringify(value);
    encoded = res === undefined ? 'null' : res;
  } catch (err) {
    void err;
    encoded = JSON.stringify(String(value));
  }
  if (encoded.length > maxOutputChars) {
    return {
      json: `${encoded.slice(0, Math.max(0, maxOutputChars - 18))}...(truncated)`,
      truncated: true,
    };
  }
  return { json: encoded, truncated: false };
}

export function createJsSandboxPlugin(runner?: JsSandboxRunner): PixoryPluginModule {
  return {
    id: 'js-sandbox',
    apiVersion: PLUGIN_API_VERSION,
    name: '无网络本地 JS 计算沙箱',
    version: '1.0.0',
    icon: 'terminal',
    category: 'capability',
    spacePolicy: 'all',
    settingsSchema,

    apply(ctx: PluginContext, rawConfig: Record<string, unknown>): void {
      const cfg = settingsSchema.parse(rawConfig ?? {});

      ctx.tools.register({
        id: 'js-sandbox:js_eval',
        name: 'js_eval',
        description:
          '在无网络、无文件系统、无 DOM 的本地隔离 JS 沙箱中执行数据与数学计算脚本（支持 const/let/var、中文变量与对象键名、for/while/if/switch、function 与箭头函数、Array.map/filter/reduce/sort、Math/JSON/Date/Map/Set 及 console.log），返回 JSON 结果（≤4000字符）。',
        inputSchema: z.object({
          code: z.string().min(1).max(MAX_CODE_LENGTH),
        }),
        effects: { egress: 'none', write: 'none' },
        spacePolicy: 'all',
        timeoutMs: cfg.timeoutMs,
        isConcurrencySafe: () => true,
        summarizeCall: () => '沙箱表达式求值',
        summarizeResult: (out) => (out.ok ? '沙箱计算完成' : '沙箱执行失败'),
        execute: async (args, execCtx): Promise<AgentToolOutput> => {
          if (args.code.length > MAX_CODE_LENGTH) {
            return {
              ok: false,
              llmContent: `代码体积超过 ${MAX_CODE_LENGTH} 字符上限。`,
              error: { code: 'SANDBOX_INPUT_TOO_LARGE', message: '输入脚本过大', retryable: false },
            };
          }

          const started = Date.now();
          if (runner) {
            try {
              const out = await runner.evaluate({
                code: args.code,
                timeoutMs: cfg.timeoutMs,
                signal: execCtx.signal,
              });
              const capped = out.resultJson.length > cfg.maxOutputChars
                ? `${out.resultJson.slice(0, cfg.maxOutputChars - 14)}...(truncated)`
                : out.resultJson;
              return {
                ok: true,
                llmContent: capped,
                uiPayload: {
                  mode: 'webview_runner',
                  durationMs: out.durationMs,
                  logsCount: out.logs.length,
                },
                provenance: 'local_derived',
              };
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              return {
                ok: false,
                llmContent: `沙箱执行失败：${msg}`,
                error: { code: 'SANDBOX_EXEC_ERROR', message: msg, retryable: false },
              };
            }
          }

          try {
            const { value, logs } = evaluateSafeScript(args.code, execCtx.signal);
            const payloadValue =
              logs.length === 0
                ? value
                : value === undefined
                  ? (logs.length === 1 ? logs[0] : { console: logs })
                  : { result: value, console: logs };
            const { json, truncated } = serializeSandboxResult(payloadValue, cfg.maxOutputChars);
            return {
              ok: true,
              llmContent: json,
              uiPayload: {
                mode: 'safe_ast_eval',
                durationMs: Date.now() - started,
                truncated,
                logsCount: logs.length,
              },
              provenance: 'local_derived',
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
              ok: false,
              llmContent: `沙箱表达式求值失败：${msg}`,
              error: {
                code: 'SANDBOX_EVAL_ERROR',
                message: msg,
                retryable: true,
                hintForModel:
                  '沙箱无 DOM/window/网络，支持标准 ES6 数值计算、循环、数组方法、函数及 return / console.log。请修正语法后重试。',
              },
            };
          }
        },
      });
    },
  };
}

export const jsSandboxPlugin: PixoryPluginModule = createJsSandboxPlugin();
