const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod');
const { loadTsModule } = require('./helpers/loadTsModule.cjs');

const root = path.resolve(__dirname, '..');

function loadRunStoreWithReactMock() {
  return loadTsModule('src/components/agent/agentRunStore.ts', {
    react: {
      useEffect: () => undefined,
      useState: (init) => [typeof init === 'function' ? init() : init, () => undefined],
    },
  });
}

function makeBaseSnapshot(overrides = {}) {
  const now = overrides.updatedAt ?? '2026-11-25T15:00:00.000Z';
  return {
    id: 'run_v1',
    schemaVersion: 1,
    space: 'normal',
    threadId: 'th_art_1',
    messageId: 'msg_art_1',
    generationId: 'gen_v1',
    versionIndex: 1,
    profileId: 'long_chat',
    contextMode: 'general',
    status: 'completed',
    taintLevel: 0,
    steps: [],
    citations: [],
    artifacts: [],
    pendingApproval: null,
    usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30, stepsCount: 1 },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('REG-01 [版本隔离]: 刷新重生成 v2 在自身快照就绪前绝不闪出 v1 制品，且双版本各自保真', () => {
  const runStore = loadRunStoreWithReactMock();

  const v1Artifact = {
    id: 'art_v1',
    kind: 'sandbox_html',
    title: '第一版卡片',
    metadata: { code: '<!DOCTYPE html><html><body>v1</body></html>' },
  };
  const v1Snapshot = makeBaseSnapshot({
    id: 'run_v1',
    versionIndex: 1,
    artifacts: [v1Artifact],
    updatedAt: '2026-11-25T15:00:01.000Z',
  });

  runStore.upsertAgentRunSnapshot(v1Snapshot);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_art_1', 1)?.artifacts[0]?.id, 'art_v1');

  // When regenerating v2 before v2 writes its own snapshot, #v2 does not exist yet
  // and baseKey still holds v1 -> must NOT flash v1's artifact for versionIndex = 2!
  assert.equal(
    runStore.getAgentRunSnapshot('normal', 'msg_art_1', 2),
    null,
    'v2 快照尚未写入时不能回退读取 v1 的 baseKey 导致制品闪烁',
  );

  // Even a legacy baseKey snapshot without versionIndex must never bleed into v2+
  const legacyV1 = makeBaseSnapshot({
    id: 'run_legacy',
    messageId: 'msg_legacy_1',
    versionIndex: undefined,
    artifacts: [v1Artifact],
  });
  runStore.upsertAgentRunSnapshot(legacyV1);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_legacy_1', 1)?.id, 'run_legacy');
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_legacy_1', 2), null);

  // When v2 writes its snapshot, v1 must remain intact on #v1 and stale v1 upsert must not clobber v2 baseKey
  const v2Artifact = {
    id: 'art_v2',
    kind: 'sandbox_html',
    title: '第二版卡片',
    metadata: { code: '<!DOCTYPE html><html><body>v2</body></html>' },
  };
  const v2Snapshot = makeBaseSnapshot({
    id: 'run_v2',
    generationId: 'gen_v2',
    versionIndex: 2,
    artifacts: [v2Artifact],
    updatedAt: '2026-11-25T15:05:00.000Z',
  });
  runStore.upsertAgentRunSnapshot(v2Snapshot);

  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_art_1', 2)?.artifacts[0]?.id, 'art_v2');
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_art_1', 1)?.artifacts[0]?.id, 'art_v1');

  // Re-upserting / hydrating older v1 must not replace newer v2 in baseKey
  runStore.upsertAgentRunSnapshot(v1Snapshot);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_art_1')?.versionIndex, 2);

  runStore.hydrateAgentRunSnapshotsBatch([
    makeBaseSnapshot({
      id: 'run_h1',
      messageId: 'msg_hyd_1',
      versionIndex: 2,
      artifacts: [v2Artifact],
      updatedAt: '2026-11-25T15:05:00.000Z',
    }),
    makeBaseSnapshot({
      id: 'run_h0',
      messageId: 'msg_hyd_1',
      versionIndex: 1,
      artifacts: [v1Artifact],
      updatedAt: '2026-11-25T15:00:00.000Z',
    }),
  ]);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_hyd_1')?.versionIndex, 2);
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_hyd_1', 1)?.artifacts[0]?.id, 'art_v1');
  assert.equal(runStore.getAgentRunSnapshot('normal', 'msg_hyd_1', 2)?.artifacts[0]?.id, 'art_v2');
});

test('REG-02 [Artifact流式更新]: UniversalAgentLoop 透传 versionIndex 并实时将流式取景框与成片推送至 #vN', async () => {
  const { UniversalAgentLoop } = loadTsModule('src/agent-core/runtime/universalAgentLoop.ts');
  const { DEFAULT_SESSION_PROFILES } = loadTsModule('src/agent-core/kernel/types.ts');
  const runStore = loadRunStoreWithReactMock();

  // Seed existing v1 artifact to prove v2 streaming never gets swallowed by v1
  runStore.upsertAgentRunSnapshot(
    makeBaseSnapshot({
      id: 'run_v1',
      messageId: 'msg_stream_art',
      versionIndex: 1,
      artifacts: [
        {
          id: 'art_v1',
          kind: 'sandbox_html',
          title: '旧版本',
          metadata: { code: '<!DOCTYPE html><html><body>old</body></html>' },
        },
      ],
    }),
  );

  const partialJson =
    '{"title":"交付量对比","language":"html","code":"<!DOCTYPE html><html><head><title>对比</title></head><body><div id=\\"app\\">chart</div></body></html>"}';
  const mockTransport = {
    contractVersion: 1,
    id: 'mock.artifact',
    async streamAgentTurn(req, onEvent) {
      if (req.messages.every((m) => m.role !== 'tool')) {
        await onEvent({
          type: 'tool_call_delta',
          index: 0,
          id: 'tc_art_1',
          name: 'artifact_create',
          argumentsDelta: partialJson.slice(0, 80),
        });
        await onEvent({
          type: 'tool_call_delta',
          index: 0,
          id: 'tc_art_1',
          name: 'artifact_create',
          argumentsDelta: partialJson.slice(80),
        });
        await onEvent({
          type: 'tool_call_complete',
          toolCall: {
            id: 'tc_art_1',
            name: 'artifact_create',
            arguments: partialJson,
          },
        });
        await onEvent({ type: 'completed', finishReason: 'tool_calls' });
        return;
      }
      await onEvent({ type: 'text_delta', text: '卡片已生成完毕。' });
      await onEvent({ type: 'completed', finishReason: 'stop' });
    },
  };

  const artifactTool = {
    id: 'builtin.artifact_create',
    name: 'artifact_create',
    description: '生成交互式沙箱制品',
    inputSchema: z.object({
      title: z.string(),
      language: z.string(),
      code: z.string(),
    }),
    effects: { egress: 'none', write: 'local_deliverable' },
    spacePolicy: 'all',
    idempotent: false,
    execute: async (args) => ({
      ok: true,
      llmContent: `created:${args.title}`,
      artifacts: [
        {
          id: 'art_v2_live',
          kind: 'sandbox_html',
          title: args.title,
          metadata: { code: args.code, language: args.language },
        },
      ],
    }),
  };

  const observedSnapshots = [];
  let sawStreamingDraftInStoreV2 = false;
  const controller = new AbortController();
  const loop = new UniversalAgentLoop({ transport: mockTransport });

  const result = await loop.run({
    runId: 'run_stream_v2',
    space: 'normal',
    threadId: 'th_art_1',
    messageId: 'msg_stream_art',
    generationId: 'gen_v2',
    versionIndex: 2,
    profile: DEFAULT_SESSION_PROFILES.long_chat,
    contextMode: 'general',
    apiKey: 'k',
    baseUrl: 'https://x.invalid',
    modelId: 'deepseek-chat',
    messages: [{ id: 'u1', role: 'user', content: '做一张对比卡片' }],
    tools: [artifactTool],
    signal: controller.signal,
    onSnapshot: (snap) => {
      observedSnapshots.push(snap);
      runStore.upsertAgentRunSnapshot(snap);
      const storeV2 = runStore.getAgentRunSnapshot('normal', 'msg_stream_art', 2);
      if (storeV2?.streamingArtifactDraft?.code?.includes('<!DOCTYPE html>')) {
        sawStreamingDraftInStoreV2 = true;
      }
    },
  });

  assert.equal(result.snapshot.status, 'completed');
  assert.equal(result.snapshot.versionIndex, 2);
  assert.ok(observedSnapshots.length > 0);
  assert.ok(
    observedSnapshots.every((s) => s.versionIndex === 2),
    '每次 onSnapshot 都必须保留 versionIndex=2',
  );
  assert.equal(
    sawStreamingDraftInStoreV2,
    true,
    '流式构建期间 agentRunStore #v2 必须实时收到 streamingArtifactDraft',
  );
  assert.equal(
    runStore.getAgentRunSnapshot('normal', 'msg_stream_art', 2)?.artifacts[0]?.id,
    'art_v2_live',
    '完成后 #v2 必须持有新生成的制品',
  );
  assert.equal(
    runStore.getAgentRunSnapshot('normal', 'msg_stream_art', 1)?.artifacts[0]?.id,
    'art_v1',
    '#v1 历史制品必须保持独立不被覆盖',
  );
});

test('REG-03 [桥接与组件契约]: versionIndex 桥接透传、思考闪烁隔离与空聊天防串卡契约完好', () => {
  const bridgeSrc = fs.readFileSync(path.join(root, 'src/ai/agentChatBridge.ts'), 'utf8');
  const bubbleSrc = fs.readFileSync(path.join(root, 'src/components/ai/AiMessageBubble.tsx'), 'utf8');
  const streamTextSrc = fs.readFileSync(
    path.join(root, 'src/components/ai/AiStreamingMessageText.tsx'),
    'utf8',
  );
  const thinkingBlockSrc = fs.readFileSync(
    path.join(root, 'src/components/ai/AiThinkingBlock.tsx'),
    'utf8',
  );
  const chatScreenSrc = fs.readFileSync(path.join(root, 'src/screens/AiChatScreen.tsx'), 'utf8');
  const sessionConfigSrc = fs.readFileSync(
    path.join(root, 'src/screens/AiSessionConfigScreen.tsx'),
    'utf8',
  );
  const viewfinderSrc = fs.readFileSync(
    path.join(root, 'src/components/ai/AiSandboxArtifactViewfinder.tsx'),
    'utf8',
  );

  // Bug 1: agentChatBridge, viewfinder entrance animation & streaming indicator suppression
  assert.match(bridgeSrc, /versionIndex:\s*input\.versionIndex\s*\?\?\s*1/);
  assert.match(bubbleSrc, /const hasActiveToolStep = inlineThinkingSteps\.some/);
  assert.match(bubbleSrc, /const hasStreamingArtifact = renderedAgentArtifacts\.some/);
  assert.match(bubbleSrc, /suppressTypingIndicator=\{/);
  assert.match(streamTextSrc, /return suppressTypingIndicator \? null : <AiTypingIndicator \/>;/);
  assert.match(viewfinderSrc, /initialStreamingRef/);
  assert.match(viewfinderSrc, /isReduceMotionEnabled/);
  assert.match(viewfinderSrc, /<Animated\.View[\s\S]*key="sandbox-expanded-viewfinder"/);

  // Bug 2: thinking expand flicker prevention while keeping flat inline layout + absorber smoothing + anchor gating
  assert.doesNotMatch(thinkingBlockSrc, /<ScrollView/);
  assert.doesNotMatch(thinkingBlockSrc, /expandedTimelineScroll/);
  assert.match(thinkingBlockSrc, /FrozenThinkingParagraphs/);
  assert.match(thinkingBlockSrc, /<AiStreamingHeightAbsorberB/);
  assert.match(bubbleSrc, /isLiveBottomStreaming/);
  assert.match(bubbleSrc, /recyclingKey=\{`\$\{space\}:assistant-avatar:\$\{assistantAvatar\.avatarUri\}`\}/);
  assert.match(bubbleSrc, /recyclingKey=\{`\$\{space\}:user-avatar:\$\{userProfile\.avatarUri\}`\}/);
  assert.match(bubbleSrc, /transition=\{0\}/);
  assert.doesNotMatch(bubbleSrc, /onThinkingHeaderAnchorShift/);

  assert.match(chatScreenSrc, /onAnchorShift=\{preserveThinkingHeaderAnchor\}/);
  assert.doesNotMatch(chatScreenSrc, /onThinkingHeaderAnchorShift=\{preserveThinkingHeaderAnchor\}/);
  assert.match(chatScreenSrc, /const AiChatMessageListFooter = memo\(/);
  assert.match(chatScreenSrc, /const AiChatSystemTaskHeader = memo\(/);
  assert.match(chatScreenSrc, /accessibilityLabel="继续任务"[\s\S]*accessibilityRole="button"/);
  assert.match(chatScreenSrc, /ListFooterComponent=\{messageListFooterElement\}/);
  assert.match(chatScreenSrc, /ListHeaderComponent=\{systemTaskHeaderElement\}/);

  // Verify onThinkingExpandedChange no longer expands thinkingAnchorSpacerHeight
  const toggleStart = chatScreenSrc.indexOf('onThinkingExpandedChange={(messageId, expanded) => {');
  const toggleEnd = chatScreenSrc.indexOf('userProfile={{', toggleStart);
  const toggleBody = chatScreenSrc.slice(toggleStart, toggleEnd);
  assert.doesNotMatch(toggleBody, /setThinkingAnchorSpacerHeight/);

  // Bug 3: empty chat role card bleed prevention in AiSessionConfigScreen
  const emptyResetStart = sessionConfigSrc.indexOf('const resetDraftStateForEmptyThread = useCallback');
  const emptyResetEnd = sessionConfigSrc.indexOf('const reloadConfig = useCallback', emptyResetStart);
  const emptyResetBlock = sessionConfigSrc.slice(emptyResetStart, emptyResetEnd);
  assert.match(emptyResetBlock, /setRoleCardSummary\('默认角色'\)/);
  assert.match(emptyResetBlock, /setAvatarUri\(null\)/);
  assert.match(emptyResetBlock, /setCustomAvatar\(false\)/);
  assert.match(emptyResetBlock, /setAvatarEnabled\(true\)/);
  assert.match(emptyResetBlock, /setAvatarPickerExpanded\(false\)/);
  assert.match(emptyResetBlock, /setBoundaryMode\(/);
  assert.match(emptyResetBlock, /setConfigLoaded\(false\)/);
  assert.match(sessionConfigSrc, /if \(!capturedThreadId\) \{\s*resetDraftStateForEmptyThread\(\);/);
  assert.match(sessionConfigSrc, /if \(!visible \|\| !threadId\)/);
  assert.match(sessionConfigSrc, /requestId !== reloadRequestIdRef\.current/);
  assert.match(sessionConfigSrc, /loadedContextKeyRef\.current !== contextKey/);

  const resetEffectIdx = sessionConfigSrc.indexOf('void reloadConfig();', emptyResetEnd);
  const autoSaveIdx = sessionConfigSrc.indexOf('void updateAiThreadSessionConfig({');
  assert.ok(
    resetEffectIdx > 0 && autoSaveIdx > resetEffectIdx,
    '上下文重置 effect 必须在防抖自动保存 effect 之前声明',
  );
});
