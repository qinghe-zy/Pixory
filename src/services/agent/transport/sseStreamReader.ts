import { createParser, type EventSourceMessage } from 'eventsource-parser';

import {
  dispatchAiStreamEvent,
  type AiStreamEvent,
  type AiStreamEventHandler,
} from '../../../ai/providers/base';

export interface SseReaderOptions {
  signal?: AbortSignal;
  idleTimeoutMs?: number;
}

const DEFAULT_SSE_IDLE_TIMEOUT_MS = 30_000;

function createSseAbortError(reason?: unknown): Error {
  if (reason instanceof Error && reason.name === 'AbortError') {
    return reason;
  }
  const err = new Error(typeof reason === 'string' && reason ? reason : 'Aborted');
  err.name = 'AbortError';
  return err;
}

function readNextChunkWithGuards(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal?: AbortSignal,
  idleTimeoutMs = DEFAULT_SSE_IDLE_TIMEOUT_MS,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (signal?.aborted) {
    return Promise.reject(createSseAbortError(signal.reason));
  }

  return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const failAndCancel = (err: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      void reader.cancel().catch(() => {
        return undefined;
      });
      reject(err);
    };

    const onAbort = () => {
      failAndCancel(createSseAbortError(signal?.reason));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    if (idleTimeoutMs > 0) {
      timer = setTimeout(() => {
        failAndCancel(new Error(`SSE stream idle timeout after ${idleTimeoutMs}ms`));
      }, idleTimeoutMs);
    }

    reader.read().then(
      (result) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(result);
      },
      (err) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

/**
 * 强类型 SSE 事件读取器（基于 eventsource-parser）：
 * - 完整遵循 SSE field / event / multi-line data / CRLF 规范；
 * - 支持 AbortSignal 主动 reader.cancel() 物理断流；
 * - 支持 30s 空闲帧超时断开僵尸连接。
 */
export async function streamTypedSseReader(
  body: ReadableStream<Uint8Array>,
  eventParser: (message: EventSourceMessage) => AiStreamEvent[],
  onEvent: AiStreamEventHandler,
  options?: SseReaderOptions,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  const signal = options?.signal;
  const idleTimeoutMs = options?.idleTimeoutMs ?? DEFAULT_SSE_IDLE_TIMEOUT_MS;
  const pendingEvents: AiStreamEvent[] = [];

  const parser = createParser({
    onEvent(message) {
      const events = eventParser(message);
      for (let i = 0; i < events.length; i++) {
        pendingEvents.push(events[i]);
      }
    },
  });

  const drainPending = async () => {
    while (pendingEvents.length > 0) {
      const next = pendingEvents.shift()!;
      await dispatchAiStreamEvent(onEvent, next);
    }
  };

  let lastTail = '';
  try {
    while (true) {
      const { done, value } = await readNextChunkWithGuards(reader, signal, idleTimeoutMs);
      if (done) {
        break;
      }

      const decoded = decoder.decode(value, { stream: true });
      if (decoded) {
        parser.feed(decoded);
        lastTail = (lastTail + decoded).slice(-4);
        await drainPending();
      }
    }

    const tail = decoder.decode();
    if (tail) {
      parser.feed(tail);
      lastTail = (lastTail + tail).slice(-4);
      await drainPending();
    }

    // Flush any final SSE event terminated without a trailing blank line.
    if (lastTail && !lastTail.endsWith('\n\n') && !lastTail.endsWith('\r\n\r\n')) {
      parser.feed('\n\n');
      await drainPending();
    }
  } catch (err) {
    if (signal?.aborted) {
      void reader.cancel().catch(() => {
        return undefined;
      });
    }
    throw err;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // reader may already be released after cancel
      void 0;
    }
  }
}

/**
 * 通用 SSE 流式行读取器
 * 向后兼容行级 `lineParser('data: ...')`，同时兼容多行 data 与缺少空行分隔的中转站流。
 */
export async function streamSseReader(
  body: ReadableStream<Uint8Array>,
  lineParser: (line: string) => AiStreamEvent[],
  onEvent: AiStreamEventHandler,
  options?: SseReaderOptions,
): Promise<void> {
  await streamTypedSseReader(
    body,
    (message) => {
      const singleLineEvents = lineParser(`data: ${message.data}`);
      if (singleLineEvents.length > 0 || !message.data.includes('\n')) {
        return singleLineEvents;
      }
      // Compatibility fallback for relays emitting adjacent `data:` lines without blank separators.
      const subLines = message.data.split(/\r?\n/);
      const combined: AiStreamEvent[] = [];
      for (let i = 0; i < subLines.length; i++) {
        const sub = subLines[i].trim();
        if (!sub) {
          continue;
        }
        const parsed = lineParser(`data: ${sub}`);
        for (let j = 0; j < parsed.length; j++) {
          combined.push(parsed[j]);
        }
      }
      return combined;
    },
    onEvent,
    options,
  );
}
