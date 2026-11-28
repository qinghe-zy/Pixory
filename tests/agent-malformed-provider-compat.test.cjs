const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const { assertOkResponse, isNativeDowngradeError } = loadTsModule('src/ai/providers/base.ts');
const { tryHealJson } = loadTsModule('src/services/agent/transport/streamToolAccumulator.ts');
const { streamSseReader } = loadTsModule('src/services/agent/transport/sseStreamReader.ts');
const { parseOpenAiAgentStreamLine } = loadTsModule('src/services/agent/transport/openAiAgentAdapter.ts');

test('MP-01: SSE 解析兼容 CRLF、多字节中文切分、注释心跳、缺空行中转流与尾部无空行 flush', async () => {
  const encoder = new TextEncoder();
  const payload1 = `data: ${JSON.stringify({ choices: [{ delta: { content: '你好，世界🚀' } }] })}\r\n`;
  const payload2 = `: keep-alive comment\r\n\r\ndata: ${JSON.stringify({ choices: [{ delta: { content: '第二段' } }] })}\ndata: [DONE]\n`;
  const combinedBytes = encoder.encode(payload1 + payload2);

  // 故意把多字节 UTF-8 字节流从中间每 7 个字节拆成碎片喂入
  const body = new ReadableStream({
    start(controller) {
      for (let i = 0; i < combinedBytes.length; i += 7) {
        controller.enqueue(combinedBytes.slice(i, i + 7));
      }
      controller.close();
    },
  });

  const events = [];
  await streamSseReader(body, parseOpenAiAgentStreamLine, (ev) => {
    events.push(ev);
  });

  const texts = events.filter((e) => e.type === 'answer_delta').map((e) => e.text).join('');
  assert.equal(texts, '你好，世界🚀第二段');
  assert.ok(events.some((e) => e.type === 'completed'));
});

test('MP-02: AbortSignal 立即中断阻塞流并调用 reader.cancel()；空闲超时触发断开', async () => {
  let cancelCalled = 0;
  const hangingStream = new ReadableStream({
    pull() {
      return new Promise(() => {
        // intentionally never resolves to simulate hung mobile socket
      });
    },
    cancel() {
      cancelCalled += 1;
    },
  });

  const ac = new AbortController();
  setTimeout(() => ac.abort(new Error('user stop')), 25);

  await assert.rejects(
    () => streamSseReader(hangingStream, parseOpenAiAgentStreamLine, () => undefined, {
      signal: ac.signal,
      idleTimeoutMs: 5_000,
    }),
    (err) => err && err.name === 'AbortError',
  );
  assert.equal(cancelCalled, 1);

  let idleCancelCalled = 0;
  const idleStream = new ReadableStream({
    pull() {
      return new Promise(() => undefined);
    },
    cancel() {
      idleCancelCalled += 1;
    },
  });

  await assert.rejects(
    () => streamSseReader(idleStream, parseOpenAiAgentStreamLine, () => undefined, {
      idleTimeoutMs: 35,
    }),
    /idle timeout/i,
  );
  assert.equal(idleCancelCalled, 1);
});

test('MP-03: tryHealJson 结合 jsonrepair 修复单引号/无引号键/Markdown围栏且安全拒绝非对象乱码', () => {
  const r1 = tryHealJson("{'query': 'Pixory agent', 'limit': 5,}");
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.parsed, { query: 'Pixory agent', limit: 5 });

  const r2 = tryHealJson('{query: "deepseek harness", tags: ["core", "ui"]}');
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.parsed, { query: 'deepseek harness', tags: ['core', 'ui'] });

  const garbage = tryHealJson('<<<ILLEGAL BINARY GARBAGE>>>');
  assert.equal(garbage.ok, false);

  const arrayOnly = tryHealJson('[1, 2, 3]');
  assert.equal(arrayOnly.ok, false);
});

test('MP-04: assertOkResponse 附加 .status / .code / 脱敏 rawDetail，区分 CONTEXT_WINDOW_EXCEEDED 与降级错误', async () => {
  await assert.rejects(
    () =>
      assertOkResponse(
        new Response(JSON.stringify({ error: { message: 'This model maximum context length is 128000 tokens sk-abc1234567890secret' } }), {
          status: 400,
        }),
        'fallback',
      ),
    (err) => {
      assert.equal(err.status, 400);
      assert.equal(err.code, 'CONTEXT_WINDOW_EXCEEDED');
      assert.equal(err.rawDetail.includes('sk-abc1234567890secret'), false);
      assert.equal(isNativeDowngradeError(err), false, '上下文超限 400 严禁误判为特性不支持降级');
      return true;
    },
  );

  await assert.rejects(
    () =>
      assertOkResponse(
        new Response(JSON.stringify({ error: { message: 'Unknown parameter: web_search_preview' } }), {
          status: 400,
        }),
        'fallback',
      ),
    (err) => {
      assert.equal(err.status, 400);
      assert.equal(err.code, 'BAD_REQUEST');
      assert.equal(isNativeDowngradeError(err), true);
      return true;
    },
  );

  await assert.rejects(
    () => assertOkResponse(new Response('Unauthorized', { status: 401 }), 'fallback'),
    (err) => err.status === 401 && err.code === 'AUTH' && isNativeDowngradeError(err) === false,
  );
  await assert.rejects(
    () => assertOkResponse(new Response('Not Found', { status: 404 }), 'fallback'),
    (err) => err.status === 404 && err.code === 'NOT_FOUND' && isNativeDowngradeError(err) === true,
  );
  await assert.rejects(
    () => assertOkResponse(new Response('Rate Limit', { status: 429 }), 'fallback'),
    (err) => err.status === 429 && err.code === 'RATE_LIMIT' && isNativeDowngradeError(err) === false,
  );
  await assert.rejects(
    () => assertOkResponse(new Response('Bad Gateway', { status: 502 }), 'fallback'),
    (err) => err.status === 502 && err.code === 'UPSTREAM' && isNativeDowngradeError(err) === false,
  );
});
