/**
 * 长对话 Epoch 分块滚动与 KV Cache 稳定性自动化回归测试
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const {
  computeEpochContext,
  advanceEpochAnchor,
  estimateMessageTokens,
} = loadTsModule('src/ai/context/epochContextManager.ts');

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function createMockMessages(count, tokensPerMsg = 50) {
  const messages = [];
  const chars = Math.round(tokensPerMsg * 1.5);
  for (let i = 1; i <= count; i++) {
    messages.push({
      id: `msg_${i.toString().padStart(3, '0')}`,
      threadId: 'th_mock',
      role: i % 2 === 1 ? 'user' : 'assistant',
      status: 'completed',
      content: `Round ${i} content ` + 'A'.repeat(chars),
      createdAt: new Date(Date.now() + i * 1000).toISOString(),
    });
  }
  return messages;
}

test('Epoch-01: 前 16 轮（小于基础窗口）首次初始化锚点为首条消息，历史完全保留', () => {
  const msgs10 = createMockMessages(10, 50);

  const res = computeEpochContext(msgs10, null, { baseWindow: 16, epochStride: 8 });
  assert.strictEqual(res.activeAnchorMessageId, 'msg_001');
  assert.strictEqual(res.historyMessages.length, 10);
  assert.strictEqual(res.shouldAdvanceEpoch, false);
  assert.strictEqual(res.isAnchorSelfHealed, false);
});

test('Epoch-02: 稳态 16+8 轮滑动窗口机制与单调递增前缀包含 (KV Cache 稳定命中期)', () => {
  let anchorId = 'msg_001';

  // 16 轮消息已就绪，已形成前缀
  const msgs16 = createMockMessages(16, 50);
  const res16 = computeEpochContext(msgs16, anchorId, { baseWindow: 16, epochStride: 8 });
  assert.strictEqual(res16.historyMessages.length, 16);
  const prefix16Hash = sha256(res16.historyMessages.map(m => m.content).join('\n'));

  // 第 17 轮到第 23 轮（增量未满 8 轮），锚点绝对不变！
  for (let turn = 17; turn <= 23; turn++) {
    const currentMsgs = createMockMessages(turn, 50);
    const stepRes = computeEpochContext(currentMsgs, anchorId, { baseWindow: 16, epochStride: 8 });
    assert.strictEqual(stepRes.activeAnchorMessageId, 'msg_001', `第 ${turn} 轮锚点不得擅自变化`);
    assert.strictEqual(stepRes.shouldAdvanceEpoch, false, `第 ${turn} 轮未满 8 轮增量，不得翻页`);

    // 关键校验：前 16 轮的内容在后续轮次的消息数组头部必须完全一致（KV Cache 命中基石）
    const head16Content = stepRes.historyMessages.slice(0, 16).map(m => m.content).join('\n');
    assert.strictEqual(sha256(head16Content), prefix16Hash, `第 ${turn} 轮前缀必须与第 16 轮严格一致`);
  }
});

test('Epoch-03: 满 8 轮增量时平滑翻页翻动 Epoch (Stride 步进)', () => {
  const anchorId = 'msg_001';

  // 达到 16 + 8 = 24 轮，触发步进翻页
  const msgs24 = createMockMessages(24, 50);
  const res24 = computeEpochContext(msgs24, anchorId, { baseWindow: 16, epochStride: 8 });

  assert.strictEqual(res24.shouldAdvanceEpoch, true, '满 8 轮增量必须触发 shouldAdvanceEpoch');

  // 执行步进翻页
  const advanceRes = advanceEpochAnchor(msgs24, res24.activeAnchorMessageId, { epochStride: 8 });
  // 锚点应该从 msg_001 步进 8 轮移动到 msg_009
  assert.strictEqual(advanceRes.nextAnchorMessageId, 'msg_009');

  // 以新锚点计算下一阶段上下文
  const nextStage = computeEpochContext(msgs24, advanceRes.nextAnchorMessageId, { baseWindow: 16, epochStride: 8 });
  // 剩余有效消息为 24 - 8 = 16 条
  assert.strictEqual(nextStage.historyMessages.length, 16);
  assert.strictEqual(nextStage.historyMessages[0].id, 'msg_009');
  assert.strictEqual(nextStage.historyMessages[nextStage.historyMessages.length - 1].id, 'msg_024');
  assert.strictEqual(nextStage.shouldAdvanceEpoch, false);
});

test('Epoch-04: Token 水位超限兜底强制触发翻页 (防上下文溢出)', () => {
  const anchorId = 'msg_001';

  // 17 轮消息（增量仅 1 轮，未达到 8 轮），但单条增量消息极大（超过 12,000 tokens）
  const msgsHeavy = createMockMessages(16, 50);
  // 追加一条超大增量消息
  msgsHeavy.push({
    id: 'msg_017',
    threadId: 'th_mock',
    role: 'user',
    status: 'completed',
    content: '大文本 '.repeat(15000), // ~15,000 tokens > maxEpochTokens (12,000)
    createdAt: new Date().toISOString(),
  });

  const res = computeEpochContext(msgsHeavy, anchorId, { baseWindow: 16, epochStride: 8, maxEpochTokens: 12000 });
  assert.strictEqual(res.shouldAdvanceEpoch, true, 'Token 超过 maxEpochTokens 必须强制翻页');
});

test('Epoch-05: 锚点消息在数据库中被删除或失效时的自动降级自愈', () => {
  // 传入一个已经被删除的孤儿锚点
  const deletedAnchorId = 'msg_deleted_999';
  const msgs = createMockMessages(20, 50);

  const res = computeEpochContext(msgs, deletedAnchorId, { baseWindow: 16, epochStride: 8 });
  // 应自动降级自愈，不抛异常崩溃
  assert.strictEqual(res.isAnchorSelfHealed, true, '必须标记自愈');
  assert.ok(res.historyMessages.length > 0);
  assert.ok(res.activeAnchorMessageId);
  assert.notStrictEqual(res.activeAnchorMessageId, deletedAnchorId);
});

test('Epoch-06: Schema V78 数据库迁移与 cacheAnchorMessageId 持久化字段定义', () => {
  const schema = loadTsModule('src/database/schema.ts');
  assert.ok(schema.DATABASE_VERSION >= 78);
  assert.match(schema.MIGRATION_STATEMENTS_V78, /ALTER TABLE ai_threads ADD COLUMN cacheAnchorMessageId TEXT;/);
});
