/**
 * 协作式工具超时守护插件（对标 @deepseek-ai/dsh-tool-call-timeout-policy）
 *
 * 挂载扩展点：tools/execute waterfall
 * 仅在工具声明了 timeoutMs 时派生子 deadline AbortSignal，执行结束后无论成功失败
 * 在 finally 中严格恢复上游 exec.signal，确保 post-execute 不误判超时信号；
 * 若确由本超时计时器触发，统一归并为结构化 TOOL_TIMEOUT 错误返回模型。
 */
import { PLUGIN_API_VERSION, type AgentToolOutput, type PixoryPluginModule } from '../../agent-core';

export const TOOL_TIMEOUT_CODE = 'TOOL_TIMEOUT';

export const guardTimeoutPlugin: PixoryPluginModule = {
  id: 'pixory.guard-timeout',
  apiVersion: PLUGIN_API_VERSION,
  name: '协作式工具超时守护',
  version: '1.0.0',
  category: 'system',
  spacePolicy: 'all',
  apply(ctx) {
    ctx.on('tools/execute', async (exec, next): Promise<AgentToolOutput> => {
      const timeoutMs = exec.tool.timeoutMs;
      if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        return next();
      }

      const upstream = exec.signal;
      if (upstream.aborted) {
        return next();
      }

      const deadlineCtrl = new AbortController();
      let ownTimerFired = false;

      const onUpstreamAbort = () => {
        clearTimeout(timer);
        if (!deadlineCtrl.signal.aborted) {
          deadlineCtrl.abort(upstream.reason ?? 'upstream_aborted');
        }
      };

      const timer = setTimeout(() => {
        ownTimerFired = true;
        if (!deadlineCtrl.signal.aborted) {
          deadlineCtrl.abort(TOOL_TIMEOUT_CODE);
        }
      }, timeoutMs);

      upstream.addEventListener('abort', onUpstreamAbort, { once: true });
      exec.signal = deadlineCtrl.signal;

      try {
        const result = await next();
        if (ownTimerFired && !upstream.aborted) {
          return {
            ok: false,
            llmContent: `工具 ${exec.toolName} 执行超时 (${timeoutMs}ms)`,
            error: {
              code: TOOL_TIMEOUT_CODE,
              message: `执行超时 (${Math.round(timeoutMs / 1000)}s)`,
              retryable: false,
            },
          };
        }
        return result;
      } catch (err) {
        if (ownTimerFired && !upstream.aborted) {
          return {
            ok: false,
            llmContent: `工具 ${exec.toolName} 执行超时 (${timeoutMs}ms)`,
            error: {
              code: TOOL_TIMEOUT_CODE,
              message: `执行超时 (${Math.round(timeoutMs / 1000)}s)`,
              retryable: false,
            },
          };
        }
        throw err;
      } finally {
        clearTimeout(timer);
        upstream.removeEventListener('abort', onUpstreamAbort);
        exec.signal = upstream;
      }
    });
  },
};

export default guardTimeoutPlugin;
