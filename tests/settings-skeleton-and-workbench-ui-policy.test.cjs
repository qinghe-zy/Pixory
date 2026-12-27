const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

test('WP2: settings skeleton previews support reduced motion and proper animation cleanup', () => {
  const perfScreen = read('src/screens/PerformanceSettingsScreen.tsx');
  const pacingPreview = read('src/im/components/ImPacingLiveSkeletonPreview.tsx');
  const imSettings = read('src/im/screens/ImCompanionSettingsScreen.tsx');
  const appearanceScreen = read('src/screens/ChatAppearanceSettingsScreen.tsx');

  // PerformanceSettingsScreen dual animated long-message folding + Reanimated streaming previews
  const streamingPreviews = read('src/components/PerformanceStreamingPreviews.tsx');
  assert.match(perfScreen, /SoftMistPageBackdrop|SettingsScaffold/);
  assert.match(perfScreen, /useReducedMotion/);
  assert.match(perfScreen, /loop\.stop\(\)/);
  assert.match(perfScreen, /FoldedLongMessageSkeletonPreview/);
  assert.match(perfScreen, /UnfoldedLongMessageSkeletonPreview/);
  assert.match(perfScreen, /TactileOptionTile/);
  assert.match(streamingPreviews, /SmoothStreamingSkeletonPreview/);
  assert.match(streamingPreviews, /TypewriterSkeletonPreview/);
  assert.match(streamingPreviews, /cancelAnimation/);
  assert.match(streamingPreviews, /LinearGradient/);
  assert.match(streamingPreviews, /withSpring/);
  // Smooth streaming windows must be strictly sequential (zero multi-line overlap)
  const smoothMatches = [...streamingPreviews.matchAll(/\{\s*start:\s*([\d.]+),\s*end:\s*([\d.]+)\s*\}/g)];
  assert.ok(smoothMatches.length >= 4, 'Expected 4 sequential SMOOTH_WINDOWS entries');
  for (let i = 1; i < 4; i += 1) {
    const prevEnd = Number(smoothMatches[i - 1][2]);
    const currStart = Number(smoothMatches[i][1]);
    assert.ok(
      currStart >= prevEnd - 1e-6,
      `Smooth streaming line ${i + 1} (${currStart}) must not overlap line ${i} end (${prevEnd})`,
    );
  }
  assert.doesNotMatch(perfScreen, /Alert\.alert/);

  // ImPacingLiveSkeletonPreview strictly under 300-line IM red line
  const pacingLines = pacingPreview.split(/\r?\n/).length;
  assert.ok(pacingLines <= 300, `ImPacingLiveSkeletonPreview must be <= 300 lines, got ${pacingLines}`);
  assert.match(pacingPreview, /useReducedMotion/);
  assert.match(pacingPreview, /cancelAnimation/);
  assert.match(pacingPreview, /intervalMode/);
  assert.match(pacingPreview, /debounceWaitSec/);
  assert.match(pacingPreview, /voiceReplyEnabled/);
  assert.match(imSettings, /ImPacingLiveSkeletonPreview/);
  assert.match(imSettings, /SoftMistPageBackdrop|SettingsScaffold/);

  // ChatAppearanceSettingsScreen sticky dual-mode preview
  assert.match(appearanceScreen, /previewMode/);
  assert.match(appearanceScreen, /伴聊气泡/);
  assert.match(appearanceScreen, /长聊工作台/);
  assert.doesNotMatch(appearanceScreen, /微信|wechat/i);
  assert.doesNotMatch(appearanceScreen, /Alert\.alert/);
});

test('WP2: AdvancedSettingsScreen and PasswordAndSecurityScreen use AppDialog instead of raw Alert.alert', () => {
  const advanced = read('src/screens/AdvancedSettingsScreen.tsx');
  const security = read('src/screens/PasswordAndSecurityScreen.tsx');

  assert.match(advanced, /SoftMistPageBackdrop|SettingsScaffold/);
  assert.match(advanced, /AppDialog/);
  assert.doesNotMatch(advanced, /Alert\.alert/);

  assert.match(security, /AppDialog/);
  assert.doesNotMatch(security, /Alert\.alert/);
});

