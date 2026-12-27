const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const providerSettingsPath = path.join(root, 'src/screens/AiProviderSettingsScreen.tsx');
const pipelinePreviewPath = path.join(root, 'src/components/ai/ProviderKeyPipelinePreview.tsx');
const modelSheetPath = path.join(root, 'src/components/ai/AiModelSelectorSheet.tsx');
const imScreenPath = path.join(root, 'src/im/screens/ImChatScreen.tsx');
const imSessionPath = path.join(root, 'src/im/hooks/useImChatSession.ts');
const settingsScreenPath = path.join(root, 'src/screens/SettingsScreen.tsx');

test('WP1 provider settings integrates live key pipeline preview, virtualized model sheet, and one-step verify without breaking storage contracts', () => {
  const screen = fs.readFileSync(providerSettingsPath, 'utf8');
  const pipeline = fs.readFileSync(pipelinePreviewPath, 'utf8');
  const modelSheet = fs.readFileSync(modelSheetPath, 'utf8');

  // 1. Live pipeline preview mounted at top before usage analytics
  const pipelineIdx = screen.indexOf('<ProviderKeyPipelinePreview');
  const usageIdx = screen.indexOf('Token 用量与缓存命中');
  assert.ok(pipelineIdx > 0, 'ProviderKeyPipelinePreview should be mounted');
  assert.ok(usageIdx > pipelineIdx, 'Usage analytics must sit below core key configuration');

  // 2. Reduced motion & cleanup guardrails in animated pipeline preview
  assert.match(pipeline, /useReducedMotion/);
  assert.match(pipeline, /cancelAnimation\(pulse\)/);
  assert.match(pipeline, /cancelAnimation\(shuttle\)/);
  assert.match(pipeline, /export function deriveProviderPipelineState/);

  // 3. Virtualized searchable model sheet handles large relay lists cleanly
  assert.match(modelSheet, /<FlatList/);
  assert.match(modelSheet, /export function filterAndRankModelsForSheet/);
  assert.match(modelSheet, /KeyboardAvoidingView/);
  assert.doesNotMatch(modelSheet, /model\.source/);

  // 4. One-step save & verify + clipboard quick paste + AppDialog confirmation (no raw Alert.alert)
  assert.match(screen, /saveAndVerifyProviderOneStep/);
  assert.match(screen, /保存并验证连接/);
  assert.match(screen, /pasteConnectionFromClipboard/);
  assert.match(screen, /剪贴板速填/);
  assert.doesNotMatch(screen, /Alert\.alert\(/);
  assert.doesNotMatch(screen, /#2563eb|#bfdbfe|#fbcfe8|#bbf7d0/i);
});

test('WP1 IM chat and Settings expose direct status and 1-tap jump to provider settings while keeping ImChatScreen under 150 lines', () => {
  const imScreen = fs.readFileSync(imScreenPath, 'utf8');
  const imSession = fs.readFileSync(imSessionPath, 'utf8');
  const settings = fs.readFileSync(settingsScreenPath, 'utf8');

  const imLines = imScreen.split(/\r?\n/).length;
  assert.ok(imLines < 150, `ImChatScreen must stay under 150 lines (got ${imLines})`);
  assert.match(imScreen, /onOpenProviderSettings/);
  assert.match(imSession, /尚未配置 AI 模型密钥/);
  assert.match(imSession, /前往配置/);
  assert.match(settings, /待配置密钥/);
  assert.match(settings, /listProviderCards\(space\)/);
});