test('WP3: Long Chat workbench modals and peripheral screens are unified on aiWorkbenchColors without sky-blue drift', () => {
  const workbenchTheme = read('src/components/ai/aiWorkbenchTheme.ts');
  assert.match(workbenchTheme, /export const aiWorkbenchColors/);
  assert.match(workbenchTheme, /#FCFBF8/);

  // Standalone modals/banners
  const modalFiles = [
    'src/components/ai/AiChatErrorBanner.tsx',
    'src/components/ai/AiChatNoKeyBanner.tsx',
    'src/components/ai/AiMaterialSourceSheet.tsx',
    'src/components/ai/AiLoreOverflowSheet.tsx',
    'src/components/ai/AiReplyAssistModal.tsx',
    'src/components/ai/AiRecentThreadSwitcher.tsx',
    'src/components/common/MessageTextSelectionModal.tsx',
  ];
  for (const file of modalFiles) {
    const content = read(file);
    assert.doesNotMatch(content, /#5B9CF6|#4A8BE6|#EBF4FE|rgba\(24,\s*119,\s*242/, `${file} should not contain legacy sky/FB blue`);
    assert.doesNotMatch(content, /Alert\.alert/, `${file} should not use raw Alert.alert`);
  }

  // Peripheral workbench screens
  const screenFiles = [
    'src/screens/AiHomeScreen.tsx',
    'src/screens/AiHistoryScreen.tsx',
    'src/screens/AiBranchTreeScreen.tsx',
    'src/screens/AiMaterialImportScreen.tsx',
    'src/screens/AiMemoryBoardScreen.tsx',
    'src/screens/AiKnowledgeBaseScreen.tsx',
    'src/screens/AiIpPickerScreen.tsx',
    'src/screens/CompanionInnerLifeScreen.tsx',
    'src/screens/AiRoleLibraryScreen.tsx',
    'src/screens/AiMaterialListScreen.tsx',
    'src/screens/AiChatSearchScreen.tsx',
    'src/components/ai/AiRoleLibraryItem.tsx',
  ];
  for (const file of screenFiles) {
    const content = read(file);
    assert.doesNotMatch(content, /aiLightColors\.primary\b|aiLightColors\.primaryActive\b|aiLightColors\.primarySoft\b/, `${file} should not use legacy sky-blue aiLightColors.primary tokens`);
    assert.doesNotMatch(content, /#5B9CF6|#4A8BE6|#EBF4FE/, `${file} should not contain hardcoded sky-blue hexes`);
    assert.doesNotMatch(content, /Alert\.alert/, `${file} should not use raw Alert.alert`);
  }

  // Specific legacy blemishes eliminated
  assert.doesNotMatch(read('src/screens/AiKnowledgeBaseScreen.tsx'), /📚/);
  assert.doesNotMatch(read('src/screens/AiHistoryScreen.tsx'), /borderColor:\s*'#1a1c1c'/);
  assert.match(read('src/screens/AiHomeScreen.tsx'), /AiWorkbenchPromptDialog/);
  assert.match(read('src/screens/AiHistoryScreen.tsx'), /AiWorkbenchPromptDialog/);
});

test('WP5: workbench lists are virtualized with FlatList and memory board paginates past 120 items', () => {
  const memoryBoard = read('src/screens/AiMemoryBoardScreen.tsx');
  const kbScreen = read('src/screens/AiKnowledgeBaseScreen.tsx');
  const ipPicker = read('src/screens/AiIpPickerScreen.tsx');
  const innerLife = read('src/screens/CompanionInnerLifeScreen.tsx');
  const roleLibrary = read('src/screens/AiRoleLibraryScreen.tsx');

  assert.match(memoryBoard, /<FlatList/);
  assert.match(memoryBoard, /MEMORY_PAGE_SIZE\s*=\s*40/);
  assert.match(memoryBoard, /onEndReached=/);
  assert.doesNotMatch(memoryBoard, /limit:\s*120/);

  assert.match(kbScreen, /<FlatList/);
  assert.match(ipPicker, /<FlatList/);
  assert.match(ipPicker, /findLibraryItemsPage/);
  assert.match(innerLife, /<FlatList/);
  assert.match(roleLibrary, /<FlatList/);
});

test('WP5: IM companion chat supports burst-turn regenerate while respecting ImChatScreen < 150 line architecture red line', () => {
  const imChatScreen = read('src/im/screens/ImChatScreen.tsx');
  const actionMenu = read('src/im/components/modals/ImMessageActionMenu.tsx');
  const sessionHook = read('src/im/hooks/useImChatSession.ts');

  const imChatLines = imChatScreen.split(/\r?\n/).length;
  assert.ok(imChatLines <= 150, `ImChatScreen.tsx must remain <= 150 lines, got ${imChatLines}`);

  const actionMenuLines = actionMenu.split(/\r?\n/).length;
  assert.ok(actionMenuLines <= 300, `ImMessageActionMenu.tsx must remain <= 300 lines, got ${actionMenuLines}`);

  assert.match(actionMenu, /label:\s*'换个说法'/);
  assert.match(actionMenu, /canRegenerate/);
  assert.match(actionMenu, /onRegenerate/);

  assert.match(sessionHook, /export function findLatestAssistantBurstTurn/);
  assert.match(sessionHook, /handleRegenerateAssistantTurn/);
  assert.match(sessionHook, /canRegenerateActiveMessage/);
  assert.match(sessionHook, /imMessageRollback\.cancelFuturePendingBubbles/);
  assert.match(sessionHook, /imMessageRollback\.deleteMessage/);
  assert.match(imChatScreen, /handleRegenerateAssistantTurn/);
  assert.match(imChatScreen, /canRegenerate=\{canRegenerateActiveMessage\}/);
});

test('Security & audit hardening: personal key isolation, provider cache invalidation, and zero Alert.alert in SessionConfig', () => {
  const secureApiKey = read('src/core/llm-transport/secureApiKey.ts');
  const providerService = read('src/ai/aiProviderService.ts');
  const providerScreen = read('src/screens/AiProviderSettingsScreen.tsx');
  const pipelinePreview = read('src/components/ai/ProviderKeyPipelinePreview.tsx');
  const settingsScreen = read('src/screens/SettingsScreen.tsx');
  const sessionConfig = read('src/screens/AiSessionConfigScreen.tsx');
  const homeLibrary = read('src/screens/HomeLibraryScreen.tsx');
  const ipDetail = read('src/screens/IpDetailScreen.tsx');
  const memoryBoard = read('src/screens/AiMemoryBoardScreen.tsx');
  const memoryService = read('src/ai/aiMemoryService.ts');
  const threadRepo = read('src/database/repositories/aiThreadRepository.ts');
  const innerLife = read('src/screens/CompanionInnerLifeScreen.tsx');
  const roleLibrary = read('src/screens/AiRoleLibraryScreen.tsx');
  const roleEditor = read('src/screens/AiRoleCardEditorScreen.tsx');

  // 1. Personal space MUST NOT fall back to unscoped legacy keys in secureApiKey.ts
  assert.match(secureApiKey, /space === 'personal'\s*\?/);

  // 2. Provider mutations MUST invalidate IM active provider cache
  assert.match(providerService, /invalidateActiveProviderConfigCache/);
  const invalidationCalls = providerService.match(/invalidateActiveProviderConfigCache\(space\)/g) ?? [];
  assert.ok(invalidationCalls.length >= 5, `Expected >= 5 cache invalidation calls in aiProviderService.ts, got ${invalidationCalls.length}`);

  // 3. Provider screen URL protocol whitelist, clipboard non-exposure, and draft stability
  assert.match(providerScreen, /parsedBaseUrl\.protocol !== 'http:' && parsedBaseUrl\.protocol !== 'https:'/);
  assert.doesNotMatch(providerScreen, /setConnectionImportDraft\(clip\)/);
  assert.match(providerScreen, /hydratedDraftKeyRef/);
  assert.match(providerScreen, /loadProvidersSeqRef/);
  assert.match(pipelinePreview, /onLayout=/);

  // 4. SettingsScreen space-switch reset & IM summary
  assert.match(settingsScreen, /imSettingsSummary/);
  assert.match(settingsScreen, /setProviderSummary\(null\)/);

  // 5. AiSessionConfigScreen zero Alert.alert
  assert.doesNotMatch(sessionConfig, /Alert\.alert/);
  assert.match(sessionConfig, /title:\s*'导出私密角色包'/);

  // 6. WP4 personal cleanup & cover merge
  assert.match(homeLibrary, /registerPersonalSessionCleanup\('homeExhibitionMetaCache'/);
  assert.doesNotMatch(ipDetail, /ipRepository\.findCoverContextById\(db, ipId\)/);
  assert.match(ipDetail, /coverResolvedImageAssetId/);

  // 7. WP5 memory SQL search pushdown & CompanionInnerLife race guard
  assert.match(memoryBoard, /debouncedSearch/);
  assert.match(memoryService, /c\.content LIKE \? COLLATE NOCASE/);
  assert.match(threadRepo, /content LIKE \? COLLATE NOCASE/);
  assert.match(innerLife, /loadSeqRef/);

  // 8. No rgba + elevation gray halo in role screens
  assert.doesNotMatch(roleLibrary, /elevation:\s*12/);
  assert.doesNotMatch(roleEditor, /rgba\(249,\s*249,\s*249/);
});
